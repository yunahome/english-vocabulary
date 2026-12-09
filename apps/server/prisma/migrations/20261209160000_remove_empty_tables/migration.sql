-- 移除 WordForm 与 ReviewRecord 两张空表。
-- WordForm：早期规划用于存单词词形变化（run/ran/running），实现时未做该功能，
--   数据库 0 行、全项目零代码引用。
-- ReviewRecord：早期规划用于存每次复习的预约与完成记录，实现时复习历史改由
--   WritingRecord + UserWord.nextReviewAt 承载，数据库 0 行、零代码引用。
-- 同时移除 Word.forms、User.reviewRecords、WordSense.reviewRecords 三处反向关系字段
--   （Prisma 关系声明，已在 schema.prisma 中删除）。
-- 历史 migration 保留不动，仅以本 migration 记录结构变更。

DROP TABLE IF EXISTS "ReviewRecord";
DROP TABLE IF EXISTS "WordForm";
