import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma.service'
import {
  dateKeyInTimeZone,
  parseDateKey,
  resolveTimeZone,
} from '../common/date-time'
import type {
  DailyTaskStatus,
  DailyTaskType,
  DailyTasksResultDto,
  SessionStatus,
  UserLevelDto,
  UserLevelStatus,
  UserStageDto,
  UserStageStatus,
} from '@english-vocabulary/shared'
import {
  DAILY_MINIMUM_NEW_WORDS,
  selectNextNewWordBatch,
} from './progress-rules'
import {
  autoUnlockStageIfReady,
  completeLevelIfReady,
  findActiveStage,
} from './progress-helpers'

@Injectable()
export class ProgressService {
  constructor(private readonly prisma: PrismaService) {}

  /** 初始化/同步用户阶段进度：首个阶段 unlocked，其余 locked */
  async initUserStages(userId: string): Promise<UserStageDto[]> {
    await this.ensureUser(userId)
    const stages = await this.prisma.stage.findMany({
      orderBy: { sortOrder: 'asc' },
    })
    for (const [index, stage] of stages.entries()) {
      await this.prisma.userStage.upsert({
        where: { userId_stageId: { userId, stageId: stage.id } },
        create: {
          userId,
          stageId: stage.id,
          status: index === 0 ? 'unlocked' : 'locked',
          unlockedAt: index === 0 ? new Date() : null,
        },
        update: {},
      })
    }
    const items = await this.prisma.userStage.findMany({
      where: { userId },
      include: { stage: true },
      orderBy: { stage: { sortOrder: 'asc' } },
    })
    return items.map(
      (item): UserStageDto => ({
        id: item.id,
        stageId: item.stageId,
        status: item.status as UserStageStatus,
        unlockedAt: item.unlockedAt?.toISOString() ?? null,
        completedAt: item.completedAt?.toISOString() ?? null,
      }),
    )
  }

  /** 查询用户阶段进度 */
  async getUserStages(userId: string): Promise<UserStageDto[]> {
    const items = await this.prisma.userStage.findMany({
      where: { userId },
      include: { stage: true },
      orderBy: { stage: { sortOrder: 'asc' } },
    })
    return items.map((item) => ({
      id: item.id,
      stageId: item.stageId,
      status: item.status as UserStageStatus,
      unlockedAt: item.unlockedAt?.toISOString() ?? null,
      completedAt: item.completedAt?.toISOString() ?? null,
    }))
  }

  /** 解锁下一阶段（阶段解锁规则由后端判断） */
  async unlockNextStage(userId: string, stageId: string): Promise<UserStageDto> {
    const current = await this.prisma.userStage.findUnique({
      where: { userId_stageId: { userId, stageId } },
      include: { stage: true },
    })
    if (!current) throw new NotFoundException('用户阶段进度不存在')
    if (current.status !== 'unlocked') {
      throw new BadRequestException('当前阶段尚未解锁')
    }

    const [requiredWords, masteredWords] = await Promise.all([
      this.prisma.stageWord.findMany({
        where: { stageId, isRequired: true },
        select: { wordSenseId: true },
      }),
      this.prisma.userWord.findMany({
        where: { userId, status: 'mastered' },
        select: { wordSenseId: true },
      }),
    ])
    if (requiredWords.length === 0) {
      throw new BadRequestException('当前阶段没有配置必学词，不能解锁下一阶段')
    }
    const masteredIds = new Set(masteredWords.map((item) => item.wordSenseId))
    const incompleteCount = requiredWords.filter(
      (item) => !masteredIds.has(item.wordSenseId),
    ).length
    if (incompleteCount > 0) {
      throw new BadRequestException(
        `当前阶段还有 ${incompleteCount} 个必学词义未掌握，不能解锁下一阶段`,
      )
    }

    const next = await this.prisma.stage.findFirst({
      where: { sortOrder: { gt: current.stage.sortOrder } },
      orderBy: { sortOrder: 'asc' },
    })
    if (!next) throw new NotFoundException('已是最后一个阶段')

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.userStage.update({
        where: { id: current.id },
        data: { status: 'completed', completedAt: new Date() },
      })
      return tx.userStage.upsert({
        where: { userId_stageId: { userId, stageId: next.id } },
        create: {
          userId,
          stageId: next.id,
          status: 'unlocked',
          unlockedAt: new Date(),
        },
        update: { status: 'unlocked', unlockedAt: new Date() },
      })
    })
    return {
      id: updated.id,
      stageId: updated.stageId,
      status: updated.status as UserStageStatus,
      unlockedAt: updated.unlockedAt?.toISOString() ?? null,
      completedAt: updated.completedAt?.toISOString() ?? null,
    }
  }

  /** 用户关卡进度 */
  async getUserLevels(userId: string): Promise<UserLevelDto[]> {
    const items = await this.prisma.userLevel.findMany({
      where: { userId },
      include: { level: true },
      orderBy: { level: { sortOrder: 'asc' } },
    })
    return items.map((item) => ({
      id: item.id,
      levelId: item.levelId,
      status: item.status as UserLevelStatus,
      completedAt: item.completedAt?.toISOString() ?? null,
    }))
  }

  /** 标记关卡完成：必须该关卡所有必学词义都已掌握，否则拒绝 */
  async completeLevel(userId: string, levelId: string): Promise<UserLevelDto> {
    // 校验与写入放在同一事务内，避免「校验通过后、写入前」掌握状态被并发改动的竞态窗口
    await this.prisma.$transaction(async (tx) => {
      const level = await tx.level.findUnique({ where: { id: levelId } })
      if (!level) throw new NotFoundException('关卡不存在')

      const senseIds = (
        await tx.levelWord.findMany({
          where: { levelId },
          select: { wordSenseId: true },
        })
      ).map((item) => item.wordSenseId)
      if (senseIds.length === 0) {
        throw new BadRequestException('该关卡没有配置必学词，不能标记完成')
      }
      const masteredCount = await tx.userWord.count({
        where: { userId, status: 'mastered', wordSenseId: { in: senseIds } },
      })
      if (masteredCount < senseIds.length) {
        throw new BadRequestException(
          `该关卡还有 ${senseIds.length - masteredCount} 个必学词义未掌握，不能标记完成`,
        )
      }

      await completeLevelIfReady(tx, userId, levelId, new Date())
    })

    const done = await this.prisma.userLevel.findUniqueOrThrow({
      where: { userId_levelId: { userId, levelId } },
    })
    return {
      id: done.id,
      levelId: done.levelId,
      status: done.status as UserLevelStatus,
      completedAt: done.completedAt?.toISOString() ?? null,
    }
  }

  /** 获取/生成当日任务。已存在则直接返回（唯一约束保证不重复生成） */
  async getDailyTasks(userId: string, dateStr?: string): Promise<DailyTasksResultDto> {
    const user = await this.ensureUser(userId)
    // 用户时区的"今天"是唯一的权威日期：查询历史日期只做读取，
    // 绝不能拿客户端传来的 date 当写操作的边界（传未来日期会清空真实任务）。
    const todayKey = dateKeyInTimeZone(new Date(), user.timezone)
    const today = this.parseDate(todayKey)
    const learningDate = this.parseDate(dateStr ?? todayKey)
    const isToday = learningDate.getTime() === today.getTime()

    // 先读取当日汇总，不在这里创建空记录（避免只拉任务就让 streak 虚增）
    let learning = await this.prisma.dailyLearning.findUnique({
      where: { userId_learningDate: { userId, learningDate } },
    })

    // 查询历史/未来日期是纯读取：绝不生成任务、不写汇总记录。
    // 上面的注释「查询历史日期只做读取」必须通过这条早退真正兑现。
    if (!isToday) return this.toDailyTasksResult(userId, learningDate, learning)

    // isToday 分支内有写操作，全部放进一个事务保证原子性。
    // 失败时全部回滚，不会留下半写状态（如已生成部分 review 任务但 dailyLearning 还没建）。
    return await this.prisma.$transaction(async (tx) => {
      const dueWords = await tx.userWord.findMany({
        where: {
          userId,
          status: { not: 'mastered' },
          OR: [{ nextReviewAt: { lte: new Date() } }, { forgottenAt: { not: null } }],
        },
        orderBy: { nextReviewAt: 'asc' },
      })

      // 新词批次要延续：用户昨天没学完的 10 个词，今天应该继续学同一批，
      // 而不是删掉后重新推送（那样会永远停在前 10 个词）。
      const staleNewTasks = await tx.dailyTask.findMany({
        where: {
          userId,
          taskType: 'new',
          taskStatus: 'pending',
          learningDate: { lt: today },
        },
        select: { id: true, wordSenseId: true },
      })
      for (const stale of staleNewTasks) {
        // 今天若已有同词义的新词任务，删除旧的那条，避免迁移触发 P2002
        const conflict = await tx.dailyTask.findUnique({
          where: {
            userId_learningDate_wordSenseId_taskType: {
              userId, learningDate: today, wordSenseId: stale.wordSenseId, taskType: 'new',
            },
          },
        })
        if (conflict) {
          await tx.dailyTask.delete({ where: { id: stale.id } })
        } else {
          await tx.dailyTask.update({
            where: { id: stale.id },
            data: { learningDate: today },
          })
        }
      }
      // 复习任务则相反：按到期时间每天重新生成，清掉历史未完成的避免堆积。
      await tx.dailyTask.deleteMany({
        where: {
          userId,
          taskType: 'review',
          taskStatus: 'pending',
          learningDate: { lt: today },
        },
      })

      for (const [index, due] of dueWords.entries()) {
        await tx.dailyTask.upsert({
          where: {
            userId_learningDate_wordSenseId_taskType: {
              userId,
              learningDate,
              wordSenseId: due.wordSenseId,
              taskType: 'review',
            },
          },
          create: {
            userId,
            learningDate,
            wordSenseId: due.wordSenseId,
            taskType: 'review',
            sequence: index + 1,
            taskStatus: 'pending',
          },
          update: {},
        })
      }

      const current = await findActiveStage(tx, userId)
      const learned = await tx.userWord.findMany({
        where: { userId },
        select: { wordSenseId: true },
      })
      const learnedIds = new Set(learned.map((item) => item.wordSenseId))

      let senseIds: string[] = []
      if (current) {
        const stageWords = await tx.stageWord.findMany({
          where: { stageId: current.stageId, isRequired: true },
          orderBy: { sortOrder: 'asc' },
        })
        // PRD 3.3 补掌握模式：当前阶段新词全部学完后不再生成新词任务，
        // 只安排未掌握词的复习（上方 dueWords 已覆盖）。绝不从其它阶段补词。
        // PRD 5.4：每日新词无固定上限，但按批生成避免一次写上千条 DailyTask。
        const todayNewTasks = await tx.dailyTask.findMany({
          where: { userId, learningDate, taskType: 'new' },
          select: { wordSenseId: true, taskStatus: true },
        })
        senseIds = selectNextNewWordBatch({
          stageSenseIdsInOrder: stageWords.map((item) => item.wordSenseId),
          learnedSenseIds: learnedIds,
          existingNewSenseIds: new Set(todayNewTasks.map((item) => item.wordSenseId)),
          pendingNewCount: todayNewTasks.filter(
            (item) => item.taskStatus !== 'completed',
          ).length,
        })
      }

      // 只有确实生成了任务/到期复习时才创建当日汇总记录
      if (senseIds.length > 0 || dueWords.length > 0) {
        learning = await tx.dailyLearning.upsert({
          where: { userId_learningDate: { userId, learningDate } },
          create: { userId, learningDate },
          update: {},
        })
      }

      for (const [index, wordSenseId] of senseIds.entries()) {
        await tx.dailyTask.upsert({
          where: {
            userId_learningDate_wordSenseId_taskType: {
              userId,
              learningDate,
              wordSenseId,
              taskType: 'new',
            },
          },
          create: {
            userId,
            learningDate,
            wordSenseId,
            taskType: 'new',
            sequence: dueWords.length + index + 1,
            taskStatus: 'pending',
          },
          update: {},
        })
      }

      return this.toDailyTasksResult(userId, learningDate, learning, tx)
    })
  }

  /** 组装每日任务响应（只读，供正常返回与历史日期早退共用）。
   *  传入 tx 时在同一事务内查询，保证读写一致性；不传则用 this.prisma。 */
  private async toDailyTasksResult(
    userId: string,
    learningDate: Date,
    learning: { id: string; newWordCount: number; reviewWordCount: number; masteredCount: number;
      isDailyMinimumCompleted: boolean; sessionStatus: string; lastLearningPosition: string | null } | null,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<DailyTasksResultDto> {
    const tasks = await client.dailyTask.findMany({
      where: { userId, learningDate },
      orderBy: { sequence: 'asc' },
    })
    return {
      date: learningDate.toISOString().slice(0, 10),
      learning: {
        id: learning?.id ?? '',
        learningDate: learningDate.toISOString().slice(0, 10),
        newWordCount: learning?.newWordCount ?? 0,
        reviewWordCount: learning?.reviewWordCount ?? 0,
        masteredCount: learning?.masteredCount ?? 0,
        isDailyMinimumCompleted: learning?.isDailyMinimumCompleted ?? false,
        sessionStatus: (learning?.sessionStatus ?? 'in_progress') as SessionStatus,
        lastLearningPosition: learning?.lastLearningPosition ?? null,
      },
      tasks: tasks.map((task) => ({
        id: task.id,
        wordSenseId: task.wordSenseId,
        taskType: task.taskType as DailyTaskType,
        taskStatus: task.taskStatus as DailyTaskStatus,
        sequence: task.sequence,
        retryCount: task.retryCount,
        completedAt: task.completedAt?.toISOString() ?? null,
      })),
    }
  }

  /** PRD 7.2：保存学习断点。session 为客户端序列化的位置快照（含阶段/词/任务/弹窗态） */
  async saveSession(
    userId: string,
    session: string,
    status = 'in_progress',
    dateStr?: string,
  ): Promise<DailyTasksResultDto> {
    const user = await this.ensureUser(userId)
    const learningDate = this.parseDate(
      dateStr ?? dateKeyInTimeZone(new Date(), user.timezone),
    )
    await this.prisma.dailyLearning.upsert({
      where: { userId_learningDate: { userId, learningDate } },
      create: {
        userId,
        learningDate,
        sessionStatus: status,
        lastLearningPosition: session,
      },
      update: { sessionStatus: status, lastLearningPosition: session },
    })
    return this.getDailyTasks(userId, learningDate.toISOString().slice(0, 10))
  }

  /** 完成一个每日任务，并同步当日汇总计数 */
  async completeDailyTask(
    userId: string,
    taskId: string,
    dateStr?: string,
  ): Promise<DailyTasksResultDto> {
    await this.ensureUser(userId)
    const task = await this.prisma.dailyTask.findUnique({ where: { id: taskId } })
    if (!task || task.userId !== userId) throw new NotFoundException('任务不存在')

    if (task.taskType === 'new') {
      // 与前端统一口径：到期词（nextReviewAt 到期/遗忘）∪ 今日未完成 review 任务。
      // 只数 pending 任务会漏掉"到期但没有任务"的词，导致新词任务被误拒、计数偏小。
      const [dueWords, pendingTasks] = await Promise.all([
        this.prisma.userWord.findMany({
          where: {
            userId,
            status: { not: 'mastered' },
            OR: [{ nextReviewAt: { lte: new Date() } }, { forgottenAt: { not: null } }],
          },
          select: { wordSenseId: true },
        }),
        this.prisma.dailyTask.findMany({
          where: {
            userId,
            learningDate: task.learningDate,
            taskType: 'review',
            taskStatus: 'pending',
          },
          select: { wordSenseId: true },
        }),
      ])
      const pendingReviewIds = new Set<string>()
      for (const w of dueWords) pendingReviewIds.add(w.wordSenseId)
      for (const t of pendingTasks) pendingReviewIds.add(t.wordSenseId)
      if (pendingReviewIds.size > 0) {
        throw new BadRequestException('请先完成今日全部到期复习，再完成新词任务')
      }
    }

    await this.prisma.dailyTask.update({
      where: { id: taskId },
      data: { taskStatus: 'completed', completedAt: new Date() },
    })

    const learningDate = task.learningDate
    const learning = await this.prisma.dailyLearning.findUnique({
      where: { userId_learningDate: { userId, learningDate } },
    })
    if (learning) {
      // masteredCount 由 submitWriting 的 incrementTodayMastered 按用户时区维护，
      // 这里不重算：UTC 日边界与用户时区日边界不一致，重算会把跨时区的掌握数覆盖掉。
      const [newWordCount, reviewWordCount] = await Promise.all([
        this.prisma.dailyTask.count({
          where: {
            userId,
            learningDate,
            taskType: 'new',
            taskStatus: 'completed',
          },
        }),
        this.prisma.dailyTask.count({
          where: {
            userId,
            learningDate,
            taskType: 'review',
            taskStatus: 'completed',
          },
        }),
      ])
      await this.prisma.dailyLearning.update({
        where: { id: learning.id },
        data: {
          newWordCount,
          reviewWordCount,
          isDailyMinimumCompleted:
            newWordCount >= DAILY_MINIMUM_NEW_WORDS,
        },
      })
    }

    // 兜底：若阶段必学词已全部掌握，自动解锁（正常路径在 submitWriting 已处理）
    try {
      await this.prisma.$transaction(async (tx) => {
        await autoUnlockStageIfReady(tx, userId, new Date())
      })
    } catch {
      // 自动解锁失败不影响任务完成主流程
    }

    // 重新读取最新状态
    return this.getDailyTasks(userId, learningDate.toISOString().slice(0, 10))
  }

  private parseDate(dateStr?: string): Date {
    try {
      return parseDateKey(dateStr ?? dateKeyInTimeZone(new Date(), 'Asia/Shanghai'))
    } catch {
      throw new BadRequestException('日期格式无效，应为 YYYY-MM-DD')
    }
  }

  private async ensureUser(userId: string): Promise<{ timezone: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new NotFoundException('用户不存在，请先创建用户')
    return { timezone: resolveTimeZone(user.timezone) }
  }
}
