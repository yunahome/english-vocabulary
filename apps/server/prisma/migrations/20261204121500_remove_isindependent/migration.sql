-- 移除 WritingRecord.isIndependent 字段。
-- 该项目从未提供"辅助拼写/看答案后拼写"的交互，前端永远传 true，
-- 数据库 200 条记录也全部为 true，此字段是死开关，无业务价值。
-- "立即重试不计掌握次数"由 attemptType=immediate_retry 实现，与本字段无关，保留。
-- 历史 migration 保留不动，仅以本 migration 记录结构变更。

ALTER TABLE "WritingRecord" DROP COLUMN IF EXISTS "isIndependent";
