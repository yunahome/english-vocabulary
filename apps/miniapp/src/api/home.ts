import type { HomeSummaryDto } from '@english-vocabulary/shared'
import { request } from './request'

export function getHomeSummary(): Promise<HomeSummaryDto> {
  return request<HomeSummaryDto>({ url: '/home/summary' })
}
