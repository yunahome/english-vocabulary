import type {
  StageDto,
  WordWithSensesDto,
} from '@english-vocabulary/shared'
import { request } from './request'

/** 课程树：仅 Stage（学习阶段） */
export function getStages(): Promise<StageDto[]> {
  return request<StageDto[]>({ url: '/catalog/stages' })
}

/** 全部单词（带 senses），用于把 wordSenseId 反查成可展示的词义 */
export function getCatalogWords(): Promise<WordWithSensesDto[]> {
  return request<WordWithSensesDto[]>({ url: '/catalog/words' })
}
