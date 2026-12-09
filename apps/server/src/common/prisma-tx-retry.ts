import { Prisma } from '@prisma/client'

const CONFLICT_CODES = new Set(['P2034'])

export interface RetryOptions {
  maxRetries?: number
  baseDelayMs?: number
}

/**
 * 重试因 Serializable 冲突 / 死锁而失败的事务。
 *
 * PostgreSQL 的 40001（serialization_failure）在 Prisma 里表现为 P2034，
 * 标准处理方式是整笔事务重做：回调必须包含完整业务逻辑，不能只重试其中一条语句。
 * 非冲突错误（如 NotFoundException、P2002）不会被重试。
 */
export async function withTransactionRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const { maxRetries = 3, baseDelayMs = 25 } = options

  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      const isConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        CONFLICT_CODES.has(error.code)

      if (!isConflict || attempt >= maxRetries) throw error

      const delay = baseDelayMs * 2 ** attempt + Math.random() * baseDelayMs
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}
