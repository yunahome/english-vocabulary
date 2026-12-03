# Database Design

数据库：PostgreSQL 16（Docker 容器 `english-vocabulary-postgres`），ORM：Prisma 6.19.3。
无 Docker 时可用 PGlite 通过 PostgreSQL 协议暴露 5432 端口，代码无需改动。

## 当前表清单（17 张业务表）

完整定义见 `apps/server/prisma/schema.prisma`，迁移 SQL 见 `apps/server/prisma/migrations/`。

| 分组 | 表 | 说明 |
| --- | --- | --- |
| 旧联调 | `Word` | 单词词条（含 `lemma` / `imageUrl` / `pronunciationUrl`） |
| 旧联调 | `User` | 用户（`openid` 唯一） |
| 旧联调 | `LearningRecord` | 早期熟悉度记录，向后兼容保留 |
| 课程 | `Stage` | 五个学习阶段（Elementary / Junior High / Senior High / CET-4 / IELTS） |
| 课程 | `Unit` | 阶段内课程单元（历史结构，不参与业务逻辑） |
| 课程 | `Level` | 关卡分组（历史结构，导入时每 100 词一个，仅后台记账，非用户可感知的闯关） |
| 词汇 | `WordSense` | 单词的具体词义、词性、例句 |
| 词汇 | `WordForm` | 词形变化 |
| 关联 | `LevelWord` | 关卡 → 词义（`sortOrder`；历史结构，不驱动任务与解锁） |
| 关联 | `StageWord` | 阶段必学词义（`isRequired` / `sortOrder`） |
| 掌握 | `UserWord` | 用户 × 词义的掌握状态（唯一 `userId + wordSenseId`） |
| 掌握 | `WritingRecord` | 每次拼写提交的完整历史 |
| 进度 | `UserStage` | 用户阶段解锁状态 |
| 进度 | `UserLevel` | 用户关卡进度 |
| 每日 | `DailyLearning` | 每日汇总（新词数 / 复习数 / 掌握数 / 最低任务完成标记） |
| 每日 | `DailyTask` | 当日具体任务（唯一 `userId + learningDate + wordSenseId + taskType`） |
| 复习 | `ReviewRecord` | 复习记录 |

## 关键类型约定

- 旧 `Word.id` / `User.id` 为 `text`；新课程体系的主键与外键使用 `@db.Uuid`。
- 因此 `UserWord.userId` / `DailyTask.userId` 为 `text`，而 `wordSenseId` / `stageId` / `levelId` 为 `@db.Uuid`。
- 时间统一由服务端生成，掌握间隔判断以服务器时间为准。

## 种子数据

当前课程由 `pnpm db:seed`（建骨架，幂等）+ `pnpm --filter @english-vocabulary/server prisma:import-final`（导入最终词表）两步完成：

- `seed.ts` 建立阶段/Unit/Level 骨架；
- `import-final-wordlist.ts` 从 `final-wordlist.json` 全量重建 1079 词并按 Excel 行序写入 `sortOrder`；
- Elementary 共 1 个 Unit / 11 个 Level / 1079 个必学词义；
- 每个词含音标、中文释义、词性，关联到 `LevelWord` 与 `StageWord`；
- 每个词通过 `LevelWord` 关联到对应 Level、通过 `StageWord` 标记为 Elementary 必学。

`imageUrl` 目前多为空（小程序端映射为从 UI 图裁出的本地素材或 emoji 兜底）。`pronunciationUrl` 存 API 相对路径 `/audio/xxx.mp3`（1079 个词全部有值）：本地由后端 `GET /api/audio/:filename` 从 `data/audio/` 提供，真机发布时音频已全量上传腾讯云 COS、前端切 `VITE_AUDIO_BASE_URL` 即可，数据库不用改。刷新此字段用 `pnpm --filter @english-vocabulary/server prisma:backfill-audio`。

## 业务规则位置

三次有效正确、立即重试不计、答错清零、+7 天复习、阶段解锁等规则**不固化在数据库约束里**，由 `LearningService` / `ProgressService` 用代码实现：

- `POST /api/learning/writing`：每次写 `WritingRecord` + upsert `UserWord`；
- `GET /api/progress/daily-tasks`：按当前解锁阶段的 `StageWord` 生成当日新词任务；
- `POST /api/progress/daily-tasks/:id/complete`：同步 `DailyLearning` 计数与最低任务完成标记。
