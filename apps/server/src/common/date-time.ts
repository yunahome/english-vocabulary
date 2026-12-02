export const DEFAULT_TIME_ZONE = 'Asia/Shanghai'

export function isValidTimeZone(value?: string | null): value is string {
  if (!value) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function resolveTimeZone(value?: string | null): string {
  return isValidTimeZone(value) ? value : DEFAULT_TIME_ZONE
}

function timeZoneParts(now: Date, timeZone: string): Record<string, string> {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: resolveTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return Object.fromEntries(
    formatter
      .formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  )
}

/** 用户时区下的 YYYY-MM-DD */
export function dateKeyInTimeZone(now: Date, timeZone: string): string {
  const parts = timeZoneParts(now, timeZone)
  return `${parts.year}-${parts.month}-${parts.day}`
}

/** 用户时区下的小时（0-23） */
export function hourInTimeZone(now: Date, timeZone: string): number {
  return Number(timeZoneParts(now, timeZone).hour)
}

/**
 * 用户时区下某个自然日的 00:00 对应的 UTC 时间。
 * 用于按 firstLearnedAt 等绝对时间戳统计"当天"数据。
 */
export function startOfDayInUtc(dateKey: string, timeZone: string): Date {
  const utcMidnight = new Date(`${dateKey}T00:00:00.000Z`).getTime()
  // 取 UTC 正午作为基准，读出它在目标时区的"当地时钟"，反推当地零点对应的 UTC 偏移。
  // 用正午避免跨日歧义（UTC 午夜在很多时区是前一天）。
  const probe = new Date(utcMidnight + 12 * 3600000)
  const parts = timeZoneParts(probe, timeZone)
  const localClockMs =
    Number(parts.hour) * 3600000 +
    Number(parts.minute ?? '0') * 60000
  // probe 的当地时钟 - 当地零点 = localClockMs，所以当地零点 = probe - localClockMs
  return new Date(probe.getTime() - localClockMs)
}

/** DailyLearning 的 Date 字段固定存某个自然日对应的 UTC 零点 */
export function parseDateKey(dateKey: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error('日期格式无效，应为 YYYY-MM-DD')
  }
  const value = new Date(`${dateKey}T00:00:00.000Z`)
  if (
    Number.isNaN(value.getTime()) ||
    value.toISOString().slice(0, 10) !== dateKey
  ) {
    throw new Error('日期格式无效，应为 YYYY-MM-DD')
  }
  return value
}
