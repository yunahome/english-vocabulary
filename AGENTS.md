# English Vocabulary — AI 项目规则

uni-app(Vue 3) + NestJS + PostgreSQL，背单词微信小程序。**前后端独立运行、同一 Git 仓库**。

---

## 必读文档（不要重复造轮子）

| 关注点 | 文件 |
|---|---|
| 项目总览 / 技术栈 / 目录 / 环境 | `README.md` |
| 后端架构 / 业务规则 / 接口 / 排查 | `apps/server/DEVELOPMENT.md` |
| 前端架构 / 状态机 / 页面导航 / 断点恢复 | `apps/miniapp/DEVELOPMENT.md` |
| 数据库 17 张表结构真相之源 | `apps/server/prisma/schema.prisma` |
| 产品需求 | `prd.md` |
| API 接口完整清单 | `docs/API-Specification.md` |

遇到问题先读对应文档，不要一上来全量扫代码。

---

## 技术栈约束（不要换版本）

| 层级 | 选型 | 版本 |
|---|---|---|
| 前端框架 | Vue | 3.4.21 |
| 小程序框架 | uni-app | 3.0 |
| 前端 TS | TypeScript | **4.9.5**（语法兼容，不能用后端 5.x 特性） |
| 后端框架 | NestJS | 11.2.11 |
| 后端 TS | TypeScript | 5.4.5 |
| 包管理 | pnpm | 12（corepack） |
| Node | Node.js | **22**（`.nvmrc` 锁定，不要用 v24） |
| ORM | Prisma | 6.19.3 |
| 数据库 | PostgreSQL | 16-alpine（Docker） |
| 共享类型 | `@english-vocabulary/shared` | `packages/shared/src/index.ts` |

---

## 启动流程（按顺序，不要跳步）

```bash
pnpm setup                           # 装依赖 + 生成 Prisma Client
cp .env.example .env                 # 准备环境变量（首次）
pnpm db:up                           # 启动 PostgreSQL 容器
pnpm db:migrate                      # 建表 + 迁移
pnpm db:seed                         # 建课程骨架
pnpm --filter @english-vocabulary/server prisma:import-final  # 导入 1079 词表
pnpm dev                             # 同时启动后端(:3000) + 小程序 watch
```

- 后端地址：`http://localhost:3000/api`
- 小程序输出：`apps/miniapp/dist/dev/mp-weixin`（微信开发者工具导入这个目录）
- **同一时间只能有一个后端**，不要重复开 `pnpm dev:server`

---

## 固定操作流程（严格遵守）

### 改数据库表
1. 改 `apps/server/prisma/schema.prisma`
2. `pnpm db:generate` — 重新生成 TS 客户端
3. `pnpm db:migrate` — 生成迁移 SQL 并应用
4. 提交时把 `prisma/migrations/` 下新目录一起提交

### 加后端接口
1. `src/*/dto/xxx.dto.ts` — 用 class-validator 声明参数校验
2. `src/*/*.service.ts` — 加业务方法
3. `src/*/*.controller.ts` — 加路由装饰器
4. 类型变更 → `packages/shared/src/index.ts`（前后端共用）
5. 补 `docs/API-Specification.md`
6. 跑单测 + E2E

### 加前端页面
1. `src/pages/` 下建目录 + `index.vue`
2. `src/pages.json` 注册路径（必须，否则跳转 404）
3. 如果用 `navigationStyle: custom`，记得自己处理 `padding-top`（胶囊位置）
4. 需要新接口 → `src/api/` 加封装 + 类型加到 shared

---

## 业务规则（改动优先找这些纯函数）

| 规则 | 文件 | 说明 |
|---|---|---|
| 掌握判定（3 次正确、7 天间隔） | `apps/server/src/learning/mastery-rules.ts` | 纯函数，改规则只改这里 |
| 每日任务按批生成、连续天数 | `apps/server/src/progress/progress-rules.ts` | 纯函数 |
| 自动完成关卡、自动解锁阶段 | `apps/server/src/progress/progress-helpers.ts` | 幂等 |

**不要在 service 里散落业务规则判断**，优先抽到这三个文件。

### 关键业务约束（不要绕过）

- 阶段解锁严格校验：当前阶段所有必学词 mastered 才自动解锁下一阶段
- 每日新词 **10 词/批**，只从当前阶段取，**绝不从其它阶段补词**
- 当前阶段新词学完 → 补掌握模式（只安排未掌握词复习）
- 立即重试（`immediate_retry`）**不计入**有效掌握次数
- 今日已通过的词不重复进入学习队列
- 学习乱序只在**批次内** Fisher-Yates 洗牌，不改数据库 sortOrder

---

## 前后端鉴权约定

- 业务接口**从不从参数接收 userId**，全部从 `Authorization: Bearer <token>` 注入
- Controller 用 `@CurrentUserId()` 取，不要让前端传 userId
- 前端任何需要鉴权的接口前都要先 `await userStore.ensureUser()`

---

## 测试命令

```bash
pnpm typecheck                                   # 前后端类型检查
pnpm --filter @english-vocabulary/server test   # 后端单测 20 项
pnpm test:e2e                                    # E2E 52 项（需后端在 3000 跑着）
```

改完业务逻辑至少跑 E2E。

---

## 已知坑（避坑）

| 坑 | 解法 |
|---|---|
| `AUTH_TOKEN_SECRET` 回退开发默认值 → 所有接口 401 | 确保从仓库根目录启动，让 `findEnvFiles()` 正确找到 `.env` |
| 内联复杂表达式编译后样式失效（进度条满格） | 在 script 里算好字符串，不要 `:style="{ width: x + '%' }"` |
| 断点恢复后停在错误页面 | 每个流程页 `onMounted` 必须调 `redirectToPhase(phase, 当前页路径)` |
| 音频 URL 拼错 → 404 + `EncodingError` | 数据库存 `/audio/xxx.mp3`，拼 URL 时**保留**后端全局前缀 `/api` |
| 词库缓存旧字段 → "发音素材待接入" | 词表字段变更后升级 `ev_catalog_words_v3` 里的版本号 |
| `EADDRINUSE port 3000` | 已有后端在跑，不要重复启动 |
| 真机接口调不通 | `VITE_API_BASE_URL` 改成电脑局域网 IP（不是 localhost） |

---

## 目录结构速览

```
english-vocabulary/
├── apps/
│   ├── miniapp/           # uni-app Vue3 微信小程序（前端）
│   │   ├── src/
│   │   │   ├── api/       # 7 个接口模块（request + auth + catalog + learning + progress + home + words）
│   │   │   ├── stores/    # Pinia：user（登录）、learning（学习会话状态机）
│   │   │   ├── utils/     # nav（导航）、learning-session（断点快照）、catalog-cache（词库缓存）、audio（发音 URL）
│   │   │   ├── pages/     # 4 Tab + 4 流程页
│   │   │   ├── pages.json # ★ 页面路由 + 原生 tabBar
│   │   │   └── manifest.json
│   │   └── dist/          # 编译产物（gitignore）
│   └── server/            # NestJS 后端
│       ├── prisma/
│       │   ├── schema.prisma              # ★ 17 张业务表定义
│       │   └── import-final-wordlist.ts   # 全量导入 1079 词表
│       └── src/
│           ├── main.ts                    # 全局配置：前缀 /api、CORS、校验、拦截器、过滤器
│           ├── app.module.ts              # findEnvFiles() 从进程目录向上找 .env
│           ├── auth/                      # 微信登录 + JWT
│           ├── learning/                  # 提交拼写 / 掌握状态 / 标记遗忘
│           │   └── mastery-rules.ts       # ★ 掌握判定纯函数
│           ├── progress/                  # 阶段/关卡进度、每日任务、断点
│           │   ├── progress-rules.ts      # ★ 每日任务规则
│           │   └── progress-helpers.ts    # ★ 自动解锁
│           ├── home/                      # 首页聚合
│           ├── catalog/                   # 课程树 + 词库
│           └── common/ health/
├── packages/shared/src/index.ts           # ★ 前后端共享类型（DTO）
├── data/                                  # 词表数据工程中间文件
├── scripts/                               # E2E 测试、音频生成、COS 上传
└── database/                              # docker-compose.yml
```
