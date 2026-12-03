-- 移除历史遗留的 Unit / Level / LevelWord / UserLevel 四张表。
-- 当前课程仅由 Stage + StageWord（阶段必学词）驱动：每日任务、阶段解锁
-- 全部基于 StageWord，Unit/Level 不参与任何业务逻辑，前端也从不消费。
-- 按外键依赖顺序删除：先删引用表，再删被引用表。
-- 历史 migration 保留不动，仅以本 migration 记录结构变更。

DROP TABLE IF EXISTS "UserLevel";
DROP TABLE IF EXISTS "LevelWord";
DROP TABLE IF EXISTS "Level";
DROP TABLE IF EXISTS "Unit";
