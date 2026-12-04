-- 移除 LearningRecord 表。
-- 该表由最初的 init migration 创建，早已被 UserWord 取代：
-- 全项目无任何代码读写它，且表内数据为 0 行，属于纯历史遗留。
-- 历史 migration 保留不动，仅以本 migration 记录结构变更。

DROP TABLE IF EXISTS "LearningRecord";
