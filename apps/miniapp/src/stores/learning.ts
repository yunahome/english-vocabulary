import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  DailyTaskDto,
  WordWithSensesDto,
  WritingResultDto,
} from '@english-vocabulary/shared'
import { useUserStore } from './user'
import { ApiError } from '@/api/request'
import { getCatalogWordsCached } from '@/utils/catalog-cache'
import { getDueReviews, submitWriting } from '@/api/learning'
import { completeDailyTask, getDailyTasks, saveLearningSession } from '@/api/progress'
import {
  clearDeferredBreakpoint,
  clearLocalSession,
  isResumableSession,
  loadDeferredBreakpoint,
  loadLocalSession,
  pickNewerSession,
  saveDeferredBreakpoint,
  saveLocalSession,
} from '@/utils/learning-session'
import type {
  DeferredBreakpoint,
  LearningSession,
} from '@/utils/learning-session'
import { resolveWordHeroImage, resolveWordImage } from '@/utils/nav'

export interface StudyItem {
  wordSenseId: string
  word: string
  phonetic: string | null
  partOfSpeech: string
  definition: string
  englishDefinition: string | null
  example: string | null
  exampleTranslation: string | null
  pronunciationUrl: string | null
  /** 列表用的小图 */
  image: string
  /** 学习/复习页的大图 */
  heroImage: string
  correctStreak: number
  status: string
  isReview: boolean
}

export type LearningPhase = 'idle' | 'review' | 'new' | 'writing' | 'result'

/** PRD 5.2：每完成 10 个新词询问一次是否继续 */
export const TEN_WORD_PROMPT_INTERVAL = 10

/**
 * 判断刚学完的第 N 个新词是否应触发 10 词弹窗（纯函数，便于单测）。
 * 规则：按词序号判断，凡是 10 的倍数就弹（10/20/30/40/50...）。
 * 与"从哪个词开始、是否答对、断点恢复"无关——到 50 就一定弹。
 *
 * 同时用 lastPromptIndex 去重：同一个序号不重复弹（避免重试、恢复导致反复弹）。
 */
export function shouldPromptAtWord(
  wordNumber: number,
  lastPromptIndex: number,
): { prompt: boolean; lastPromptIndex: number } {
  if (wordNumber <= 0) return { prompt: false, lastPromptIndex }
  if (wordNumber % TEN_WORD_PROMPT_INTERVAL !== 0) return { prompt: false, lastPromptIndex }
  if (lastPromptIndex === wordNumber) return { prompt: false, lastPromptIndex }
  return { prompt: true, lastPromptIndex: wordNumber }
}

/**
 * 恢复断点时是否应先切到复习（纯函数，便于单测）。
 * 规则：断点停在新词/拼写阶段，且存在到期复习时，先复习。
 */
export function shouldReviewFirst(
  resumedPhase: LearningPhase | null,
  dueCount: number,
): boolean {
  if (!resumedPhase) return false
  if (resumedPhase !== 'new' && resumedPhase !== 'writing') return false
  return dueCount > 0
}

/**
 * 10 词弹窗触发时，是否应先复习再弹（纯函数，便于单测）。
 * 规则：本词已达 10 的倍数（应弹窗）且存在到期复习 → 先复习，弹窗推迟到复习完成后。
 */
export function shouldReviewBeforePrompt(prompt: boolean, dueCount: number): boolean {
  return prompt && dueCount > 0
}

/**
 * 进入新词流程前是否应先复习（纯函数，便于单测）。
 * 口径与后端 completeDailyTask 一致：当日存在未完成 review 任务时，禁止进入新词。
 */
export function hasPendingReview(tasks: Array<{ taskType: string; taskStatus: string }>): boolean {
  return tasks.some((t) => t.taskType === 'review' && t.taskStatus !== 'completed')
}

/**
 * 统一复习口径：到期词 + 今日未完成复习任务，取并集（去重）。
 * 返回 wordSenseId 列表，作为所有"要不要复习 / 复习什么"场景的唯一数据源。
 */
export function collectReviewIds(
  dueIds: string[],
  pendingTaskIds: string[],
): string[] {
  const set = new Set<string>()
  for (const id of dueIds) if (id) set.add(id)
  for (const id of pendingTaskIds) if (id) set.add(id)
  return [...set]
}

export interface AnswerFeedback {
  correct: boolean
  isRetry: boolean
  expected: string
  result: WritingResultDto
}

export const useLearningStore = defineStore('learning', () => {
  const userId = ref('')
  const phase = ref<LearningPhase>('idle')
  const queue = ref<StudyItem[]>([])
  const index = ref(0)
  const newQueue = ref<StudyItem[]>([])
  const newIndex = ref(0)
  const dailyTasks = ref<DailyTaskDto[]>([])
  /** 服务端保存的当日会话快照（PRD 7.2） */
  const remoteSessionRaw = ref<string | null>(null)
  const sessionDate = ref('')
  const loading = ref(false)
  const error = ref('')
  const answer = ref('')
  const feedback = ref<AnswerFeedback | null>(null)
  const isRetryMode = ref(false)
  /** 已完成过的新词 ID，避免同一词重试时重复计入每日新词数 */
  const countedNewWordIds = ref<string[]>([])
  /** 提交拼写成功但「完成任务」失败的 taskId：只重试任务完成，不重学词（避免重复 WritingRecord） */
  const failedTaskIds = ref<string[]>([])
  /** 完成第 10/20/30... 个新词后，等用户点 Continue 时弹出询问 */
  const pendingTenWordPrompt = ref(false)
  const showTenWordModal = ref(false)
  /** 上次弹窗对应的新词序号（1-based），防止同一序号因重试/恢复重复弹 */
  const lastPromptIndex = ref(0)
  /** PRD 3.3：当前阶段新词学完但仍有未掌握词时进入补掌握模式 */
  const remediationMode = ref(false)
  const stats = ref({
    newWords: 0,
    reviewed: 0,
    correct: 0,
    wrong: 0,
    newlyMastered: 0,
    sincePrompt: 0,
  })

  const current = computed<StudyItem | null>(() => queue.value[index.value] ?? null)
  const newCurrent = computed<StudyItem | null>(() => newQueue.value[newIndex.value] ?? null)
  const total = computed(() => queue.value.length || 1)
  const progressLabel = computed(() => `${Math.min(index.value + 1, total.value)} / ${total.value}`)
  const progressPercent = computed(() =>
    total.value > 0 ? Math.round((index.value / total.value) * 100) : 0,
  )
  const newTotal = computed(() => newQueue.value.length || 1)
  const newProgressLabel = computed(
    () => `${Math.min(newIndex.value + 1, newTotal.value)} / ${newTotal.value}`,
  )
  const newProgressPercent = computed(() =>
    newTotal.value > 0 ? Math.round((newIndex.value / newTotal.value) * 100) : 0,
  )

  /**
   * 统一复习队列：到期词 + 今日未完成复习任务，取并集。
   * 这是全应用唯一的"要复习什么"数据源：首页锁、断点恢复、10 词弹窗前都用它。
   * @param id 用户 id
   * @param ensureTasks 是否需要先刷新当日任务（默认 true；调用方已加载时可传 false）
   */
  async function buildDueItems(id: string, ensureTasks = true): Promise<StudyItem[]> {
    if (ensureTasks) await loadDailyTasks(id)
    const [due, words] = await Promise.all([getDueReviews(), getCatalogWordsCached()])
    const dueIds = due.map((d) => d.wordSenseId)
    const pendingTaskIds = dailyTasks.value
      .filter((t) => t.taskType === 'review' && t.taskStatus !== 'completed')
      .map((t) => t.wordSenseId)
    const reviewIds = collectReviewIds(dueIds, pendingTaskIds)
    if (reviewIds.length === 0) return []

    const dueById = new Map(due.map((d) => [d.wordSenseId, d]))
    const lookup = new Map<
      string,
      { sense: WordWithSensesDto['senses'][number]; word: WordWithSensesDto }
    >()
    for (const word of words) {
      for (const sense of word.senses) lookup.set(sense.id, { sense, word })
    }
    return reviewIds
      .map((senseId) => {
        const found = lookup.get(senseId)
        if (!found) return null
        const { sense, word } = found
        const dueItem = dueById.get(senseId)
        return {
          wordSenseId: sense.id,
          word: word.word,
          phonetic: word.phonetic,
          partOfSpeech: sense.partOfSpeech,
          definition: sense.definition,
          englishDefinition: sense.englishDefinition,
          example: sense.example,
          exampleTranslation: sense.exampleTranslation,
          pronunciationUrl: word.pronunciationUrl,
          image: resolveWordImage(word.word, word.imageUrl),
          heroImage: resolveWordHeroImage(word.word, word.imageUrl),
          correctStreak: dueItem?.correctStreak ?? 0,
          status: dueItem?.status ?? 'learning',
          isReview: true,
        } as StudyItem
      })
      .filter((item): item is StudyItem => item !== null)
  }

  /**
   * 用最新词库刷新快照队列里的「单词级素材」（发音/图片/音标）。
   * 断点快照里存的是 StudyItem 全量数据，若快照生成时发音 URL 还是空的，
   * 直接恢复会一直提示「发音素材待接入」。这里按 wordSenseId 反查最新词库补齐，
   * 词义字段（definition/example 等）保留快照值，避免影响正在进行的拼写答案。
   */
  async function refreshStudyItemsMedia(items: StudyItem[]): Promise<StudyItem[]> {
    if (items.length === 0) return items
    const words = await getCatalogWordsCached()
    const lookup = new Map<string, WordWithSensesDto>()
    for (const word of words) {
      for (const sense of word.senses) lookup.set(sense.id, word)
    }
    return items.map((item) => {
      const word = lookup.get(item.wordSenseId)
      if (!word) return item
      return {
        ...item,
        pronunciationUrl: word.pronunciationUrl || item.pronunciationUrl,
        phonetic: word.phonetic || item.phonetic,
        image: resolveWordImage(word.word, word.imageUrl),
        heroImage: resolveWordHeroImage(word.word, word.imageUrl),
      }
    })
  }

  /** Fisher-Yates 洗牌：只打乱当前批次内的呈现顺序，不改动数据库 sortOrder */
  function shuffleBatch<T>(items: T[]): T[] {
    const arr = [...items]
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }

  /**
   * 按词义 ID 从课程词表反查学习项。
   * 新词批次在构建时打乱呈现顺序（PRD：背单词乱序）；
   * 复习队列保持到期时间顺序，不打乱。
   * ids 由后端按批次给出（10 词/批），因此洗牌不会跨批次。
   */
  async function buildItemsByIds(
    ids: string[],
    isReview = false,
  ): Promise<StudyItem[]> {
    if (ids.length === 0) return []
    const words = await getCatalogWordsCached()
    const lookup = new Map<
      string,
      { sense: WordWithSensesDto['senses'][number]; word: WordWithSensesDto }
    >()
    for (const word of words) {
      for (const sense of word.senses) lookup.set(sense.id, { sense, word })
    }
    const items = ids
      .map((id) => {
        const found = lookup.get(id)
        if (!found) return null
        const { sense, word } = found
        return {
          wordSenseId: sense.id,
          word: word.word,
          phonetic: word.phonetic,
          partOfSpeech: sense.partOfSpeech,
          definition: sense.definition,
          englishDefinition: sense.englishDefinition,
          example: sense.example,
          exampleTranslation: sense.exampleTranslation,
          pronunciationUrl: word.pronunciationUrl,
          image: resolveWordImage(word.word, word.imageUrl),
          heroImage: resolveWordHeroImage(word.word, word.imageUrl),
          correctStreak: 0,
          status: 'not_started',
          isReview,
        } as StudyItem
      })
      .filter((item): item is StudyItem => item !== null)
    // 新词批次内乱序；复习队列按到期时间顺序不动
    return isReview ? items : shuffleBatch(items)
  }

  /** 今日尚未完成的「新词」任务 ID：后端已排除历史学过与今日已完成的词 */
  function pendingNewWordIds(): string[] {
    return dailyTasks.value
      .filter((task) => task.taskType === 'new' && task.taskStatus !== 'completed')
      .map((task) => task.wordSenseId)
  }

  async function loadDailyTasks(id: string) {
    try {
      const result = await getDailyTasks()
      dailyTasks.value = result.tasks
      sessionDate.value = result.date
      remoteSessionRaw.value = result.learning.lastLearningPosition ?? null
    } catch {
      dailyTasks.value = []
    }
  }

  /** 序列化当前学习位置：本地立即写，服务端异步同步（失败不影响学习） */
  function persistSession(status = 'in_progress') {
    if (!sessionDate.value || phase.value === 'idle' || phase.value === 'result') return
    const snapshot: LearningSession = {
      userId: userId.value,
      date: sessionDate.value,
      phase: phase.value,
      queue: queue.value,
      index: index.value,
      newQueue: newQueue.value,
      newIndex: newIndex.value,
      countedNewWordIds: countedNewWordIds.value,
      pendingTenWordPrompt: pendingTenWordPrompt.value,
      showTenWordModal: showTenWordModal.value,
      lastPromptIndex: lastPromptIndex.value,
      remediationMode: remediationMode.value,
      stats: { ...stats.value },
      answer: answer.value,
      isRetryMode: isRetryMode.value,
      feedback: feedback.value,
      savedAt: new Date().toISOString(),
    }
    const raw = JSON.stringify(snapshot)
    saveLocalSession(snapshot)
    void saveLearningSession(raw, status).catch(() => {
      /* 服务端同步失败时本地快照仍可用于恢复 */
    })
  }

  /** PRD 7.2：恢复当日上次的学习位置。返回 null 表示无有效断点 */
  async function restoreSession(id: string): Promise<LearningPhase | null> {
    userId.value = id
    await loadDailyTasks(id)
    const picked = pickNewerSession(loadLocalSession(), remoteSessionRaw.value)
    if (!isResumableSession(picked, sessionDate.value, id)) return null
    const session = picked as LearningSession
    if (
      !Array.isArray(session.queue) ||
      !Array.isArray(session.newQueue) ||
      !Array.isArray(session.countedNewWordIds)
    ) {
      return null
    }
    // 快照里的发音/图片可能是旧值（如加音频前生成的快照），用最新词库补齐
    const [freshQueue, freshNewQueue] = await Promise.all([
      refreshStudyItemsMedia(session.queue),
      refreshStudyItemsMedia(session.newQueue),
    ])
    queue.value = freshQueue
    index.value = Math.min(Math.max(session.index ?? 0, 0), Math.max(freshQueue.length - 1, 0))
    newQueue.value = freshNewQueue
    newIndex.value = Math.min(
      Math.max(session.newIndex ?? 0, 0),
      Math.max(freshNewQueue.length - 1, 0),
    )
    countedNewWordIds.value = session.countedNewWordIds
    pendingTenWordPrompt.value = Boolean(session.pendingTenWordPrompt)
    showTenWordModal.value = Boolean(session.showTenWordModal)
    lastPromptIndex.value = session.lastPromptIndex ?? 0
    remediationMode.value = Boolean(session.remediationMode)
    stats.value = {
      newWords: session.stats?.newWords ?? 0,
      reviewed: session.stats?.reviewed ?? 0,
      correct: session.stats?.correct ?? 0,
      wrong: session.stats?.wrong ?? 0,
      newlyMastered: session.stats?.newlyMastered ?? 0,
      sincePrompt: session.stats?.sincePrompt ?? 0,
    }
    answer.value = session.answer ?? ''
    isRetryMode.value = Boolean(session.isRetryMode)
    feedback.value = session.feedback ?? null
    phase.value = session.phase
    return phase.value
  }

  /**
   * 复习优先策略：把当前的新词/拼写断点暂存起来，等复习队列跑完再恢复。
   * 用独立 storage key，避免复习期间 persistSession 覆盖主快照时丢失。
   */
  function deferCurrentBreakpoint(id: string): void {
    const bp: DeferredBreakpoint = {
      userId: id,
      date: sessionDate.value,
      phase: phase.value === 'writing' ? 'writing' : 'new',
      newQueue: [...newQueue.value],
      newIndex: newIndex.value,
      countedNewWordIds: [...countedNewWordIds.value],
      pendingTenWordPrompt: pendingTenWordPrompt.value,
      lastPromptIndex: lastPromptIndex.value,
      stats: { ...stats.value },
      savedAt: new Date().toISOString(),
    }
    saveDeferredBreakpoint(bp)
  }

  /**
   * 复习队列跑完后，恢复被复习打断的新词断点。
   * 返回 true 表示已恢复（调用方据此决定跳转到新词/拼写页）。
   */
  async function restoreDeferredBreakpoint(id: string): Promise<boolean> {
    const bp = loadDeferredBreakpoint(id, sessionDate.value)
    if (!bp) return false

    // 断点里的新词队列可能含旧的发音 URL，用最新词库补齐
    newQueue.value = await refreshStudyItemsMedia(bp.newQueue)
    newIndex.value = bp.newIndex
    countedNewWordIds.value = bp.countedNewWordIds
    pendingTenWordPrompt.value = bp.pendingTenWordPrompt
    lastPromptIndex.value = bp.lastPromptIndex ?? 0
    stats.value = { ...bp.stats }
    clearDeferredBreakpoint()
    // writing 断点需要重建 queue（learnCurrentWord 的单元素队列），否则 writing 页无当前题
    if (bp.phase === 'writing') {
      const item = newQueue.value[newIndex.value]
      if (item) {
        queue.value = [item]
        index.value = 0
        answer.value = ''
        feedback.value = null
        isRetryMode.value = false
      }
    }
    phase.value = bp.phase
    // 10 词弹窗被复习打断：复习完成后立即弹出，不让用户再点一次 Continue
    if (pendingTenWordPrompt.value) {
      pendingTenWordPrompt.value = false
      showTenWordModal.value = true
    }
    persistSession()
    return true
  }

  /** 中途退出：保存当前断点，下次进入继续（PRD 7.2） */
  function exitAndSave() {
    persistSession()
    phase.value = 'idle'
  }

  /** 结束/重置时清除断点（本地 + 服务端） */
  function clearSession() {
    clearLocalSession()
    clearDeferredBreakpoint()
    remoteSessionRaw.value = null
    if (userId.value) {
      void saveLearningSession('', 'completed').catch(() => {
        /* 忽略 */
      })
    }
  }

  /** 进入复习页：有到期复习就复习，否则用关卡词做「首次独立拼写练习」。
   *  首次练习同样写入 WritingRecord，7 天后自然进入复习队列，数据闭环成立。 */
  async function startReview(id: string): Promise<LearningPhase> {
    if (phase.value === 'review' && queue.value.length > 0) {
      // 401 重登后 userId 可能已变，早退时也要同步，避免断点快照写旧 ID
      userId.value = id
      return phase.value
    }
    userId.value = id
    loading.value = true
    error.value = ''
    try {
      // PRD 7.2：先恢复当天的学习断点
      const resumed = await restoreSession(id)
      if (resumed) {
        // 复习优先：即使断点停在新词/拼写阶段，只要还有到期复习，就先复习。
        // 把新词断点暂存起来，复习队列跑完后再恢复（next() 里处理）。
        if (resumed === 'new' || resumed === 'writing') {
          const dueItems = await buildDueItems(id, false)
          if (shouldReviewFirst(resumed, dueItems.length)) {
            deferCurrentBreakpoint(id)
            queue.value = dueItems
            index.value = 0
            feedback.value = null
            answer.value = ''
            isRetryMode.value = false
            phase.value = 'review'
            persistSession()
            return phase.value
          }
        }
        return resumed
      }
      // 断点不可恢复（无快照 / 跨日）：必须清零昨日残留的统计、计数与弹窗态，
      // 否则今天学几个词就会用昨天的计数提前触发 10 词弹窗，总结数据也错。
      reset(true)
      const dueItems = await buildDueItems(id)
      // PRD 6.1：没有到期复习时直接进入新词学习，不再拿关卡词重复练一遍
      if (dueItems.length === 0) return await enterNewWordsGuarded()
      queue.value = dueItems
      index.value = 0
      feedback.value = null
      answer.value = ''
      isRetryMode.value = false
      phase.value = 'review'
      persistSession()
      return phase.value
    } catch (err) {
      error.value = err instanceof Error ? err.message : '加载复习任务失败'
      phase.value = 'result'
      return phase.value
    } finally {
      loading.value = false
    }
  }

  /** 提交一次拼写答案。答错后进入 Try Again（立即重试，不计入有效掌握次数） */
  async function checkAnswer(input: string): Promise<AnswerFeedback | null> {
    const item = current.value
    if (!item || !userId.value) return null
    const isRetry = isRetryMode.value

    const payload = {
      wordSenseId: item.wordSenseId,
      inputAnswer: input,
      isIndependent: true,
      attemptType: isRetry ? ('immediate_retry' as const) : ('scheduled' as const),
    }
    let result: WritingResultDto
    try {
      result = await submitWriting(payload)
    } catch (err) {
      // 学习途中 token 过期：request.ts 已清 token 并通知 user store，
      // 这里重新登录并同步 userId（否则断点快照会写入旧 userId），重试当前题。
      if (err instanceof ApiError && err.status === 401) {
        userId.value = await useUserStore().ensureUser()
        // 重新登录后服务端任务可能已重建（如跨天），刷新后再继续，避免用失效的 task id
        await loadDailyTasks(userId.value)
        result = await submitWriting(payload)
      } else {
        throw err
      }
    }
    const isCorrect = result.isCorrect

    if (isCorrect) {
      stats.value.correct += 1
      if (phase.value === 'review' && item.isReview) stats.value.reviewed += 1
      if (result.mastered && !isRetry) stats.value.newlyMastered += 1
      if (
        (phase.value === 'review' && item.isReview) ||
        (phase.value === 'writing' && !item.isReview)
      ) {
        const taskDone = await completeMatchingTask(item)
        if (taskDone) {
          // 任务成功后才计数，保证计数与服务端任务状态一致；
          // 失败时只记下 taskId 供后续重试，不重学词（避免重复 WritingRecord）。
          if (
            phase.value === 'writing' &&
            !item.isReview &&
            !countedNewWordIds.value.includes(item.wordSenseId)
          ) {
            countedNewWordIds.value.push(item.wordSenseId)
            stats.value.newWords += 1
          }
        }
      }
    } else {
      stats.value.wrong += 1
    }

    const value: AnswerFeedback = { correct: isCorrect, isRetry, expected: item.word, result }
    feedback.value = value
    persistSession()
    return value
  }

  /** 完成当前词对应的每日任务。返回是否完成成功（找不到任务视为无需完成） */
  async function completeMatchingTask(item: StudyItem): Promise<boolean> {
    const taskType = item.isReview ? 'review' : 'new'
    // 只完成当前词对应的任务；找不到就不动其它任务，避免错误回退完成别人的任务
    const task = dailyTasks.value.find(
      (t) =>
        t.wordSenseId === item.wordSenseId &&
        t.taskType === taskType &&
        t.taskStatus !== 'completed',
    )
    if (!task) return true
    try {
      const result = await completeDailyTask(task.id)
      dailyTasks.value = result.tasks
      return true
    } catch {
      // 记录失败任务，由 continueLearning 只重试「完成任务」这一步，
      // 不把词重新推进学习队列（否则 submitWriting 会重复写 WritingRecord）
      if (!failedTaskIds.value.includes(task.id)) failedTaskIds.value.push(task.id)
      return false
    }
  }

  /** 答错后：显示答案，用户学习后点 Try Again 重新独立输入 */
  function prepareRetry() {
    isRetryMode.value = true
    answer.value = ''
    feedback.value = null
    persistSession()
  }

  /** 当前题目结束，进入下一题；复习队列跑完后先恢复被复习打断的新词断点，再进入新词学习 */
  async function next(): Promise<LearningPhase> {
    answer.value = ''
    feedback.value = null
    isRetryMode.value = false
    if (index.value < queue.value.length - 1) {
      index.value += 1
      persistSession()
      return phase.value
    }
    // 复习跑完：优先恢复复习前暂存的新词/拼写断点（复习优先策略）
    if (phase.value === 'review' && userId.value) {
      const restored = await restoreDeferredBreakpoint(userId.value)
      if (restored) return phase.value
    }
    return await enterNewWordsGuarded()
  }

  /** 复习完成，加载关卡新词，进入 New Word 学习页 */
  async function enterNewWords(): Promise<LearningPhase> {
    loading.value = true
    try {
      await loadDailyTasks(userId.value)
      // 后端每日任务已排除历史学过与今日已完成的词，只学今天还没通过的新词
      const items = await buildItemsByIds(pendingNewWordIds())
      newQueue.value = items
      newIndex.value = 0
      if (items.length > 0) {
        remediationMode.value = false
        phase.value = 'new'
      } else {
        // 没有新词：检查是否有未完成的复习任务，有则进入补掌握模式
        const pendingReview = dailyTasks.value.filter(
          (t) => t.taskType === 'review' && t.taskStatus !== 'completed',
        )
        // 补掌握队列可能因为词库重建后 ID 对不上而为空：
        // 空队列 + phase='review' 是不可恢复的死状态，必须避开。
        const remediationItems = pendingReview.length > 0
          ? await buildItemsByIds(pendingReview.map((t) => t.wordSenseId), true)
          : []
        if (remediationItems.length > 0) {
          remediationMode.value = true
          phase.value = 'review'
          queue.value = remediationItems
          index.value = 0
        } else {
          remediationMode.value = false
          phase.value = 'result'
        }
      }
      persistSession()
      return phase.value
    } catch (err) {
      error.value = err instanceof Error ? err.message : '加载新词失败'
      phase.value = 'result'
      return phase.value
    } finally {
      loading.value = false
    }
  }

  /**
   * 进入新词流程的统一守卫（方案甲）：当日还有未完成 review 任务时，
   * 先进入复习，复习完再继续新词。口径与后端 completeDailyTask 校验一致，
   * 避免"学了新词但任务被后端拒绝 → 计数不涨"的污染。
   */
  async function enterNewWordsGuarded(): Promise<LearningPhase> {
    // 统一口径：复习队列 = 到期词 + 今日未完成复习任务（buildDueItems 内部取并集）
    const items = await buildDueItems(userId.value)
    if (items.length > 0) {
      // 注意：这里不是"补掌握模式"，而是"复习未完成挡住新词"，不设 remediationMode
      remediationMode.value = false
      queue.value = items
      index.value = 0
      feedback.value = null
      answer.value = ''
      isRetryMode.value = false
      phase.value = 'review'
      persistSession()
      return phase.value
    }
    return await enterNewWords()
  }

  /** New Word 页点「I've Learned This Word」：进入该词的 Writing 拼写测试 */
  function learnCurrentWord() {
    const item = newCurrent.value
    if (!item) {
      phase.value = 'result'
      return
    }
    queue.value = [item]
    index.value = 0
    answer.value = ''
    feedback.value = null
    isRetryMode.value = false
    phase.value = 'writing'
    persistSession()
  }

  /** Writing 页一题结束：满 10 词先弹窗询问，否则继续下一词或进入总结 */
  async function nextNewWord(): Promise<LearningPhase> {
    answer.value = ''
    feedback.value = null
    isRetryMode.value = false
    if (pendingTenWordPrompt.value) {
      pendingTenWordPrompt.value = false
      showTenWordModal.value = true
      persistSession() // 弹窗等待态也要恢复（PRD 5.3）
      return phase.value // 暂留 Writing 页，等用户选择
    }
    // 按新词序号判断 10 词弹窗：凡是第 10/20/30... 个词完成时就弹，
    // 与断点从哪个词开始、答对几个无关（用户实测 44→50 到 50 必弹）。
    const wordNumber = newIndex.value + 1
    const decision = shouldPromptAtWord(wordNumber, lastPromptIndex.value)
    lastPromptIndex.value = decision.lastPromptIndex
    if (decision.prompt) {
      // 新需求：弹窗前先检查到期复习，有则先完成复习，复习回来再弹窗。
      const dueItems = userId.value ? await buildDueItems(userId.value) : []
      if (shouldReviewBeforePrompt(decision.prompt, dueItems.length)) {
        // 标记待弹窗，暂存新词断点；复习完成后 restoreDeferredBreakpoint 恢复，
        // 回到 writing 页再点 Continue 时由顶部 pendingTenWordPrompt 分支弹窗。
        pendingTenWordPrompt.value = true
        deferCurrentBreakpoint(userId.value)
        queue.value = dueItems
        index.value = 0
        feedback.value = null
        answer.value = ''
        isRetryMode.value = false
        phase.value = 'review'
        persistSession()
        return phase.value
      }
      showTenWordModal.value = true
      persistSession()
      return phase.value // 暂留 Writing 页，等用户选择
    }
    if (newIndex.value < newQueue.value.length - 1) {
      newIndex.value += 1
      phase.value = 'new'
    } else {
      phase.value = 'result'
    }
    persistSession()
    return phase.value
  }

  /** 弹窗选 Continue Learning：继续下一个词；队列耗尽则加载后续课程词 */
  async function continueLearning(): Promise<LearningPhase> {
    try {
      showTenWordModal.value = false
      // 先重试之前失败的任务完成请求（只重试任务，不重学词）
      if (failedTaskIds.value.length > 0) {
        const retryIds = [...failedTaskIds.value]
        for (const taskId of retryIds) {
          try {
            const result = await completeDailyTask(taskId)
            dailyTasks.value = result.tasks
            failedTaskIds.value = failedTaskIds.value.filter((id) => id !== taskId)
          } catch {
            // 仍失败则保留，下次继续重试
          }
        }
      }
      if (newIndex.value < newQueue.value.length - 1) {
        newIndex.value += 1
        phase.value = 'new'
        persistSession()
        return phase.value
      }
      await loadDailyTasks(userId.value)
      const ids = pendingNewWordIds().filter(
        (id) => !countedNewWordIds.value.includes(id),
      )
      const more = await buildItemsByIds(ids)
      if (more.length === 0) {
        // PRD 7.2：空路径也要落盘（标记已完成），否则重启后又弹一次询问
        phase.value = 'result'
        pendingTenWordPrompt.value = false
        clearSession()
        return phase.value
      }
      newQueue.value = more
      newIndex.value = 0
      phase.value = 'new'
      persistSession()
      return phase.value
    } catch (err) {
      // 网络/词库拉取失败：恢复弹窗，让用户能重试而不是卡在 Writing 页
      showTenWordModal.value = true
      error.value = err instanceof Error ? err.message : '继续学习失败'
      return phase.value
    }
  }

  /** 弹窗选 Finish for Today，或用户在 5~9 词时主动结束 */
  function finishForToday(): LearningPhase {
    showTenWordModal.value = false
    pendingTenWordPrompt.value = false
    phase.value = 'result'
    clearSession()
    return phase.value
  }

  function goResult() {
    finishForToday()
  }

  /**
   * 清空会话内状态。keepUserId=true 时保留当前用户（用于跨日开启新会话），
   * 否则连 userId 一起清空。
   */
  function reset(keepUserId = false) {
    phase.value = 'idle'
    queue.value = []
    newQueue.value = []
    index.value = 0
    newIndex.value = 0
    answer.value = ''
    feedback.value = null
    isRetryMode.value = false
    countedNewWordIds.value = []
    failedTaskIds.value = []
    pendingTenWordPrompt.value = false
    showTenWordModal.value = false
    lastPromptIndex.value = 0
    remediationMode.value = false
    stats.value = { newWords: 0, reviewed: 0, correct: 0, wrong: 0, newlyMastered: 0, sincePrompt: 0 }
    clearDeferredBreakpoint()
    if (!keepUserId) userId.value = ''
    clearSession()
  }

  return {
    userId,
    phase,
    queue,
    index,
    newQueue,
    newIndex,
    dailyTasks,
    loading,
    error,
    answer,
    feedback,
    isRetryMode,
    countedNewWordIds,
    pendingTenWordPrompt,
    showTenWordModal,
    remediationMode,
    stats,
    current,
    newCurrent,
    total,
    progressLabel,
    progressPercent,
    newTotal,
    newProgressLabel,
    newProgressPercent,
    startReview,
    checkAnswer,
    prepareRetry,
    next,
    enterNewWords,
    enterNewWordsGuarded,
    learnCurrentWord,
    nextNewWord,
    continueLearning,
    finishForToday,
    restoreSession,
    persistSession,
    clearSession,
    exitAndSave,
    goResult,
    reset,
  }
})
