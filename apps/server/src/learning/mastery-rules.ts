export const MASTERY_STREAK = 3
export const REVIEW_INTERVAL_DAYS = 7
export const REVIEW_INTERVAL_MS = REVIEW_INTERVAL_DAYS * 24 * 60 * 60 * 1000

export type LearningStatus = 'not_started' | 'learning' | 'mastered'

export interface MasterySnapshot {
  status: LearningStatus
  correctStreak: number
  lastCorrectAt: Date | null
  masteredAt: Date | null
  nextReviewAt: Date | null
}

export interface WritingAttemptInput {
  isCorrect: boolean
  isIndependent: boolean
  attemptType: 'scheduled' | 'immediate_retry'
  now: Date
  current: MasterySnapshot | null
}

export interface MasteryDecision {
  isValidMasteryAttempt: boolean
  correctStreak: number
  status: LearningStatus
  lastCorrectAt: Date | null
  masteredAt: Date | null
  nextReviewAt: Date | null
  clearForgotten: boolean
  reason: string
}

/**
 * 服务端唯一掌握规则入口。客户端提交的答案和 isCorrect 只代表本次作答，
 * 是否计入掌握、是否能更新复习时间全部由这里决定。
 */
export function evaluateWritingAttempt(input: WritingAttemptInput): MasteryDecision {
  // ① 快照兜底：新词第一次提交时 current 为 null，造一个全零快照
  const current = input.current ?? {
    status: 'not_started' as const,
    correctStreak: 0,
    lastCorrectAt: null,
    masteredAt: null,
    nextReviewAt: null,
  }
  // ② 模板：所有「不计入」的分支都返回它 —— 状态原样不动
  const unchanged = {
    isValidMasteryAttempt: false,
    correctStreak: current.correctStreak,
    status: current.status,
    lastCorrectAt: current.lastCorrectAt,
    masteredAt: current.masteredAt,
    nextReviewAt: current.nextReviewAt,
    clearForgotten: false,
  }

  // ③ 闸门1：非独立 或 非计划测试 → 直接出局（放在最前，所以 immediate_retry 永远摸不到 mastered）
  if (!input.isIndependent || input.attemptType !== 'scheduled') {
    return {
      ...unchanged,
      reason: '立即重试或非独立作答，不计入有效掌握次数',
    }
  }

  // ④ 闸门2：已掌握 → 不再参与自动掌握（要重新复习只能走 markForgotten）
  if (current.status === 'mastered') {
    return {
      ...unchanged,
      reason: '该词已达到掌握标准，不参与自动掌握测试',
    }
  }

  // ⑤ 闸门3：答错。注意 isValidMasteryAttempt 在这里是 true（唯一的例外）：
  //    答错是真实发生的状态变更，属于一次有效作答；闸门1/2/4 那种「什么都没变」才是 false。
  if (!input.isCorrect) {
    return {
      isValidMasteryAttempt: true,
      correctStreak: 0,
      status: 'learning',
      lastCorrectAt: null,
      masteredAt: null,
      nextReviewAt: input.now,
      clearForgotten: true,
      reason: '回答错误，连续正确次数已清零',
    }
  }

  // ⑥ 闸门4：距上次有效正确不足 7 天 → 不计数。
  //    坐标是「上次有效正确」而非「上次提交」，所以一天内答错多次不影响；
  //    但答错时会清空 lastCorrectAt，保证用户还能重新开始累计。
  if (
    current.lastCorrectAt &&
    input.now.getTime() - current.lastCorrectAt.getTime() < REVIEW_INTERVAL_MS
  ) {
    return {
      ...unchanged,
      reason: `距上次有效正确不足 ${REVIEW_INTERVAL_DAYS} 天，不计入掌握次数`,
    }
  }

  // ⑦ 计数 +1；达到 3 次有效正确才算掌握（mastered 后不再安排复习，nextReviewAt 置空）
  const correctStreak = current.correctStreak + 1
  if (correctStreak >= MASTERY_STREAK) {
    return {
      isValidMasteryAttempt: true,
      correctStreak,
      status: 'mastered',
      lastCorrectAt: input.now,
      masteredAt: current.masteredAt ?? input.now,
      nextReviewAt: null,
      clearForgotten: true,
      reason: `连续 ${correctStreak} 次有效正确，已掌握`,
    }
  }

  // ⑧ 还差几次：继续 learning，并把下次复习时间推到 7 天后
  return {
    isValidMasteryAttempt: true,
    correctStreak,
    status: 'learning',
    lastCorrectAt: input.now,
    masteredAt: null,
    nextReviewAt: new Date(input.now.getTime() + REVIEW_INTERVAL_MS),
    clearForgotten: true,
    reason: `有效正确，连续 ${correctStreak}/${MASTERY_STREAK} 次`,
  }
}
