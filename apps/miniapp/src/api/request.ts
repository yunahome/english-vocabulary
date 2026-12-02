import type { ApiResponse } from '@english-vocabulary/shared'
import { clearAuthToken, getAuthToken } from '@/utils/auth-storage'

type RequestMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

interface RequestOptions<TData> {
  url: string
  method?: RequestMethod
  data?: TData
}

const DEFAULT_BASE_URL = 'http://localhost:3000/api'

/** 携带 HTTP 状态码的请求错误，避免用 message 字符串猜状态码 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** 401 全局回调：由 user store 注册，用于清掉内存中的登录态，让下次 ensureUser 重新登录 */
let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler
}

function getBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '')
}

/**
 * uni-app 统一请求封装。
 * 后端所有接口返回 { code, data, message }，这里统一拆包并抛出可读错误。
 */
export function request<TResponse, TData = unknown>(
  options: RequestOptions<TData>,
): Promise<TResponse> {
  return new Promise((resolve, reject) => {
    const token = getAuthToken()
    uni.request({
      url: `${getBaseUrl()}${options.url}`,
      method: options.method ?? 'GET',
      data: options.data as Record<string, unknown> | undefined,
      header: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}), // 有 token 才带鉴权头，公开接口（登录/health）不带
      },
      success: (res) => {
        const body = res.data as ApiResponse<TResponse> | undefined
        const ok = res.statusCode >= 200 && res.statusCode < 300

        if (ok && body && body.code === 0) {
          resolve(body.data)
          return
        }

        if (res.statusCode === 401) {
          clearAuthToken()
          onUnauthorized?.()
        }
        reject(new ApiError(res.statusCode, body?.message || `请求失败：HTTP ${res.statusCode}`))
      },
      fail: (error) => {
        reject(new Error(error.errMsg || '网络请求失败'))
      },
    })
  })
}
