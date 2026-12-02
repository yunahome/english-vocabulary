/**
 * 前后端共享类型。
 * 这里只放类型定义，不包含运行时代码，因此前端（Vite）和后端（NestJS）
 * 都可以直接通过 `import type` 引用，不需要额外的构建步骤。
 */

export interface WordDto {
  id: string
  word: string
  phonetic: string | null
  meaning: string
  example: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateWordInput {
  word: string
  meaning: string
  phonetic?: string
  example?: string
}

export interface ApiResponse<T> {
  code: number
  data: T
  message: string
}

export interface HealthDto {
  status: 'ok'
  timestamp: string
}

// ===== 课程 =====
export interface StageDto {
  id: string
  name: string
  code: string
  sortOrder: number
  description: string | null
  isActive: boolean
  units?: UnitDto[]
}

export interface UnitDto {
  id: string
  stageId: string
  name: string
  sortOrder: number
  levels?: LevelDto[]
}

export interface LevelDto {
  id: string
  unitId: string
  name: string
  sortOrder: number
  isActive: boolean
}

// ===== 词汇 =====
export interface WordSenseDto {
  id: string
  wordId: string
  partOfSpeech: string
  definition: string
  englishDefinition: string | null
  example: string | null
  exampleTranslation: string | null
  mnemonic: string | null
  usageNotes: string | null
  sourceText: string | null
  sortOrder: number
}

export interface WordWithSensesDto {
  id: string
  word: string
  phonetic: string | null
  imageUrl: string | null
  pronunciationUrl: string | null
  senses: WordSenseDto[]
}

/** 关卡学习项：词义 + 所属单词的完整信息（供新词学习/复习页展示） */
export interface LevelLearningItemDto extends WordSenseDto {
  word: string
  phonetic: string | null
  imageUrl: string | null
  pronunciationUrl: string | null
}

// ===== 用户 =====
export interface UserDto {
  id: string
  openid: string | null
  nickname: string | null
  timezone: string
  createdAt: string
}

export interface CreateUserInput {
  openid?: string
  nickname?: string
}

export interface WechatLoginInput {
  code: string
  timezone?: string
}

export interface AuthSessionDto {
  token: string
  user: UserDto
}

// ===== 学习提交 =====
export interface SubmitWritingInput {
  wordSenseId: string
  inputAnswer: string
  isIndependent?: boolean
  attemptType?: 'scheduled' | 'immediate_retry'
  retryOfRecordId?: string
}

export interface WritingResultDto {
  recordId: string
  isCorrect: boolean
  isIndependent: boolean
  isValidMasteryAttempt: boolean
  correctStreak: number
  status: 'not_started' | 'learning' | 'mastered'
  mastered: boolean
  nextReviewAt: string | null
  reason: string
}

// ===== 状态联合类型（与后端业务约定保持一致）=====
/** 用户单词掌握状态 */
export type UserWordStatus = 'not_started' | 'learning' | 'mastered'
/** 阶段进度状态 */
export type UserStageStatus = 'locked' | 'unlocked' | 'completed'
/** 关卡进度状态（available 为下一关已解锁的中间态） */
export type UserLevelStatus = 'locked' | 'available' | 'completed'
/** 每日任务类型 */
export type DailyTaskType = 'new' | 'review'
/** 每日任务状态 */
export type DailyTaskStatus = 'pending' | 'completed'
/** 学习会话状态 */
export type SessionStatus = 'in_progress' | 'completed'

// ===== 掌握状态 =====
export interface UserWordDto {
  id: string
  userId: string
  wordSenseId: string
  status: UserWordStatus
  correctStreak: number
  firstLearnedAt: string | null
  lastTestedAt: string | null
  lastCorrectAt: string | null
  nextReviewAt: string | null
  masteredAt: string | null
  forgottenAt: string | null
}

// ===== 进度与每日任务 =====
export interface UserStageDto {
  id: string
  stageId: string
  status: UserStageStatus
  unlockedAt: string | null
  completedAt: string | null
}

export interface UserLevelDto {
  id: string
  levelId: string
  status: UserLevelStatus
  completedAt: string | null
}

export interface DailyLearningDto {
  id: string
  learningDate: string
  newWordCount: number
  reviewWordCount: number
  masteredCount: number
  isDailyMinimumCompleted: boolean
  sessionStatus: SessionStatus
  lastLearningPosition: string | null
}

export interface DailyTaskDto {
  id: string
  wordSenseId: string
  taskType: DailyTaskType
  taskStatus: DailyTaskStatus
  sequence: number
  retryCount: number
  completedAt: string | null
}

export interface DailyTasksResultDto {
  date: string
  learning: DailyLearningDto
  tasks: DailyTaskDto[]
}

// ===== 首页聚合 =====
export interface HomeSummaryDto {
  greeting: string
  subtitle: string
  dayStreak: number
  masteredCount: number
  currentStage: {
    id: string
    name: string
    stageNumber: number
    totalStages: number
    learnedWords: number
    totalWords: number
    progressPercent: number
  } | null
  reviewDueCount: number
  newWordsLocked: boolean
  newWordsMinimum: number
  /** 今日已完成的新词数（DailyLearning.newWordCount，按任务完成计） */
  todayNewWords: number
  /** 今日真正新学的词数（按 firstLearnedAt 当天统计，用户感知的"今日已学"） */
  todayLearnedWords: number
  /** 今日已完成的复习数（DailyLearning.reviewWordCount） */
  todayReviews: number
  /** 今日复习任务总数（含已完成和待完成） */
  todayReviewTasks: number
  /** 今日新掌握词数 */
  todayMastered: number
  date: string
}
