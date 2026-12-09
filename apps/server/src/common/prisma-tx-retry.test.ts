import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { withTransactionRetry } from './prisma-tx-retry'

function conflictError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('serialization failure', {
    code: 'P2034',
    clientVersion: '6.19.3',
  })
}

test('retries P2034 conflicts until the operation succeeds', async () => {
  let calls = 0
  const result = await withTransactionRetry(
    async () => {
      calls++
      if (calls < 3) throw conflictError()
      return 'ok'
    },
    { maxRetries: 3, baseDelayMs: 0 },
  )

  assert.equal(result, 'ok')
  assert.equal(calls, 3)
})

test('does not retry non-conflict errors', async () => {
  let calls = 0
  await assert.rejects(
    withTransactionRetry(
      async () => {
        calls++
        throw new Error('business error')
      },
      { maxRetries: 3, baseDelayMs: 0 },
    ),
    /business error/,
  )

  assert.equal(calls, 1)
})

test('gives up after the configured number of retries', async () => {
  let calls = 0
  await assert.rejects(
    withTransactionRetry(
      async () => {
        calls++
        throw conflictError()
      },
      { maxRetries: 2, baseDelayMs: 0 },
    ),
    (error) =>
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2034',
  )

  assert.equal(calls, 3)
})
