/**
 * 音频 URL 解析。
 *
 * 数据库 pronunciationUrl 存相对路径 `/audio/xxx.mp3`，
 * 这里拼成小程序可播放的完整 URL：
 * - 优先用 VITE_AUDIO_BASE_URL（生产切 COS 时只需改这个环境变量）
 * - 未配置时从 VITE_API_BASE_URL 推导（去掉末尾 /api）
 * - 已经是 http(s) 的 URL 原样返回（兼容未来直接存完整 URL）
 */

const DEFAULT_API_BASE_URL = 'http://localhost:3000/api'

function getAudioBaseUrl(): string {
  const explicit = import.meta.env.VITE_AUDIO_BASE_URL
  if (explicit) return explicit.replace(/\/+$/, '')

  const apiBase = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL).replace(/\/+$/, '')
  return apiBase.replace(/\/api$/, '')
}

/** 把相对路径解析为可播放的音频 URL；空值返回空字符串 */
export function resolveAudioUrl(url: string | null | undefined): string {
  if (!url) return ''
  if (/^https?:\/\//.test(url)) return url
  if (!url.startsWith('/')) return ''
  return `${getAudioBaseUrl()}${url}`
}
