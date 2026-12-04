-- 移除 StageWord.isRequired 字段。
-- 该字段用于区分"必学/非必学"词，但当前所有 1079 条 StageWord 记录
-- 均为 isRequired=true，从未出现 false，这个开关从未起作用。
-- 现在口径统一为：阶段中的每一个词都是必学词，由 StageWord 关联本身表达。
-- StageWord 表保留（承载阶段→词义映射与 sortOrder 顺序）。
-- 历史 migration 保留不动，仅以本 migration 记录结构变更。

ALTER TABLE "StageWord" DROP COLUMN IF EXISTS "isRequired";
