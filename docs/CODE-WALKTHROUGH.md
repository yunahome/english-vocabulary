# 学习状态机代码逐行详解

本文逐段讲解两个核心文件：

- `apps/miniapp/src/utils/learning-session.ts`（171 行）——断点快照的**存储层**：定义快照结构、读写本地缓存、判断能否恢复。
- `apps/miniapp/src/stores/learning.ts`（893 行）——学习流程的**状态机与业务层**：所有状态、队列、答题、复习优先、断点恢复、10 词弹窗都在这里。

> 一句话心智模型：`learning-session.ts` 负责「把进度存下来 / 读回来」，`learning.ts` 负责「当前在什么阶段、该显示什么、答完题往哪走」。两者配合实现「关掉小程序再打开，能接着上次学」。

---

## 第一部分：utils/learning-session.ts（存储层）

### 1-3 行：类型导入

```ts
import type { LearningPhase } from '@/stores/learning'
import type { StudyItem } from '@/stores/learning'
import type { AnswerFeedback } from '@/stores/learning'
```

从 store 引入三个类型，只用于给快照字段标注类型。`import type` 表示编译后不产生运行时代码——因为这里只是"形状说明"，不需要真的把 store 引进来（也能避免循环依赖）。三个类型分别是：阶段枚举、单个学习词条、答题反馈。

### 5-15 行：存储 key

```ts
const SESSION_KEY = 'ev_learning_session_v1'          // 主快照
export type DeferReason = 'resume' | 'prompt'          // 暂存的两种来源
const DEFERRED_KEYS: Record<DeferReason, string> = {
  resume: 'ev_deferred_resume_v1',                     // 断点恢复触发的"先复习"
  prompt: 'ev_deferred_prompt_v1',                     // 10 词弹窗触发的"先复习"
}
```

- `SESSION_KEY`：主断点快照的本地存储键。`v1` 是版本后缀，结构大改时要升版本让旧数据自然失效。
- 下面三个是"暂存断点"的键。为什么要有暂存？因为"复习优先"会打断新词学习：先把新词进度记到小本子，去复习，复习完再回来。**两个触发场景（断点恢复 / 10 词弹窗）各用一个键**，避免互相覆盖——这是之前修的 bug。`DeferReason` 就是这两个场景的名字。

### 17-25 行：LearningStats 学习统计

```ts
export interface LearningStats {
  newWords: number        // 本次会话已学新词数
  reviewed: number        // 已复习数
  correct: number         // 答对数
  wrong: number           // 答错数
  newlyMastered: number   // 新掌握数
  sincePrompt: number     // 距上次 10 词弹窗的计数（历史遗留，现不参与弹窗判断）
}
```

这些是"当前会话内"的统计，会随快照存下来。`sincePrompt` 是早期方案的残留字段——现在的 10 词弹窗改用"词序号"（`lastPromptIndex`）判断，这个字段只是为兼容旧快照保留，不参与任何逻辑。

### 27-44 行：DeferredBreakpoint 暂存断点结构

"被复习打断时暂存的新词进度"。字段含义：

- `reason`：来源（resume / prompt），决定存到哪个键。
- `userId` / `date`：归属用户与自然日，防止串号、跨日失效。
- `phase`：打断前在 `new` 还是 `writing`，决定复习完回到哪个页面。
- `newQueue` / `newIndex`：新词队列和当前位置——"学到第几个"就靠这两个。
- `countedNewWordIds`：已计过数的词，防止重试重复计数。
- `pendingTenWordPrompt`：是否"有弹窗等着弹"（10 词弹窗场景被复习打断时要记住）。
- `lastPromptIndex`：上次弹窗的词序号，防重复弹。
- `stats`：统计数据。
- `savedAt`：保存时间。

### 46-68 行：LearningSession 主快照结构

PRD 7.2 的断点快照。"date 用用户时区自然日，跨日自动失效"——意思是快照里记的是日期字符串，恢复时发现不是今天就不用了。

- `userId`（可选）：老快照没有这个字段，恢复时会丢弃，防止串号。
- `date` / `phase`：日期与阶段。
- `queue` / `index`：**复习队列**及其位置（`current` 指向它）。
- `newQueue` / `newIndex`：**新词队列**及其位置（`newCurrent` 指向它）。
- `countedNewWordIds`：已计数新词。
- `pendingTenWordPrompt` / `showTenWordModal`：弹窗的两个状态（"待弹"和"正在显示"）。
- `lastPromptIndex`：上次弹窗序号。
- `remediationMode`：补掌握模式标记。
- `stats` / `answer` / `isRetryMode` / `feedback`：统计、当前输入、是否重试、答题反馈。
- `savedAt`：保存时间，用于比较本地/服务端快照哪个更新。

### 70-87 行：saveLocalSession / loadLocalSession

```ts
export function saveLocalSession(session) {
  try { uni.setStorageSync(SESSION_KEY, JSON.stringify(session)) }
  catch { /* 存储失败不影响主流程 */ }
}
export function loadLocalSession(): LearningSession | null {
  try {
    const raw = uni.getStorageSync(SESSION_KEY) as string | undefined
    if (!raw) return null
    const parsed = JSON.parse(raw) as LearningSession
    return parsed && parsed.date && parsed.phase ? parsed : null
  } catch { return null }
}
```

一个写、一个读，都是同步 API（`uni.setStorageSync` / `getStorageSync`）。全部包 `try/catch`：本地存储失败（空间满、隐私模式）不能让学习流程崩掉。读取时校验 `date` 和 `phase` 存在，避免脏数据。

### 89-118 行：暂存断点的存 / 读

```ts
export function saveDeferredBreakpoint(bp: DeferredBreakpoint): void {
  uni.setStorageSync(DEFERRED_KEYS[bp.reason], JSON.stringify(bp))  // 按 reason 分键
}
export function loadDeferredBreakpoint(userId, today, reason?) {
  const readOne = (r) => { /* 读单键，校验 userId/date/数组结构 */ }
  if (reason) return readOne(reason)                 // 指定来源只读一个
  return readOne('prompt') ?? readOne('resume')      // 不指定：优先 prompt，其次 resume
}
```

- 存：按 `reason` 选键，两个来源互不覆盖。
- 读：`readOne` 读单个键并做三重校验——用户匹配、日期匹配（跨日失效）、`newQueue`/`countedNewWordIds` 是数组（结构完整）。不传 reason 时两个都找，**优先 prompt**，因为弹窗场景更紧急（用户正等着弹窗）。

### 120-139 行：清除

```ts
export function clearDeferredBreakpoint(reason?) {
  if (reason) removeStorageSync(DEFERRED_KEYS[reason])   // 只清一个来源
  else { remove(resume); remove(prompt) }                // 不传则全清
}
export function clearLocalSession() { removeStorageSync(SESSION_KEY) }
```

清除暂存（可指定来源）和主快照。

### 141-155 行：pickNewerSession 选较新快照

```ts
export function pickNewerSession(local, remoteRaw) {
  if (!remoteRaw) return local
  const remote = JSON.parse(remoteRaw)
  if (!remote?.date || !remote?.phase) return local
  if (!local) return remote
  return (remote.savedAt ?? '') >= (local.savedAt ?? '') ? remote : local
}
```

断点有**两份**：本地缓存 + 服务端（登录用户的 `lastLearningPosition`）。这里比较两者的 `savedAt`，取较新的那个——用户在手机 A 学到一半、换手机 B 继续，也能拿到最新进度。服务端数据坏了（无 date/phase）就退回本地。

### 157-171 行：isResumableSession 能否恢复

```ts
export function isResumableSession(session, today, userId?) {
  if (!session || session.date !== today) return false              // 空/跨日
  if (!session.userId || (userId && session.userId !== userId)) return false  // 串号保护
  if (session.phase === 'review' && queue 为空) return false         // 死状态
  return phase 是 review | new | writing                             // 只认这三个阶段
}
```

三道关卡：① 必须是今天、非空；② 必须有 userId 且匹配当前用户（老快照无 userId 直接丢弃，保守防串号）；③ `review` 阶段但队列为空是"死状态"（补掌握队列构建失败留下的），不可恢复。最后只认 `review`/`new`/`writing` 三个阶段可恢复（`idle`/`result` 不算断点）。

---

## 第二部分：stores/learning.ts（状态机与业务层）

### 1-28 行：导入

- 1-2：Pinia 的 `defineStore` + Vue 的 `computed`/`ref`。
- 3-7：共享 DTO 类型。
- 8：`useUserStore`（401 重新登录用）。
- 9：`ApiError`（401 判断用）。
- 10：词库缓存（反查单词素材用）。
- 11-12：后端 API——提交拼写、到期复习、每日任务、保存会话。
- 13-27：`learning-session.ts` 的读写函数与类型。
- 28：图片路径解析工具。

### 30-47 行：StudyItem 单个学习词条

一个"当前要学的词"的完整数据：词义 ID、单词、音标、词性、中文/英文释义、例句/翻译、发音 URL、小图/大图、连续正确次数、状态、是否复习项。复习项和新词项共用这个结构，靠 `isReview` 区分。

### 49-52 行：阶段枚举与 10 词常量

```ts
export type LearningPhase = 'idle' | 'review' | 'new' | 'writing' | 'result'
export const TEN_WORD_PROMPT_INTERVAL = 10
```

状态机的五个状态：空闲 / 复习 / 学新词 / 拼写测试 / 每日总结。任一时刻只处于一个状态。

### 54-108 行：四个纯函数（可单测的决策逻辑）

把这些判断抽成**不依赖任何状态的纯函数**，是为了能写单测覆盖（这是之前"到 50 不弹"bug 的教训）。

- **54-69 `shouldPromptAtWord`**：刚学完第 N 个词是否弹窗。规则：词序号是 10 的倍数（10/20/30…）且这个序号没弹过（`lastPromptIndex !== wordNumber`）才弹。与"从哪个词开始、答对几个"无关——这就是用户要的"到 50 必弹"。
- **71-82 `shouldReviewFirst`**：恢复断点时，若停在 new/writing 且有到期复习，先复习。
- **84-90 `shouldReviewBeforePrompt`**：10 词弹窗触发时，若有到期复习，先复习再弹。
- **92-108 `collectReviewIds`**：**统一复习口径的核心**——到期词 ID ∪ 未完成复习任务 ID，用 `Set` 去重。全应用所有"要不要复习、复习什么"都用它，解决了过去两套口径打架的问题。

### 110-115 行：AnswerFeedback

答题反馈：是否正确、是否重试、正确答案、后端返回的完整结果（含 `nextReviewAt` 等）。

### 117-151 行：store 的所有状态（ref）

这是状态机的"记忆"：

- 118-123：userId、当前阶段、复习队列/位置、新词队列/位置。
- 124-127：当日任务、服务端会话原始串、会话日期。
- 128-132：loading、error、当前输入、答题反馈、是否重试。
- 133-136：`countedNewWordIds`（已计数新词，防重复计数）、`failedTaskIds`（提交成功但完成任务失败的任务，只重试任务不重学词）。
- 137-143：`pendingTenWordPrompt`（待弹窗）、`showTenWordModal`（弹窗显示中）、`lastPromptIndex`（上次弹窗序号）、`remediationMode`（补掌握模式）。
- 144-151：`stats` 五个统计字段。

### 153-166 行：computed 派生值

- `current` / `newCurrent`：当前复习题 / 当前新词（`queue[index]` / `newQueue[newIndex]`）。
- `total` / `progressLabel` / `progressPercent`：复习进度（数量、文字 "3 / 10"、百分比）。`total` 用 `|| 1` 防除零。
- `newTotal` / `newProgressLabel` / `newProgressPercent`：新词进度，同理。

### 168-216 行：buildDueItems 构建统一复习队列

"要复习什么"的唯一入口：

1. 174-175：可选地先刷新当日任务。
2. 176-181：并行拉取"到期词"和词库；算出到期 ID + 未完成任务 ID，用 `collectReviewIds` 取并集。
3. 182：并集为空直接返回空数组。
4. 184-191：建两个查找表——到期词详情（拿 correctStreak/status）、词义 ID → 词义+单词。
5. 192-215：把每个复习 ID 反查成 StudyItem（图片/发音用工具解析，复习项 `isReview=true`），过滤掉词库里找不到的（词表重建后 ID 可能对不上）。

### 218-242 行：refreshStudyItemsMedia 补齐素材

快照里存的 StudyItem 可能是加音频**之前**生成的（发音 URL 为空）。恢复时按词义 ID 反查最新词库，补齐发音/音标/图片。词义字段（释义、例句）**保留快照值**——因为用户可能正在拼写这个词，改词义会影响答案。这是"发音素材待接入"那个 bug 的修复。

### 244-252 行：shuffleBatch 批次内洗牌

Fisher-Yates 洗牌算法。只打乱传入数组自身的顺序，不改数据库 sortOrder。

### 254-298 行：buildItemsByIds 按 ID 构建学习项

和 buildDueItems 类似，但输入是明确的 ID 列表（新词批次或补掌握队列）：

- 新词（`isReview=false`）：构建后洗牌（背单词乱序）。因为 ID 由后端按 10 词/批给出，洗牌不跨批次。
- 复习（`isReview=true`）：保持到期时间顺序，不洗牌。

### 300-316 行：pendingNewWordIds / loadDailyTasks

- `pendingNewWordIds`：今日尚未完成的新词任务 ID（后端已排除历史学过和今日完成的词）。
- `loadDailyTasks`：拉当日任务、日期、服务端会话串。失败时静默置空（不影响学习）。**`sessionDate` 就是在这里被设置的**——早先发现断点恢复依赖它，若此请求失败则无法恢复。

### 318-345 行：persistSession 保存快照

每次状态变化都调它落盘：

- 320：idle/result 阶段或没有日期时不保存。
- 321-339：组装完整快照（所有状态字段 + savedAt）。
- 340-344：本地同步写（立即），服务端异步同步（失败不影响学习）。

### 348-391 行：restoreSession 恢复断点

1. 349-352：加载任务、取本地/服务端较新快照、校验能否恢复（前面讲的三道关卡）。
354-360：数组结构校验。
2. 361-365：**并行补齐发音/图片素材**（调 refreshStudyItemsMedia）。
3. 366-389：把快照的每个字段恢复到 store。`Math.min(Math.max(...))` 把 index 夹在合法范围，防止越界。
4. 390：返回恢复到的阶段。

### 393-412 行：deferCurrentBreakpoint 暂存断点

"复习优先"被打断时调用：把当前的新词/拼写进度打包成 DeferredBreakpoint（带 reason），存到独立键。存的是 `newQueue/newIndex` 等，因为要继续的是新词。

### 414-449 行：restoreDeferredBreakpoint 恢复暂存

复习跑完后调用：

- 419-428：读出暂存、补齐素材、恢复新词队列/位置/统计/弹窗标记。
- 429：清除该来源的暂存。
- 431-440：如果断点在 `writing`，要重建单元素复习队列（`queue=[当前词]`），否则 writing 页没有当前题。
- 441-446：恢复阶段；如果 `pendingTenWordPrompt` 为真，直接打开弹窗（不让用户再点一次 Continue）。
- 447-448：落盘、返回 true。

### 451-467 行：exitAndSave / clearSession

- `exitAndSave`：中途退出时保存断点，然后阶段置 idle。
- `clearSession`：结束/重置时清本地快照、暂存、服务端快照。

### 469-523 行：startReview 进入复习页

进入复习的总入口，逻辑最绕：

- 472-476：如果已经在 review 且有题，早退（401 重登后同步 userId）。
- 482：`restoreSession`——**先尝试恢复断点**。
- 483-501：恢复成功时，若断点在 new/writing 且有到期复习（`shouldReviewFirst`），则**暂存断点 → 切到复习**（复习优先）；否则直接回到断点阶段。
- 504-507：无有效断点 → `reset(true)` 清掉昨日残留统计（否则今天学几个词就拿旧计数触发弹窗）；构建复习队列；无复习则走 `enterNewWordsGuarded`。
- 508-515：有复习 → 设置复习队列进 review。
- 516-522：异常处理——报错时进 result，finally 关 loading。

### 526-584 行：checkAnswer 提交答案

核心答题逻辑：

- 531-536：组装请求体。是否重试决定 `attemptType`（`immediate_retry` 立即重试不计掌握 / `scheduled` 计划测试才计）。
- 538-551：提交；401 时重新登录、**刷新任务**（防止用失效 task id）、重试。
- 554-575：答对时——统计+1；复习项 `reviewed+1`；新掌握 `newlyMastered+1`；该完成任务时调 `completeMatchingTask`，**只有任务成功才把新词计数 +1**（并去重）。
- 576-578：答错时 `wrong+1`。
- 580-583：组装反馈、落盘、返回。

注意：**10 词弹窗的计数已经不在这里了**——改到 `nextNewWord` 按词序号判断（见下文），这里只管"答对/答错/完成任务/计数"。

### 586-607 行：completeMatchingTask 完成任务

找到当前词对应的每日任务并标记完成。找不到任务视为无需完成（返回 true）。失败时记入 `failedTaskIds`，返回 false——**不把词重新推进队列**，避免重复写答题记录。

### 609-615 行：prepareRetry

答错后进入"重试模式"：清输入和反馈、置 `isRetryMode=true`、落盘。

### 617-633 行：next 当前题结束

复习/答题页点下一题：

- 622-626：队列还有题 → index+1 继续。
- 627-631：复习跑完 → 先尝试 `restoreDeferredBreakpoint`，恢复了就回到暂存的新词断点（复习优先的"回到断点"就在这里）。
- 632：没断点可恢复 → `enterNewWordsGuarded`。

### 635-676 行：enterNewWords 进入新词

- 639-643：拉任务、构建今日待学新词、设置新词队列。
- 644-646：有新词 → 进 `new` 阶段、`remediationMode=false`。
- 648-665：没有新词 → 检查未完成复习任务，构建补掌握队列；有则进补掌握模式（review），没有则进 result。**空队列 + review 是死状态，必须避开**（前面 isResumableSession 的死状态就来自这里没防住的历史版本）。
- 667-675：落盘、异常处理。

### 678-699 行：enterNewWordsGuarded 新词守卫（方案甲）

所有"主动进入新词"的入口都走它：

- 685：用统一口径（`buildDueItems`）检查有无复习。
- 686-697：有复习 → 进复习队列（`remediationMode=false`，明确注释"这不是补掌握模式，是复习没做完挡住新词"）。这样口径和后端 `completeDailyTask` 校验一致，避免"学了但任务被拒、计数不涨"。
- 698：无复习 → 真正进入新词。

### 701-715 行：learnCurrentWord

New Word 页点"我学会了"：把当前新词放进单元素队列、进 `writing` 阶段做拼写测试。

### 717-762 行：nextNewWord 拼写完成后的决策（10 词弹窗核心）

- 719-721：清输入/反馈/重试态。
- 722-727：如果已有 `pendingTenWordPrompt`（复习回来后），打开弹窗。
- 730-733：算词序号 `newIndex+1`，调 `shouldPromptAtWord` 判断是否到 10 的倍数。
- 733-753：该弹窗时——**先查复习**：若有到期复习（`shouldReviewBeforePrompt`），设 `pendingTenWordPrompt=true`、暂存断点（reason='prompt'）、切复习，复习完再弹；否则直接弹窗。
- 754-761：不弹窗时——队列还有词则 index+1 回 `new`，否则进 result。

### 764-810 行：continueLearning 弹窗选"继续学习"

- 767：关弹窗。
- 768-780：先重试之前失败的任务完成请求（只重试任务，不重学词）。
- 781-786：新词队列还有 → index+1 继续。
- 787-803：队列耗尽 → 重新加载任务、构建更多待学新词；没有更多 → 进 result 并 `clearSession`（**空路径也要落盘**，否则重启又弹一次）。
- 804-809：异常时恢复弹窗，让用户能重试而不是卡住。

### 812-823 行：finishForToday / goResult

弹窗选"结束"或用户主动结束：关弹窗、清待弹标记、进 result、清会话。

### 825-848 行：reset 重置会话

清空所有状态。`keepUserId=true` 保留用户（跨日开新会话用）。清 `lastPromptIndex`、暂存断点、会话。

### 850-893 行：return 暴露

Pinia setup store 必须返回所有页面要用的状态和方法。前一半是响应式状态/computed，后一半是函数（startReview / checkAnswer / next / nextNewWord / continueLearning / restoreSession 等），供各页面调用。

---

## 一句话总结整条链路

1. **打开 App** → `startReview` → 尝试 `restoreSession`：有断点且停在新词/拼写但还有复习 → `deferCurrentBreakpoint` 暂存 → 先复习。
2. **答题** → `checkAnswer` → 提交拼写 → 完成任务 → 完成任务才计数。
3. **一题结束** → `next`（复习队列）：有下一题继续；跑完 → `restoreDeferredBreakpoint` 回到断点，或 `enterNewWordsGuarded` 进新词。
4. **学新词** → `learnCurrentWord` → writing 页拼写 → `nextNewWord`：到 10 的倍数 → 有复习先复习、复习完弹窗，无复习直接弹窗。
5. **弹窗** → Continue（`continueLearning`）继续，或 Finish（`finishForToday`）进总结、清会话。
6. **全程** 每次状态变化都 `persistSession` 落盘（本地+服务端），关掉再开能接上。
