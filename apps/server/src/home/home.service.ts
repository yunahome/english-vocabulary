import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma.service'
import type { HomeSummaryDto } from '@english-vocabulary/shared'
import {
  dateKeyInTimeZone,
  hourInTimeZone,
  parseDateKey,
  resolveTimeZone,
  startOfDayInUtc,
} from '../common/date-time'
import {
  countsTowardStreak,
  DAILY_MINIMUM_NEW_WORDS,
} from '../progress/progress-rules'

const DAY_MS = 24 * 60 * 60 * 1000

@Injectable()
export class HomeService {
  constructor(private readonly prisma: PrismaService) {}

  /** 首页一次性聚合数据，避免多次请求 */
  async getSummary(userId: string): Promise<HomeSummaryDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    })
    if (!user) throw new NotFoundException('用户不存在')

    const now = new Date()
    const timezone = resolveTimeZone(user.timezone)
    const todayKey = dateKeyInTimeZone(now, timezone)
    const today = parseDateKey(todayKey)

    // 掌握词数：status = mastered
    const masteredCount = await this.prisma.userWord.count({
      where: { userId, status: 'mastered' },
    })

    // 当前阶段：第一个未 completed 的 UserStage；全部完成则最后一个
    const userStages = await this.prisma.userStage.findMany({
      where: { userId },
      include: { stage: true },
      orderBy: { stage: { sortOrder: 'asc' } },
    })
    const current =
      userStages.find((item) => item.status !== 'completed') ??
      userStages[userStages.length - 1]

    let currentStage: HomeSummaryDto['currentStage'] = null
    if (current) {
      // 只统计 isRequired=true 的必学词义，与阶段解锁口径一致
      const totalWords = await this.prisma.stageWord.count({
        where: { stageId: current.stageId, isRequired: true },
      })
      // 已学习词：UserWord 有记录即算（含 learning / mastered 等状态），
      // 与顶部 Words Mastered（只算真正掌握）区分开。
      const learnedSenseIds = await this.prisma.userWord.findMany({
        where: { userId },
        select: { wordSenseId: true },
      })
      const learnedIdSet = new Set(learnedSenseIds.map((l) => l.wordSenseId))
      const stageSenseIds = await this.prisma.stageWord.findMany({
        where: { stageId: current.stageId, isRequired: true },
        select: { wordSenseId: true },
      })
      const learnedWords = stageSenseIds.filter((s) => learnedIdSet.has(s.wordSenseId)).length
      const totalStages = await this.prisma.stage.count({ where: { isActive: true } })
      currentStage = {
        id: current.stageId,
        name: current.stage.name,
        stageNumber: current.stage.sortOrder,
        totalStages,
        learnedWords,
        totalWords,
        progressPercent:
          totalWords > 0 ? Math.round((learnedWords / totalWords) * 100) : 0,
      }
    }

    // 今日待复习数：统一口径 = 到期词 ∪ 今日未完成的复习任务（与前端 buildDueItems 一致）
    const [dueWords, pendingReviewTasks] = await Promise.all([
      this.prisma.userWord.findMany({
        where: {
          userId,
          status: { not: 'mastered' },
          OR: [{ nextReviewAt: { lte: now } }, { forgottenAt: { not: null } }],
        },
        select: { wordSenseId: true },
      }),
      this.prisma.dailyTask.findMany({
        where: { userId, learningDate: today, taskType: 'review', taskStatus: 'pending' },
        select: { wordSenseId: true },
      }),
    ])
    const reviewIds = new Set<string>()
    for (const w of dueWords) reviewIds.add(w.wordSenseId)
    for (const t of pendingReviewTasks) reviewIds.add(t.wordSenseId)
    const reviewDueCount = reviewIds.size

    // 今日学习汇总（PRD：首页要体现今天学了什么）
    const todayLearning = await this.prisma.dailyLearning.findUnique({
      where: { userId_learningDate: { userId, learningDate: today } },
      select: { newWordCount: true, reviewWordCount: true, masteredCount: true },
    })
    // 今日真正新学的词数：按 firstLearnedAt 落在用户时区当天统计。
    // 与 newWordCount（当日完成任务数）区分：任务可能因"先复习"校验被拒而不涨，
    // 但词确实学了，用户感知的"今日已学"应是这个数。
    const todayStart = startOfDayInUtc(todayKey, timezone)
    const tomorrow = new Date(todayStart.getTime() + 86400000 + 12 * 3600000)
    const tomorrowKey = dateKeyInTimeZone(tomorrow, timezone)
    const tomorrowStart = startOfDayInUtc(tomorrowKey, timezone)
    const todayLearnedWords = await this.prisma.userWord.count({
      where: {
        userId,
        firstLearnedAt: { gte: todayStart, lt: tomorrowStart },
      },
    })
    const todayReviewTasks = await this.prisma.dailyTask.count({
      where: { userId, learningDate: today, taskType: 'review' },
    })
    // Day Streak：从今天（或昨天）往前数连续的 DailyLearning 记录
    const dayStreak = await this.calculateStreak(userId, today)

    const hour = hourInTimeZone(now, timezone)
    const greeting =
      hour < 12 ? 'Good morning!' : hour < 18 ? 'Good afternoon!' : 'Good evening!'

    return {
      greeting,
      subtitle: "Ready for today's English journey?",
      dayStreak,
      masteredCount,
      currentStage,
      reviewDueCount,
      newWordsLocked: reviewDueCount > 0,
      newWordsMinimum: DAILY_MINIMUM_NEW_WORDS,
      todayNewWords: todayLearning?.newWordCount ?? 0,
      todayLearnedWords,
      todayReviews: todayLearning?.reviewWordCount ?? 0,
      todayReviewTasks,
      todayMastered: todayLearning?.masteredCount ?? 0,
      date: todayKey,
    }
  }

  private async calculateStreak(userId: string, today: Date): Promise<number> {
    const records = await this.prisma.dailyLearning.findMany({
      where: { userId },
      select: {
        learningDate: true,
        newWordCount: true,
        reviewWordCount: true,
        masteredCount: true,
      },
      orderBy: { learningDate: 'desc' },
    })
    // 只有真正完成过学习（新词/复习/新掌握）的日子才算连续天数
    const dates = new Set(
      records
        .filter((r) => countsTowardStreak(r))
        .map((r) => r.learningDate.getTime()),
    )
    if (dates.size === 0) return 0
    let cursor = today.getTime()

    // 今天没学习则从昨天开始算（连续天数还没断）
    if (!dates.has(cursor)) {
      cursor -= DAY_MS
      if (!dates.has(cursor)) return 0
    }

    let streak = 0
    while (dates.has(cursor)) {
      streak++
      cursor -= DAY_MS
    }
    return streak
  }
}
