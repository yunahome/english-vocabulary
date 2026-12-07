-- 移除 DailyTask.retryCount 字段。
-- 该字段在 PRD 早期规划中用于记录任务重试次数，但实现时改用前端
-- failedTaskIds 数组记录失败任务、重试只重新完成任务，从不对本字段递增。
-- 数据库 211 行全部为 0，唯一代码引用是把值透传进 DTO（前端不使用）。
-- 历史 migration 保留不动，仅以本 migration 记录结构变更。

ALTER TABLE "DailyTask" DROP COLUMN IF EXISTS "retryCount";
