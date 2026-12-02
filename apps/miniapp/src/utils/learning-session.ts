import type { LearningPhase } from '@/stores/learning'
import type { StudyItem } from '@/stores/learning'
import type { AnswerFeedback } from '@/stores/learning'

const SESSION_KEY = 'ev_learning_session_v1'
/**
 * 被复习打断的「新词断点」暂存 key。
 * 按来源分两个：resume（断点恢复时先复习）、prompt（10 词弹窗前先复习），
 * 避免两个流程共用同一 key 互相覆盖。
 */
export type DeferReason = 'resume' | 'prompt'
const DEFERRED_KEYS: Record<DeferReason, string> = {
  resume: 'ev_deferred_resume_v1',
  prompt: 'ev_deferred_prompt_v1',
}

export interface LearningStats {
  newWords: number
  reviewed: number
  correct: number
  wrong: number
  newlyMastered: number
  /** 距上次 10 词弹窗已学的新词数，达到 10 触发弹窗后归零 */
  sincePrompt: number
}

/**
 * 被复习打断时暂存的新词断点。
 * 复习优先策略：先复习到期词，复习完再回到这里记录的位置继续学新词。
 */
export interface DeferredBreakpoint {
  /** 来源：断点恢复 / 10 词弹窗前，决定存到哪个 key */
  reason: DeferReason
  userId: string
  date: string
  phase: 'new' | 'writing'
  newQueue: StudyItem[]
  newIndex: number
  countedNewWordIds: string[]
  pendingTenWordPrompt: boolean
  lastPromptIndex: number
  stats: LearningStats
  savedAt: string
}

/** PRD 7.2：学习断点快照。日期用用户时区自然日，跨日自动失效。 */
export interface LearningSession {
  /** 快照归属用户，避免同一设备切换账号时串入他人进度 */
  userId?: string
  date: string
  phase: LearningPhase
  queue: StudyItem[]
  index: number
  newQueue: StudyItem[]
  newIndex: number
  countedNewWordIds: string[]
  pendingTenWordPrompt: boolean
  showTenWordModal: boolean
  /** 上次 10 词弹窗对应的新词序号，防止恢复后重复弹 */
  lastPromptIndex?: number
  /** 补掌握模式标记，恢复后复习页提示需保持 */
  remediationMode?: boolean
  stats: LearningStats
  answer: string
  isRetryMode: boolean
  feedback: AnswerFeedback | null
  savedAt: string
}

export function saveLocalSession(session: LearningSession): void {
  try {
    uni.setStorageSync(SESSION_KEY, JSON.stringify(session))
  } catch {
    // 本地存储失败不影响学习主流程
  }
}

export function loadLocalSession(): LearningSession | null {
  try {
    const raw = uni.getStorageSync(SESSION_KEY) as string | undefined
    if (!raw) return null
    const parsed = JSON.parse(raw) as LearningSession
    return parsed && parsed.date && parsed.phase ? parsed : null
  } catch {
    return null
  }
}

/** 暂存被复习打断的新词断点（按 reason 分开存，互不覆盖） */
export function saveDeferredBreakpoint(bp: DeferredBreakpoint): void {
  try {
    uni.setStorageSync(DEFERRED_KEYS[bp.reason], JSON.stringify(bp))
  } catch {
    // 存储失败不影响主流程
  }
}

/** 读取暂存的新词断点；跨日或空数据视为无效。reason 缺省时两个来源都找（优先 prompt） */
export function loadDeferredBreakpoint(
  userId: string,
  today: string,
  reason?: DeferReason,
): DeferredBreakpoint | null {
  const readOne = (r: DeferReason): DeferredBreakpoint | null => {
    try {
      const raw = uni.getStorageSync(DEFERRED_KEYS[r]) as string | undefined
      if (!raw) return null
      const parsed = JSON.parse(raw) as DeferredBreakpoint
      if (!parsed?.userId || parsed.userId !== userId || parsed.date !== today) return null
      if (!Array.isArray(parsed.newQueue) || !Array.isArray(parsed.countedNewWordIds)) return null
      return parsed
    } catch {
      return null
    }
  }
  if (reason) return readOne(reason)
  return readOne('prompt') ?? readOne('resume')
}

/** 清除暂存断点；reason 缺省时两个都清 */
export function clearDeferredBreakpoint(reason?: DeferReason): void {
  try {
    if (reason) uni.removeStorageSync(DEFERRED_KEYS[reason])
    else {
      uni.removeStorageSync(DEFERRED_KEYS.resume)
      uni.removeStorageSync(DEFERRED_KEYS.prompt)
    }
  } catch {
    /* 忽略 */
  }
}

export function clearLocalSession(): void {
  try {
    uni.removeStorageSync(SESSION_KEY)
  } catch {
    /* 忽略 */
  }
}

/** 本地会话与服务端 lastLearningPosition 都可用时，优先取较新的一个 */
export function pickNewerSession(
  local: LearningSession | null,
  remoteRaw: string | null | undefined,
): LearningSession | null {
  if (!remoteRaw) return local
  try {
    const remote = JSON.parse(remoteRaw) as LearningSession
    if (!remote?.date || !remote?.phase) return local
    if (!local) return remote
    return (remote.savedAt ?? '') >= (local.savedAt ?? '') ? remote : local
  } catch {
    return local
  }
}

/** 同一天、归属当前用户、且处于可恢复的学习阶段 */
export function isResumableSession(
  session: LearningSession | null,
  today: string,
  userId?: string,
): boolean {
  if (!session || session.date !== today) return false
  // 老快照没有 userId（历史数据）：保守起见丢弃，避免串号
  if (!session.userId || (userId && session.userId !== userId)) return false
  // review 阶段但队列为空是死状态（补掌握队列构建失败会留下这种快照），不可恢复
  if (session.phase === 'review' && (!Array.isArray(session.queue) || session.queue.length === 0)) {
    return false
  }
  return session.phase === 'review' || session.phase === 'new' || session.phase === 'writing'
}
