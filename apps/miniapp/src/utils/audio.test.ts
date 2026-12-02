import assert from 'node:assert/strict'
import test from 'node:test'
import { hasPronunciation } from './audio'

/**
 * 发音 URL 有效性自测（纯函数，不依赖 import.meta.env）。
 * 运行：cd apps/miniapp && ../server/node_modules/.bin/tsx --test src/utils/audio.test.ts
 *
 * 背景：New Word 页进入时自动播放，URL 无效必须静默跳过（不弹 toast），
 * 有效时才调用 innerAudioContext.play()。
 */

test('有效 URL：https 完整地址', () => {
  assert.equal(hasPronunciation('https://cdn.example.com/audio/apple.mp3'), true)
})

test('有效 URL：http 完整地址', () => {
  assert.equal(hasPronunciation('http://localhost:3000/api/audio/apple.mp3'), true)
})

test('有效 URL：API 相对路径', () => {
  assert.equal(hasPronunciation('/audio/apple.mp3'), true)
})

test('无效 URL：空值应静默跳过', () => {
  assert.equal(hasPronunciation(null), false)
  assert.equal(hasPronunciation(undefined), false)
  assert.equal(hasPronunciation(''), false)
})

test('无效 URL：非路径非 http（如 emoji 占位）', () => {
  assert.equal(hasPronunciation('📚'), false)
  assert.equal(hasPronunciation('apple.mp3'), false)
})