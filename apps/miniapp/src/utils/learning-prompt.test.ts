import assert from 'node:assert/strict'
import test from 'node:test'
import {
  shouldPromptAtWord,
  collectReviewIds,
  hasPendingReview,
  shouldReviewBeforePrompt,
  shouldReviewFirst,
  TEN_WORD_PROMPT_INTERVAL,
} from '../stores/learning'

/**
 * 10 词弹窗 + 复习优先 自测（纯函数）。
 * 运行：cd apps/miniapp && ../server/node_modules/.bin/tsx --test src/utils/learning-prompt.test.ts
 *
 * 背景：用户实测新词学到 50 不弹窗。旧逻辑用 `newWords % 10 === 0` 且只在答对时
 * 计数，答错/断点恢复会导致计数落后于词序号。新逻辑按「第 N 个词」判断，
 * 凡是 10 的倍数（10/20/30/40/50...）就弹，与答对错、从哪里开始无关。
 */

test('第 10/20/30/40/50 个词都触发弹窗', () => {
  for (let n = TEN_WORD_PROMPT_INTERVAL; n <= 50; n += TEN_WORD_PROMPT_INTERVAL) {
    const r = shouldPromptAtWord(n, 0)
    assert.equal(r.prompt, true, `第 ${n} 个词应触发`)
    assert.equal(r.lastPromptIndex, n)
  }
})

test('非 10 倍数的词不触发', () => {
  for (const n of [1, 9, 11, 44, 49, 51]) {
    assert.equal(shouldPromptAtWord(n, 0).prompt, false, `第 ${n} 个词不应触发`)
  }
})

test('用户实测场景：断点从第 44 个词继续，到第 50 个词触发', () => {
  // 44 之前已在 40 弹过（lastPromptIndex=40），44→50 途中只有 50 触发
  let last = 40
  let prompts = 0
  for (let n = 45; n <= 50; n++) {
    const r = shouldPromptAtWord(n, last)
    last = r.lastPromptIndex
    if (r.prompt) prompts++
  }
  assert.equal(prompts, 1, '44→50 应在第 50 个词弹 1 次')
  assert.equal(last, 50)
})

test('同一序号不重复弹（重试/恢复保护）', () => {
  const first = shouldPromptAtWord(20, 0)
  assert.equal(first.prompt, true)
  const again = shouldPromptAtWord(20, first.lastPromptIndex)
  assert.equal(again.prompt, false, '第 20 个词已弹过，不应重复')
})

test('任意起点：只要到达 10 的倍数就弹', () => {
  for (let start = 1; start <= 50; start++) {
    const r = shouldPromptAtWord(start, 0)
    const shouldBe = start % TEN_WORD_PROMPT_INTERVAL === 0
    assert.equal(r.prompt, shouldBe, `起点 ${start} 判断错误`)
  }
})

test('10 词弹窗前先复习：应弹且有复习时先复习', () => {
  assert.equal(shouldReviewBeforePrompt(true, 6), true, '应弹且有 6 个复习 → 先复习')
  assert.equal(shouldReviewBeforePrompt(true, 0), false, '应弹但无复习 → 直接弹')
  assert.equal(shouldReviewBeforePrompt(false, 6), false, '不该弹时不触发')
  assert.equal(shouldReviewBeforePrompt(false, 0), false)
})

test('统一复习口径：到期词 + 未完成任务取并集去重', () => {
  const ids = collectReviewIds(['s1', 's2', 's3'], ['s3', 's4'])
  assert.deepEqual([...ids].sort(), ['s1', 's2', 's3', 's4'])
  assert.equal(ids.length, 4, '重复的 s3 只算一次')
})

test('统一复习口径：单边为空时返回另一边', () => {
  assert.deepEqual(collectReviewIds(['s1'], []), ['s1'])
  assert.deepEqual(collectReviewIds([], ['s2']), ['s2'])
  assert.deepEqual(collectReviewIds([], []), [])
})

test('方案甲：有未完成 review 任务时禁止进入新词', () => {
  assert.equal(hasPendingReview([
    { taskType: 'review', taskStatus: 'pending' },
    { taskType: 'new', taskStatus: 'pending' },
  ]), true)
  assert.equal(hasPendingReview([
    { taskType: 'review', taskStatus: 'completed' },
    { taskType: 'new', taskStatus: 'pending' },
  ]), false)
  assert.equal(hasPendingReview([{ taskType: 'new', taskStatus: 'pending' }]), false)
  assert.equal(hasPendingReview([]), false)
})

test('复习优先：断点停在新词/拼写且有到期复习时先复习', () => {
  assert.equal(shouldReviewFirst('new', 6), true)
  assert.equal(shouldReviewFirst('writing', 3), true)
  assert.equal(shouldReviewFirst('new', 0), false, '无到期复习不切')
  assert.equal(shouldReviewFirst('review', 6), false, '本就在复习不重复切')
  assert.equal(shouldReviewFirst('result', 6), false, '总结阶段不切')
  assert.equal(shouldReviewFirst(null, 6), false, '无断点不切')
})
