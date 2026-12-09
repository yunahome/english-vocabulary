# 开发日志

按日期记录项目的重要变更、决策与排障过程。新记录追加在最前面。

> **约定**：每次修改代码并提交前，都要把本次变更追加到本文件对应日期的章节下（没有当天章节就新建一个），与 README 同步更新。

- [2026-12-09](#2026-12-09) — sortOrder 口径修复、数据库名订正、Serializable 事务冲突重试、删除 WordForm/ReviewRecord 空表、文档同步
- [2026-12-07](#2026-12-07) — 删除 DailyTask.retryCount 死字段
- [2026-12-04](#2026-12-04) — 死代码大清理：Unit/Level、LearningRecord、isIndependent、isRequired、早期联调页
- [2026-12-03](#2026-12-03) — 需求文档对齐实际实现、删除选择题需求、移除 Unit/Level、修正核心闭环
- [2026-12-01](#2026-12-01) — 复习优先、10 词弹窗重做、自动播放、今日统计口径、统一复习口径
- [2026-11-30](#2026-11-30) — 单词发音音频接入（edge-tts + COS）、真机发布链路打通、文档同步、三轮代码审查
- [2026-11-27](#2026-11-27) — 最终词表导入 1079 词、后端/前端严重问题修复、开发文档、代码审查
- [2026-11-26](#2026-11-26) — 核心学习闭环 MVP、10 词弹窗、断点恢复、PDF 词表、课程结构重组
- [2026-11-25](#2026-11-25) — 项目初始化（monorepo + 前后端骨架）、Docker/PGlite、微信登录、首页统计

---

## 2026-12-09

### 一句话总结

修正 `sortOrder` 两个字段的业务口径并修复历史数据，统一数据库名为 `english_vocabulary`，为 Serializable 事务补上 `P2034` 冲突重试，并同步全部文档。

### 主要工作

- **sortOrder 口径**：`StageWord.sortOrder` 保持课程顺序（最终词表行序 1–1079）；`WordSense.sortOrder` 改为词义在该单词内部的顺序，当前每词一义故全为 1。`import-final-wordlist.ts` 不再把课程行号写进 `WordSense`。
- **数据修复**：备份 1079 行到 `WordSense_sortOrder_backup_20261208`，UPDATE 1078 条历史误用数据为 1。验证 StageWord 仍为 1–1079 无重复，`world / 世界` 为 `sense_order=1 / stage_order=1067`。
- **数据库名**：`.env` 的 `POSTGRES_DB` / `DATABASE_URL` 由拼错的 `englis_vocabulary` 改为 `english_vocabulary`，数据库实例同步改名；重启 3000 后端与 5555 Prisma Studio 使其生效。
- **事务冲突**：`submitWriting` 使用 Serializable 防止并发丢失更新；新增 `src/common/prisma-tx-retry.ts`，对 Prisma `P2034`（PostgreSQL 40001）整事务重试至多 3 次（指数退避 + 抖动），重试时重算 `now`；全局过滤器把 P2034 映射为 409。新增 3 项单测。
- **文档同步**：根目录 README、`prd.md`、`docs/PRD.md`、`apps/server/DEVELOPMENT.md`、本日志；测试数字统一为 24/24。
- 代码与 README 已在 `82e79aa` 提交；本次文档同步单独提交。

#### 追加：删除 WordForm / ReviewRecord 两张空表（下午）

- 全量核查结论：`WordForm`（早期规划的词形变化）与 `ReviewRecord`（早期规划的复习预约）均 0 行数据、全项目零代码引用；复习历史实际由 `WritingRecord` + `UserWord.nextReviewAt` 承载。
- 操作：备份数据库到 `data/backups/` → schema 删两模型及三处反向关系字段（`Word.forms`、`User.reviewRecords`、`WordSense.reviewRecords`）→ migration `20261209160000_remove_empty_tables` → 文档同步。
- 文档同步：`prd.md`（两章节标注已移除）、`docs/Database-Design.md`、`docs/PRD.md`、`README.md`、`AGENTS.md`、`apps/server/DEVELOPMENT.md` 表数 12→10；`docs/UI-Specification.md`、`docs/API-Specification.md`、`database/README.md` 不涉及两表，无需改。
- 澄清：`User.userStages` 每个用户 5 条是正常设计（5 阶段各一条状态记录，status 存 locked/unlocked/completed）；`Stage.userStages` 是关系另一端，不能删；`Stage.isActive` 在用，控制阶段展示。
- 数据库实测：业务表 12→10 张；Word 1079 词、UserStage 155 条完好。

### 验证

- `typecheck` 通过；后端单测 **24/24** 通过；`pnpm build` 通过。
- 3000 端口后端重启后 `/api/health` 返回 ok；Prisma Studio（5555）可访问。
- `lesson-words-extra.ts` 确认仍被 `seed.ts` 引用（80 条扩展词），未删除。
- 提交状态：`main` 领先 `origin/main`，尚未 push。

---

## 2026-12-07

### 删除 DailyTask.retryCount 死字段

- 背景：PRD 早期规划用于记录任务重试次数，但实现时改用前端 `failedTaskIds` 数组，重试只重新完成任务、从不递增此字段。数据库 211 行全为 0，代码仅后端透传进 DTO（前端不用）。
- 操作：备份 → schema 删字段 → migration `20261207141500` → shared DTO 删字段 → prd.md 字段列表订正 → 全量验证。
- 验证：typecheck、单测 21/21、前端自测 14/14、E2E 48/48、build 全绿。
- 复查：12-04 清单里的空文件/目录、备份配置、未用依赖、死代码已全部删除，零残留。

---

## 2026-12-04

### 一句话总结

系统性清理历史遗留的死表/死字段/死页面：Unit/Level、LearningRecord、isIndependent、isRequired、早期联调页全部移除，业务表从 17 张精简到 12 张，数据模型与"5 阶段 + 阶段词"的设计完全一致。

### 主要工作

#### 1. 移除 LearningRecord 表（`dc5af37`）

- 该表由最初的 init migration 创建，早已被 `UserWord` 取代：全项目零代码引用、表内 0 行数据。
- 备份 → schema 删模型及 User/Word 两处反向关系字段 → migration `20261204120000_remove_learning_record` → 文档 13→12 张表。
- 教训：删模型要检查**所有模型**的反向关系字段（User 和 Word 都有），漏掉 Word 会导致 `prisma validate` 报错。

#### 2. 移除 isIndependent 辅助拼写死开关（`13ee439`）

- 项目从未提供"看提示/答案后拼写"的交互，前端永远传 `true`，数据库 200 条记录也全为 `true`——纯死开关。
- 删除：schema 字段 + migration `20261204121500` + DTO/共享类型/service/mastery-rules 门禁/8 处单测 + 前端传参 + E2E 7 处。
- **保留** `attemptType` 与 `immediate_retry` 机制——"答错后重试不计掌握"是核心规则。
- 文档区分两种"独立拼写"：核心闭环里的（用户自己拼写）保留，和字段绑定的"独立作答才计掌握"删除。

#### 3. 移除 isRequired 必学词开关（`c47c322`）

- 全量调查（Explore agent + 只读 SQL 核实）：1079 条 StageWord **全部** `isRequired=true`，从未出现 false。
- 关键区分：`isRequired` 字段（死开关，可删）vs `StageWord` 关联表（阶段→词映射 + sortOrder，删了课程结构就崩，必须保留）。
- 删除 7 处 `isRequired: true` 过滤（阶段词接口/首页进度×2/解锁校验/每日选词/有效阶段判定/自动解锁）+ seed/import 赋值 + E2E 1 处 + migration `20261204150000`。
- 所有词都是必学 → 代码改为查该阶段全部 StageWord，行为不变。

#### 4. 删除早期联调页（本轮，待提交）

- `stores/index.ts`（word store）只被 `pages/index/index.vue`（早期联调页）使用，该页不在 tabBar、无任何入口跳转，且依赖已删除的 `POST /api/words`——功能早已坏掉。
- 删除整套：`stores/index.ts`、`pages/index/index.vue`、`api/words.ts`、`pages.json` 注册、后端 `words.service.create()`、`create-word.dto.ts`、共享类型 `CreateWordInput`。
- 保留只读 `GET /api/words` 接口（E2E 有断言、对外可用）。

#### 5. 冗余排查与死代码清理（下午）

- 全量排查冗余：Explore agent 穷举 + 只读数据库查询交叉验证，输出分类清单。
- 删除死代码：shared 的 `WordDto`/`CreateUserInput`、缓存的 `refreshCatalogWords()`、store 的 `goResult()`（与 finishForToday 重复）。
- 删除未用依赖：`vue-i18n`、`@nestjs/microservices`、`@nestjs/websockets`、`@nestjs/mapped-types`，`pnpm install --lockfile-only` 更新锁文件。
- 删除空目录 4 个（`custom-tab-bar`、`catalog/dto`、`progress/dto`、`data/integration/batches`）与临时/备份文件 3 个（移入废纸篓可恢复）。
- 订正过时文档：测试数字（单测 21/E2E 48/前端自测 14）、鉴权口径、已删页面引用、`words.controller.ts` 注释路径。
- 排查结论（未改动，等确认）：`WordForm`/`ReviewRecord` 两表 0 行且零代码引用；`Word.lemma` 恒等于 word、`DailyTask.retryCount` 恒为 0——都可在单独一轮 migration 中清理（业务表 12→10）。
- 项目未上线：后端跑本机、数据库在 Docker，云端部署是未勾选待办。

#### 6. 数据库操作与排障记录

- 每次结构变更都用容器内 `pg_dump` 备份到 `data/backups/`（已 gitignore），文件名带日期。
- 用 Prisma Studio（`localhost:5555`）直观看 User / UserWord 表数据；用临时 tsx 脚本 + Prisma Client 直查真实数据（如确认 isRequired 全 true、200 条 WritingRecord 全 isIndependent=true）。
- 诊断"项目跑不起来"：根因是 `.env` 的 `VITE_API_BASE_URL` 用了上次真机调试的旧局域网 IP（电脑 DHCP 换了 IP），改回 `localhost` 重新编译解决。

### 验证与状态

- 每轮均通过：typecheck、后端单测 21/21、前端自测 14/14、E2E 48/48、前后端 build。
- 数据库实测：业务表 17→12 张；StageWord 1079 词完好、字段 6→5 个。
- 所有提交已推送，远端 `main` 与本地同步；两个外部只读 md（`前端必懂.md`/`后端必懂.md`）始终不纳入提交。

---

## 2026-12-03

### 一句话总结

让文档与代码实际实现对齐：修正产品定位/课程结构、删除不存在的选择题需求、移除未使用的 Unit/Level 课程结构、明确"先复习后新词"的核心闭环。

### 主要工作

#### 1. 需求文档对齐实际实现（`6812cc0`、`dd7c9ec`）

- 核实项目无"游戏化闯关"、无"多邻国借鉴"、无"选择题"玩法，删除 prd.md 中相关表述。
- 核心闭环改为"每日任务 → 到期复习 → 新词 → 拼写 → 总结"。
- 核实 `I Forgot This Word` 功能完整存在（后端 PUT 接口 + 词库页按钮），保留。

#### 2. 移除 Unit/Level 课程结构（`4cc63f6`）

- 调查结论：Unit 完全未用；Level 仅答题后静默记账，前端从不调用；任务/解锁全基于 StageWord。
- 备份 → schema 删 4 模型（Unit/Level/LevelWord/UserLevel）→ migration `20261203105000` → 删 3 个接口、2 个 helper、2 个 service 方法 → 删 2 个一次性脚本 → 前端/shared 类型清理 → E2E 删 4 组断言（52→48）。
- 业务表 17→13 张；重跑 import-final 验证 1079 词重建、用户记录 0 丢失。

#### 3. 明确核心闭环（`a4011b7`）

- 改为"到期复习 → 每日任务 → 学习新词 → 独立拼写 → 间隔复习 → 达到掌握标准 → 词库沉淀 → 阶段解锁"。
- 强调"先复习、再学新词"是项目最重要原则：首页入口、断点恢复、10 词弹窗前都遵守。

### 验证与状态

- typecheck、单测 21/21、前端自测 14/14、E2E 48/48、build 全绿；提交均已推送。

---

## 2026-12-01

### 功能点清单（昨日改动）

1. **复习优先 + 断点恢复**：恢复断点时若停在新词/拼写阶段且有复习，先进入复习；用独立快照 `ev_deferred_breakpoint_v1` 暂存新词断点，复习完成后自动恢复继续。
2. **10 词弹窗重做**：按新词序号判断（第 10/20/30... 个词完成就弹），与答对几题、断点起点无关；`lastPromptIndex` 防重复弹。
3. **弹窗前先复习**：10 词弹窗触发时若还有复习，先复习完再弹窗（复用 defer 机制）。
4. **进入 New Word 自动播放发音**：onMounted 自动播放当前词一次；音频实例复用、页面卸载时释放；URL 缺失静默跳过。
5. **复习间隔真实文案**：复习页"next review in 7 days"改为按后端 `nextReviewAt` 计算实际天数。
6. **apple 大图硬编码收敛**：复习页 apple 特判抽到 `nav.ts` 的 `resolveReviewHeroImage()`。
7. **今日统计口径修复**：新增后端 `todayLearnedWords`（按 firstLearnedAt 统计当天真实新学词数），首页与每日总结页改用它；总结页三项统计全部改用后端 `HomeSummaryDto`，前端 session stats 只作兜底。
8. **代码质量**：修复 5 项审查问题（重复 return、DAILY_MINIMUM 常量化、completeLevel 事务、401 刷新任务、DTO 状态联合类型）；新增日期工具 `startOfDayInUtc`。
9. **统一复习口径（12-02 完成）**：复习队列 = 到期词 ∪ 今日未完成复习任务，首页锁、断点恢复、10 词弹窗前、后端首页统计全部统一。

### 关键决策

- 用户实测驱动：多个 bug 由真机截图发现（复习被跳过、10 词不弹、统计数字 17 vs 实学 78）。
- 统计以服务端为准：前端 session 计数跨断点必然漂，权威数据来自 `DailyLearning` / `UserWord.firstLearnedAt`。
- 所有状态机规则都抽纯函数并配自测（`learning-prompt.test.ts`、`audio.test.ts`），不依赖 uni 环境。

### 验证

typecheck、后端单测 21/21、前端自测 10/10、E2E 52/52、小程序 build 全过。

---

## 2026-11-30

### 一句话总结

给用户小程序的 1079 个单词配上了发音音频：本地用 edge-tts 生成、后端接口提供播放、真机发布走腾讯云 COS；过程中修掉了 4 个叠加的播放 bug，统一了全局拼写，完成了三轮代码审查，并把所有开发文档同步到最新状态。

### 背景与目标

用户反馈"单词都没有音频"，要求用免费方案生成清晰发音，并能在真机上播放。项目原本数据库有 `pronunciationUrl` 字段、前端有播放按钮，但字段全空、点击提示"发音素材待接入"。

### 完成的工作

#### 1. 音频生成（edge-tts 方案）

- **选型**：edge-tts 7.3.1（微软 Edge 朗读通道，免费、无需 API Key、神经音色），音色 `en-US-AriaNeural`，语速 `-10%`。商业化的备选方案是 Azure TTS F0 免费档。
- **脚本**：`scripts/gen-audio.py`，并发 5、失败重试 3 次、断点续传（跳过 >2KB 的已有文件）、文件名安全化（`the Terracotta Army` → `the-terracotta-army.mp3`）。
- **验收**：`scripts/verify-audio.py` 检查文件完整性、MP3 头、时长。
- **结果**：1079/1079 生成成功，耗时约 8 分钟，共 13MB，时长 3.12~4.99 秒。产物在 `data/audio/`，已 gitignore（可脚本重建，不入库）。

#### 2. 后端播放接口 + 数据回填

- 新增 `GET /api/audio/:filename`（`AudioController`）：`@Public()` 公开、支持 Range（206）、文件名正则 `[a-z0-9-]+\.mp3` 防路径穿越。
- 新增 `prisma/backfill-audio-urls.ts`：把 `/audio/xxx.mp3` 回填到 `final-wordlist.json`（用正则替换保持原缩进，避免整文件 diff）和数据库 `Word.pronunciationUrl`。
- 结果：数据库 1079/1079 有发音 URL。

#### 3. 排查并修复 4 个叠加的播放 bug

用户多次反馈"重新编译后还是提示发音素材待接入 / 真机报错"，逐个定位：

| # | 现象 | 根因 | 修复 |
|---|---|---|---|
| 1 | 提示"发音素材待接入" | 词库缓存 key `ev_catalog_words_v2` 存的是旧词表（发音 URL 为空），24h TTL 内不刷新 | 升级 key 到 v3；`.env` 补 `VITE_AUDIO_BASE_URL` 让 Vite 正确内联 |
| 2 | 重编译后仍提示 | 断点快照 `ev_learning_session_v1` 存了 StudyItem 全量数据，恢复时直接用旧值，不查新词库 | `restoreSession()` 增加 `refreshStudyItemsMedia()`，按 wordSenseId 从最新词库补齐发音/图片/音标 |
| 3 | 音频请求 404 + `EncodingError` | `resolveAudioUrl()` 错误地去掉了 `/api`，拼出 `/audio/xxx.mp3`；后端实际路由是 `/api/audio/xxx.mp3` | 保留完整的 `VITE_API_BASE_URL`（含 `/api`） |
| 4 | 真机 `ERR_CONNECTION_REFUSED` | `.env` 写死 `localhost:3000`，真机上 localhost 指向手机自身 | 调试期改为电脑局域网 IP `192.168.48.108`（已 gitignore）；上线仍需公网 HTTPS |

> 排障要点：用户报告前端现象时，先验证后端 API 实际返回（用 JWT 查 `/api/catalog/words` 确认 1079 个 URL 都在），再查前端缓存，最后确认用户连的端口/进程是不是新代码。不能只信自己测试用的临时端口。另：后台服务进程会在对话中断时被回收，"404/连不上"先 `lsof -iTCP:3000` 确认服务还活着。

#### 4. 腾讯云 COS 真机发布

- 前端早已预留 `VITE_AUDIO_BASE_URL` 开关，切 COS 只需改环境变量，数据库和后端都不用动。
- 新增 `scripts/upload-audio-to-cos.py`：凭证走环境变量、并发上传、断点续传、失败重试、dry-run、按 manifest 只传词表对应的 1079 个文件。
- 桶：`englis-vocabulary-1405861423`，地域 `ap-guangzhou`，前缀 `audio/`，权限公有读私有写。
- 结果：1079/1079 上传成功（33 秒），抽样验证公开访问 200 audio/mpeg。
- 小程序后台配置 downloadFile 合法域名；`.env` 配 COS 域名并重新编译。
- **安全提醒**：临时使用主账号密钥完成上传，已提醒用户用完删除；后期 CI 上传建议转子账号 + 最小权限策略。

#### 5. 三轮代码审查（上午）

用 Explore 子代理并行只读审查前后端，逐条核实后修复：

- **第一轮（11-27 延续）**：修复 9 个逻辑 bug（时区日边界重算 masteredCount 覆盖、markForgotten 不清 lastCorrectAt、review 任务每天重生、非法 timezone 覆盖；restoreSession 跨日不清状态、401 无法自愈、快照跨号串进度、缓存 key 未升级、remediationMode 未入快照）。单测 20/20、E2E 49/49。
- **第二轮（`233f3aa`）**：修复 7 个 bug（GET 含破坏性删除且边界来自客户端 date、new 任务跨天堆积重复推送、导入脚本 P2002 崩溃；401 自愈死循环、review 空队列死状态、计数回退漏弹窗标记、continueLearning 无 try/catch）。E2E 51/51。
- **第三轮（`bddf3e4`）**：修复 8 个 bug（非今天查日期仍 upsert 写库、历史任务迁移 P2002、下一关被降级、异常误报 503；401 识别用字符串匹配、计数回退漏标记、重学污染 WritingRecord、userId 未同步）。E2E 52/52。
- 关键教训：GET 接口不得有副作用；401 识别必须用 `instanceof ApiError && status===401`，不能用 message 字符串；数据库变更命令不要用后台/并发。

#### 6. 全局拼写修正 + 文档同步

- 用户主动做 `englis` → `english` 全局拼写统一（43 个文件，60 增 60 删）：workspace 包名、数据库名、import 路径、文档配置。注意 pnpm filter 旧名会失效。
- 更新 7 个文档（README、两端 DEVELOPMENT、API-Specification、Database-Design、PRD、UI-Specification），修正过时信息：测试数 49/18 → 52/20、课程 16 Level/1448 词 → 11 Level/1079 词、缓存 key v2 → v3、发音 URL 描述；新增 COS 上传/真机发布、断点快照刷新、音频 API 文档。

### 验证结果

- 单测 20/20、E2E 52/52、typecheck、前后端 build 全部通过
- 音频接口实测：200 正常播放、206 Range、404 防路径穿越；COS 抽样 5 个文件公开可访问
- 编译产物确认：API 地址与 COS 域名均正确内联

### 今日提交（9 个，均已推送到 origin/main）

```
dcbba6e  docs: 同步开发文档至最新音频与课程状态
a1ffb40  feat: 新增 COS 批量上传脚本并更新发布文档
8f953cc  chore: 统一包名与数据库名拼写 englis -> english
d6e4ac1  fix: 修正音频 URL 拼接，保留 /api 前缀
2309a17  fix: 断点恢复时用最新词库补齐发音 URL
e20dfb0  fix: 修复小程序发音播放失败（缓存未失效 + 环境变量未内联）
1871897  feat: 用 edge-tts 批量生成 1079 词发音音频并接入播放链路
bddf3e4  fix: 第三轮代码审查发现的前后端 bug
233f3aa  fix: 第二轮代码审查发现的前后端 bug
```

### 遗留与后续

- **真机调试**：`.env` 当前 API 地址是局域网 IP `192.168.48.108`（仅同网段有效，已 gitignore）；切回模拟器需改回 `localhost` 重编译。
- **正式上线**：后端 API 需部署公网 HTTPS + 配置小程序 request 合法域名；音频已走 COS 不受影响。
- **安全**：腾讯云主账号密钥建议删除；后期 CI 自动上传转子账号 + 最小权限策略。
- **未接入**：学习提醒、云端部署。

---

## 2026-11-27

### 一句话总结

完成最终词表（1079 词）导入与乱序，修复后端 5 类 + 9 类、前端 8 类严重问题，登录统一到 onLaunch，编写前后端开发文档，并完成两轮代码审查。

### 主要工作

#### 1. 最终词表导入 + 批次内乱序（`81cbf2d`、`0e8e288`）

- 两份资料整合表做 6 项清洗（词性英文化、音标统一、definition→meaning、例句中文迁移、英文释义补齐、中文释义去重），按基准词表过滤，拆分 a/an、补 be 动词，最终 1079 词。
- `WordSense` 加 `usageNotes`/`sourceText`（migration `20261127154000`），DTO 与 catalog 透传。
- 全量重建 Word/WordSense/LevelWord/StageWord，`sortOrder = Excel 行号 1..1079`；Elementary 1 Unit / 11 Level（每关 100 词）。用户记录按 `word+definition` 迁移。
- 导入前用 Prisma 导出全库 JSON 备份到 `data/integration/backups/`（3.2MB，gitignore）。
- **乱序设计**：数据库 sortOrder 存 Excel 顺序，前端 `buildItemsByIds` 对新词批次做 Fisher-Yates 洗牌（复习不洗），呈现乱序但存储有序，断点恢复按已存队列还原。
- 坑：`lion|狮子` 两条重复词义需去重；并发提交导致 package.json script 键重复（用 OrderedDict 去重）。

#### 2. 首页统计口径拆分（`39a4c0f`）

- 用户今天学 11 词但 Current Stage 显示 0/1079。澄清口径：Words Mastered 只算 `status=mastered`（严格：7 天间隔 × 3 次独立正确），Current Stage 改为算所有有 `UserWord` 记录的词（含 learning/新学），文案 `x / N learned`；今日学习数单独在 Today's Tasks 显示。
- 清理全量导入后残留的 147 条旧 new 任务，删 136 条 pending 保留 11 条 completed。

#### 3. 后端 5 类 + 9 类严重问题修复（`d1f60a4`、`c5408cf`）

- 关键发现：`progress-rules.ts` 里的 `selectNextNewWordBatch`、`countsTowardStreak` 此前写完从未被引用。
- 修复：getDailyTasks 按 10 词/批生成、去掉全局 fallback；新建 `progress-helpers.ts`（`incrementTodayMastered` 按用户时区、`autoUnlockStageIfReady`）；submitWriting 后递增 masteredCount 并跑解锁检查；streak 接入 `countsTowardStreak`。
- 第二轮新增：`findActiveStage()` 跳过空壳/锁定阶段；删除整个 `users/` 模块与 `POST /words`（防伪造）；`/catalog/*`、`/words` 改需登录；`completeLevel` 校验全关必学词义 mastered；首页进度加 `isRequired: true`。
- E2E 从 38 扩到 46 再到 49；单测 11→18。

#### 4. 前端 8 类严重问题修复（`2f8a22e`、`2bc0422`）

- `completeMatchingTask` 去掉错误兜底；Vocabulary 展开全部 senses（覆盖 1448 词义）；Progress/Profile 的 learnedCount 排除 mastered；Progress 页 onMounted→onShow；新增 `remediationMode` 补学入口；新增 `utils/catalog-cache.ts`（24h 缓存）；`continueLearning` 空路径落盘。
- 登录时机统一到 onLaunch（`ad96ea4`、`8c6642a`）：App.vue onLaunch 调 `ensureUser()`，user store 加 `pendingLogin` 共享并发登录。

#### 5. 代码审查（`ff4d083`）

两个 Explore 子代理并行只读审查，发现 10 个测试覆盖不到的 bug，修 9 个：后端 4 个（时区日边界重算覆盖 masteredCount、markForgotten 不清 lastCorrectAt、review 任务每天重生、非法 timezone 覆盖）+ 前端 5 个（restoreSession 跨日不清状态、401 无法自愈、快照跨号串进度、缓存 key 未升级、remediationMode 未入快照）。单测新增"遗忘后重新掌握"用例，20/20。

#### 6. 开发文档

- `apps/server/DEVELOPMENT.md`（448 行，提交 `7ab9ed9`）：用前端概念类比 NestJS，含请求流转路径、逐文件说明、17 张表分组、接口清单、鉴权流程、业务规则、日常操作、常见坑。
- `apps/miniapp/DEVELOPMENT.md`（474 行，提交 `e776cf2`）：uni-app 与纯 Vue 差异、目录逐文件、请求封装、导航生命周期、学习状态机、断点恢复、统计口径、缓存、常见坑。
- README 重写（`b9fadf4`）：消除重复段落与过时信息，补 1079 词/11 Level、清洗流程、两口径、乱序设计。

### 验证与状态

E2E 49/49、单测 20/20、typecheck/build 全过。各提交均已推送，工作区干净。

---

## 2026-11-26

### 一句话总结

完成核心学习闭环 MVP（Review → New Word → Writing → Daily Result + 3 个 Tab 页），实现 10 词弹窗与断点恢复，导入 1532 词 PDF 词表并重组课程结构，修复多轮业务问题。

### 主要工作

#### 1. 自定义 TabBar 按 UI 稿重做（`6988041`、`210e27a`）

- 差异根因：UI 稿是实心图标 + 白色圆角悬浮卡片，原生 tabBar 是通栏线框。
- 先尝试 `custom-tab-bar/index.vue` 失败——uni-app 对该目录**原样拷贝**，必须写原生四件套（js/json/wxml/wxss）。
- 图标脚本 `gen-tab-icons.mjs`：无依赖纯 Node 手写 PNG，新增 4x 超采样 + 降采样抗锯齿，配色改灰 `#9c9ea7` / 绿 `#30ba6e`。
- 注意：下午工作区改动又把 TabBar 改回微信原生（`custom: false`），以最终工作区为准。

#### 2. 核心学习闭环 MVP（`2ed0968`）

- 4 个流程页 + 3 个 Tab 页，5 张 UI 设计稿全部用到；用 sips 从设计稿裁 9 张位图素材。
- `stores/learning.ts` 学习会话：phase = idle/review/new/writing/result；无到期复习时用关卡词做首次独立拼写练习（写入真实 WritingRecord）。
- 前端数据组装（不动后端）：learning 接口只返回 wordSenseId，用 `/catalog/words` 反查；新词用 stages → levels/:id/words。
- 修复 `ProgressService.getDailyTasks` 混入旧示例词；修复 CSS `align-self` 无效导致 pill 全宽。
- E2E 模拟（临时 3001）5 词提交 → 计数 5/5、最低任务完成、dayStreak=1 → 标记遗忘后 due=1，全 PASS。

#### 3. 10 词弹窗（PRD 5.2，`e96d2eb`）

- 扩展 seed `lessonWords` 到 12 词（弹窗才触发得了）；新增 `countedNewWordIds`（按 wordSenseId 去重）、`pendingTenWordPrompt`、`showTenWordModal`；Writing 页加圆角弹层。
- **后端口径对齐**：`getDailyTasks` 原来 `.slice(0,5)` 只生成 5 个 new 任务，按 PRD 5.4 去掉截断。
- 踩坑：归档 `apps/server/.env` 后 seed 报 DATABASE_URL not found，修 `prisma:seed` 从根 `.env` 读。

#### 4. 今日已通过词不重复学（`1c28b3c`）

- 新词队列改由当日 `pending` 的 new 任务驱动，后端已排除历史学过与今日完成的词；`startReview()` 无到期复习时直接 `enterNewWords()`。
- 注意：`fromLevelItem`/`loadLevelItems` 成为死代码，提交信息写了"清理"但实际未清理。

#### 5. 断点恢复（PRD 7.2，`e2f21d0`）

- 后端 `PUT /api/progress/daily-tasks/session` 写 `lastLearningPosition` + `sessionStatus`。
- 前端 `utils/learning-session.ts` 定义快照结构，本地 storage 即时写 + 服务端异步同步；`pickNewerSession` 按 savedAt 取新，`isResumableSession` 按自然日校验。
- `utils/nav.ts` 加 `LEARNING_PAGE` + `redirectToPhase()`，三个流程页 onMounted 按恢复阶段跳正确页。
- **PRD 第 14 章 MVP 17 项至此全部实现**。

#### 6. UI 修复（`6f9e096`、`9bbb9cd`、`5ec0663`）

- 首页体现今日学习数据（DTO 加 todayNewWords/todayReviews 等），主按钮按 reviewDueCount 切换 Start Review / Start New Words。
- 澄清概念：Review 页是**到期复习队列**，不是"今天学过的词"。
- Daily Result 头部裁切：用 Chrome headless + canvas drawImage 精确裁剪（sips 的 cropOffset 不生效）。
- 进度条满格 bug（uni-app 编译坑）：模板内联可选链 + `??` 的复杂 style 绑定编译失效，挪到 script computed；补足课程词到 20。

#### 7. PDF 词表导入（`087b944`）

- 用户提供 90 页 PDF，用 pdf skill 的 md 格式提取。
- **关键难点：PDF 字体子集映射**——大量汉字被替换成康熙部首/CJK 部首补充/埃塞俄比亚音节等异体字，建立约 190 条映射，残留异体字 0。
- `import-pdf-words.py` 解析出 1532 唯一词，`import-pdf-words.ts` 每 100 词一个 Unit+Level 追加。
- 踩坑：后台重复执行导致 Unit 18~33 完全重复，手动删除并加幂等保护；占位词与 PDF 词重复 92 个需去重。

#### 8. 课程结构重组（`fa61e7d`、`5f526ab`）

- 用户疑问"为什么有 17 个 Unit"——Unit 是导入时的技术划分，未起分组作用。选方案 1：合并为 1 Unit + 16 Level。
- 新增 `restructure-to-one-unit.ts`，按 StageWord.sortOrder 重排；最终 1 Unit / 16 Level / 1448 必学词义。
- 踩坑：并发命令导致 Level 重复创建（32 个）与 92 个孤立 StageWord，手动清理。**教训：数据库变更命令不要用后台/并发，执行后用 Prisma 直接查最终状态**。

#### 9. E2E 与真 bug（`869f1e5`）

- 新增 `scripts/e2e-test.py`（38 项）。发现真 bug：`ConfigModule.forRoot` 的 envFilePath 相对 cwd 解析，从仓库根启动读不到 AUTH_TOKEN_SECRET → token 静默用默认密钥 → 所有校验 401。修 `findEnvFiles()` 向上遍历查找。
- 测试踩坑：201 被当失败、stage 顺序、history date、硬编码 16 Level 等（都是脚本问题）。

#### 10. 前端跑不起来排查（`02dafeb`、`be3c139`）

- 真正原因：`nest start --watch` 的 `deleteOutDir: true` 清空 dist（82 文件）被安全策略拦截，后端没起来。改 `deleteOutDir: false`。
- 坑：后端进程用 `&` 启动会随命令结束被回收，必须 `run_in_background: true`；macOS 无 `timeout`，用 `perl -e 'alarm ...'` 限时。

### 验证与状态

E2E 38/38、单测 11/11、typecheck/build 全过。本地 main 多次领先远端未推送（用户未要求）。

---

## 2026-11-25

### 一句话总结

从零创建项目 monorepo，搭起 uni-app + NestJS + Prisma + PostgreSQL 前后端骨架，完成 Docker/PGlite 两种数据库方案、微信登录、学习闭环页面与首页统计。

### 主要工作

#### 1. 项目初始化

- 创建 pnpm monorepo：uni-app + Vue 3 3.4.21 + TS + Vite 5.2.8 + Pinia 2.1.7；NestJS 11 + Prisma 6.19 + PostgreSQL 16；REST 统一 `{code,data,message}`。
- 目录：`apps/miniapp`、`apps/server`、`packages/shared`、`database`、`docs`；初始提交 `bb56939`。
- 装依赖、生成 Prisma Client 与初始 migration，typecheck/build 通过，`/api/health` 200，数据库未启动时 `/api/words` 明确 503。

#### 2. 数据库方案

- 无 Docker 时用 PGlite + pglite-socket 暴露 5432，`pnpm db:local:init` 直接跑 migration SQL + seed（绕过 Prisma schema engine 在 PGlite 上的 prepared statement 兼容问题）。
- 用户自行装 Docker Desktop 29.9.3；启动 `englis-vocabulary-postgres`（postgres:16-alpine）healthy，`db:deploy && db:seed` 成功。
- 配置统一：密钥集中到根 `.env`（唯一来源），`apps/server/.env` 归档为 `.env.migrated`。

#### 3. 微信登录与业务规则（`c203f5f`）

- `wx.login` → `/api/auth/wechat/login` → code2Session → HMAC Token；全局 AuthGuard，userId 从 Token 注入。
- 严格阶段解锁、7 天间隔服务端强校验（`mastery-rules.ts`）、时区（User.timezone + dateKeyInTimeZone）、11 项单测。
- 用假 code 调登录接口返回 `invalid code`（AppSecret 生效）；未带 token 访问受保护接口 401。

#### 4. 其他

- AppID 设 `wx9ed13f9f8cbcf771`（仅 mp-weixin.appid，顶层 DCloud 留空）；导入目录必须是 `dist/build/mp-weixin`。
- GitHub 仓库从 `yunahome/english--vocabulary` 改名 `yunahome/english-vocabulary`，本地目录同步改名。
- 用户终端 `pnpm: command not found`：corepack shim 未启用，生成 `~/.local/bin/pnpm` 并加 PATH，新终端生效。
- 用户常见困惑：EADDRINUSE=端口已占用；curl POST 漏 `-H`/`-d` 短横杠被当 URL；`pnpm dev` 须在项目目录执行；`UID` 是 zsh 保留变量，脚本里用 `TEST_UID`。

### 状态

E2E 38/38、单测 11/11、typecheck/build 全过。仓库推送到 GitHub，本地领先若干提交未推。
