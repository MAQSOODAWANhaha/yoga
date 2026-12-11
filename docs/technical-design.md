# 技术方案

本方案把[首版需求](requirements.md)落实为实现栈、数据、权限和服务边界。已确认采用管理员、老师、学生三类角色、本地 RustFS 容器服务和 OpenAI Responses API。正式评估照片长期保存。下文的应用技术栈、运行参数和部署方式为首版实施建议。页面布局与视觉规范见[产品设计](product-design.md#前端与视觉方案)，交付场景见[验收文档](acceptance.md)。

## 实现语言与框架

首版建议统一使用 **TypeScript**，以 **Node.js 24 LTS** 运行 **Next.js 16 App Router + React 19**。同一仓库维护 Web 和评估 Worker，使用 pnpm 锁定应用依赖。业务数据库选 **PostgreSQL 17**，用 **Drizzle** 管理查询和迁移，评估队列选 **pg-boss**。这一组合让页面、后端、表单校验和模型数据契约共用类型，数据库事务覆盖评估入队和版本发布。 [Node.js 发布周期](https://nodejs.org/en/about/previous-releases) · [Next.js App Router](https://nextjs.org/docs/app) · [PostgreSQL 版本策略](https://www.postgresql.org/support/versioning/)

| 用途 | 首版依赖 | 使用范围 |
| --- | --- | --- |
| Web 与运行时 | `next`、`react`、`react-dom`、`typescript` | App Router 页面和 Route Handlers。上传、鉴权和 API 在 Node.js 运行时处理 |
| 页面组件 | `tailwindcss`、`@tailwindcss/postcss`、`postcss`、`lucide-react`，以及由 `shadcn` CLI 引入的 Radix 版组件及依赖 | Tailwind CSS 4 管理布局和设计变量。把实际使用的 Button、Dialog、Tabs、Popover、Field 等组件源码留在项目中 |
| 表单与契约 | `react-hook-form`、`@hookform/resolvers`、`zod` | 初评、发放分享和计划编辑表单。服务端使用 Zod 校验输入及模型生成结果 |
| 数据库和迁移 | `drizzle-orm`、`pg`，开发依赖 `drizzle-kit`、`@types/pg` | 结构化记录、关联查询、事务和迁移 |
| 后台账户 | `better-auth`、`@better-auth/drizzle-adapter` | 管理员和老师的登录、会话及账户开通。学生的分享会话由业务侧独立管理 |
| 评估任务 | `pg-boss` | PostgreSQL 上的持久化排队和重试。由独立 Worker 消费任务 |
| 模型、存储与图片处理 | `openai`、`@aws-sdk/client-s3`、`sharp` | Responses API 调用、RustFS 私有桶读写、方向修正、照片校验和预览图生成 |
| 行动思维导图 | React 组件 | 直接从当前计划版本与复测节点在报告内渲染全量细节融合版 `1 + 2×2` 思维导图卡片 |
| 检查与测试 | `eslint`、`eslint-config-next`、Node.js 内置 `node:test`、`@playwright/test` | 编码检查、照片与模型探针单测、桌面及手机端业务验收 |

组件和依赖按功能切片引入，安装时以 pnpm 锁文件固定实际版本。初评身体数据用带单位的数值卡展示。 [shadcn/ui](https://ui.shadcn.com/docs/installation/next) · [Tailwind CSS](https://tailwindcss.com/docs/installation/framework-guides/nextjs) · [Drizzle](https://orm.drizzle.team/docs/get-started-postgresql) · [Playwright](https://playwright.dev/docs/test-projects)

### 后端语言取舍

| 语言 | 适用场景与本项目的取舍 |
| --- | --- |
| TypeScript | 首版推荐。Next.js、Worker 和表单复用请求及模型输出的数据定义。评估主要在等待对象存储和外部模型接口，图片处理交给 `sharp` 并由 Worker 控制并发。 |
| Go | 如果团队主要维护 Go，或后端已经需要独立提供给多个客户端，Go 的独立 API 服务和 Worker 值得采用。前端通过 OpenAPI 或 JSON Schema 与 Go 共享接口契约。 |
| Rust | 如果后续引入本地姿态估计、大批量图像计算，或团队已有成熟的 Rust 服务基础，可考虑用 Rust 实现相应的处理服务。RustFS 通过 S3 接口接入，存储服务与应用语言各自选型。 |

## 整体架构

首版建议用一个 Web 应用服务承载管理后台、老师端、学生端和 API。关系型数据库管理业务记录，RustFS 保存私有照片对象。后端负责调用 OpenAI 并提供评估任务状态，按身份、档案归属、分享链接及方案发布状态返回数据。

| 组成 | 职责 |
| --- | --- |
| Web 页面 | 管理员全局查看、管理后台服务配置。老师录入、复核、在报告内规划周期节数与发布方案、设置分享。学生用访问码查看综合评估、训练建议与周期、饮食计划、睡眠与恢复以及完整内嵌行动思维导图。 |
| 服务端 | 校验身份、访问范围、表单和业务状态。管理服务配置、上传、评估任务、计划版本、复测发布和留言。 |
| 数据库 | 保存业务记录、评估输入快照、模型任务状态、计划版本和学生访问授权。用事务提交发布和生成结果。 |
| RustFS | 本地容器服务，以私有 S3 桶持久化评估照片与必要的预览，通过服务端鉴权后读取。 |
| OpenAI Responses API | 服务端按初评或复测场景组装照片和上下文，接收并校验结构化回复。 |

App Router 页面通过业务服务和 Route Handlers 读取档案、计划与阶段记录。上传、发布、链接验证、留言和任务状态通过 Route Handlers 提供接口。浏览器组件负责多选表单、报告目录与历史选择、图片预览与对比、任务进度和思维导图。鉴权统一在业务服务和数据查询入口执行。

Web 创建评估输入快照和任务记录时，通过 pg-boss 的 Drizzle 事务适配器一并入队。队列载荷只带任务编号。Worker 从数据库读取快照，从 RustFS 读取照片，调用模型并写回结构化草案。页面查询任务状态，任务失败时可针对原快照重新发起。部署时先运行数据库和队列迁移，再启动 Web 和 Worker。 [pg-boss 事务适配器](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md)

### LLM 任务队列

初评处理一组三视图，复测处理本次与上次已完成评估的两组三视图。初评、复测和老师主动重新生成使用持久队列。保存表单、持久化周期节数、发布方案和留言按普通页面请求处理，服务连通性探针使用有超时的后台请求。v9 输出更完整，生成请求 `max_output_tokens` 为 16000，`OPENAI_TIMEOUT_MS` 允许 1000–300000 毫秒，默认 180000（队列任务 600 秒过期）。

1. Web 先校验照片、授权和必填项，在一个数据库事务内保存输入快照并入队，立即返回任务编号。重复提交同一操作时返回已有任务。
2. 独立 Worker 领取任务，读取私有照片、调用模型并校验回复，成功后写入一份可编辑草案。建议先从单 Worker 并发 1 开始，根据队列等待时间、图像内存和模型限额调整。
3. 页面轮询任务状态。老师刷新或重新打开档案时，从数据库接续显示排队、分析、成功或失败状态。老师确认并发布后，学生看到新版。

队列使用同一个 PostgreSQL 实例和独立队列结构。数据库中的评估记录仍是任务和结果的查询入口，管理端可根据任务号追查输入快照、模型、耗时和失败原因。

## 首版部署拓扑

建议使用单台 Linux 主机和 Docker Compose。Web 与 Worker 来自同一仓库，分别启动，便于独立重启。Next.js Web 镜像采用 standalone 构建，Worker 与初始化任务在精简生产依赖中通过 `tsx` 直接执行 TypeScript 入口。 [Next.js 自托管指南](https://nextjs.org/docs/app/guides/self-hosting)

| 服务 | 职责 |
| --- | --- |
| HTTPS 入口 | 向老师、管理员和持有分享链接的学生提供访问入口。学生在馆外使用链接时，入口域名需要能从馆外访问 |
| Web | 运行页面与 API，处理认证、业务读写和鉴权后的照片访问 |
| Worker | 消费 PostgreSQL 队列并发起 OpenAI 请求。通过内网读取 RustFS 私有照片 |
| PostgreSQL | 保存账户、档案、版本、会话和队列数据，使用独立持久卷 |
| RustFS | 运行本地 S3 兼容对象存储，使用独立持久卷和私有桶 |

客户端流量从 HTTPS 入口到达 Web。数据库、RustFS 对象接口和管理端口位于内网。PostgreSQL 和 RustFS 使用独立持久卷，容器替换时继续挂载原卷。进程启动参数、数据库连接和服务配置加密密钥由部署环境注入。

GitHub Actions 检查 PR 和 `master` 的应用、端到端验收及容器部署，并将通过空库启动检查的 `master` 镜像按提交 SHA 发布到 GHCR。同一镜像用于初始化、Web 和 Worker。正式部署 Compose 拉取指定镜像，由一次性初始化任务在依赖就绪后迁移数据库、初始化队列、创建私有照片桶及首位管理员。宿主将 Web 的回环映射端口交给 HTTPS 入口，PostgreSQL 和 RustFS 使用各自的内部端口。部署变量、端口及数据卷见 [镜像构建与单机部署](../README.md#镜像构建与单机部署)。涉及 REQ-01、REQ-03、REQ-04 和 AC-16、AC-17。

## 数据与版本

| 记录 | PostgreSQL 表 | 数据与关联 |
| --- | --- | --- |
| 员工认证 | `staff_user`、`staff_account`、`staff_session`、`staff_verification` | 分别保存账号身份、认证凭据、登录会话及认证框架的验证记录。`ban_expires_at` 保存封禁到期时间，`password_hash` 保存密码哈希，`impersonator_id` 保存代登录的发起者。Better Auth 通过 Drizzle 映射读取。 |
| 学生档案 | `student` | 保存姓名、可选电话和归档时间。`owner_id` 记录当前负责老师，移交档案时更新。身体资料、目标及照片分析授权随对应评估保存。 |
| 评估记录 | `assessment` | 每名学生一份初评，每阶段至多一份复测。`input_data` 保存录入资料，`analysis_result` 保存模型结果。复测用 `source_plan_id` 记录该阶段生效版本，发起分析时更新为本阶段最新发布的修订，`latest_task_id` 指向当前评估任务。 |
| 评估照片 | `assessment_photo`、`storage_location` | 照片通过 `assessment_id` 归属评估，保存视角、侧别、上传时间、像素尺寸（`width_px`、`height_px`）和对象键。`storage_location_id` 引用历史存储位置，`encrypted_config` 保存该位置的加密配置。换桶后仍可按原位置读取。 |
| 评估任务 | `assessment_task` | 每次任务保存所属评估、请求编号、输入与照片快照（`input_snapshot`）、运行状态、错误消息（`error_message`）和模型标识（`model_id`）。`assessment_id` 与 `request_id` 共同保证同一次请求的幂等性。pg-boss 在独立的 `pgboss` schema 保存队列投递和重试状态。 |
| 训练计划与阶段 | `training_plan` | 每行是一版计划，关联所属学生及来源评估。阶段由评估和计划的 `stage` 表达。内容保存训练方向、周期和预计复测日期等资料，`revision` 用于草案并发编辑校验。 |
| 训练进度 | `training_progress` | 以 `plan_id` 为主键，保存该版本的计划总节数（`total_sessions`）、累计完成节数（`completed_sessions`）与更新时间。数据库校验总节数 1–120、完成节数 0–总节数。 |
| 学生共享 | `student_share`、`student_share_session`、`student_share_attempt` | 分别保存每份档案的分享授权、各浏览器会话及访问码尝试计数。`access_code_hash` 保存访问码哈希，尝试计数 `attempt_count` 按 `share_id` 保存。授权版本与到期时间用于判定会话有效性。 |
| 留言 | `record_comment` | 关联学生档案，按 `target_type` 与 `target_id` 标记对应的评估或计划版本，`author_role` 记录作者角色。服务端校验留言目标的归属和可见性。 |
| 后台服务配置 | `service_setting` | 管理员按配置项保存覆盖值与更新时间。手动凭据加密存储，未覆盖的配置取环境变量。 |

`assessment.source_plan_id`、`assessment.latest_task_id` 和 `record_comment.target_id` 是应用层引用，目前未声明数据库外键。结构变更以 `src/server/schema.ts` 为准，同步提交 `drizzle` 中的迁移 SQL、日志和相应结构快照。数据库命名遵循 [项目工作约定](../AGENTS.md#实现要点)。

`drizzle/0000_initial.sql` 是空库部署的建表基线，直接创建当前物理列。先准备全新的 PostgreSQL 数据库，再运行 `pnpm db:setup` 初始化表和队列。数据库、业务类型、API、持久化 JSON、队列载荷以及模型业务内容共用 `snake_case` 字段。Better Auth 和外部 SDK 使用其约定的字段。对应 REQ-01 至 REQ-06。

模型生成的阶段训练方向、建议课次区间、饮食、作息与预计复测日期以版本化草案保存在 `training_plan` 中。建档老师可在报告内「编辑草案」抽屉调用 `PATCH /api/plans/{id}`（携带 `revision` 与可编辑内容，课程周期及复测节点由服务端保存）保存修改，也可对已发布方案调用 `POST /api/plans/{id}/revise` 生成新的修订草案继续编辑。报告内选定 12–120 节并点击「生成规划方案」时调用 `POST /api/plans/{id}/cycle`（携带 `revision`、`total_sessions` 及可选 `weekly_lessons`），后端调用 OpenAI Structured Outputs（`yoga_cycle_plan_v1`）结合评估结论、训练方向与指定总节数生成 4 个阶段定制内容与精确分阶段课次（4 阶段课次之和等于 `total_sessions`）及复测节点，随后在事务内递增 `revision` 更新草案并原子写入 `training_progress`。训练目标、总体思路或训练方向变更时，服务端同时清除上一份详细规划与草稿总节数。草案状态下点击「确认发布方案」调用 `POST /api/plans/{id}/publish` 并提交 `revision`，服务端核对草稿版本以及四阶段课次之和与已保存总数一致，然后原子提交发布与该版本进度，从而将目录状态自动转为「训练进行中」，并同步对有效分享链接开放该版方案关联的完整评估报告。`PlanContent.schedule` 字段在 Zod 契约中仅作可选保留，以便向后兼容读取历史记录；逐节排课生成入口已停用。对应 REQ-02、REQ-03、REQ-04、REQ-05。

评估和计划按已保存版本读取。性别、分析详情和计划周期是当前记录的可选 JSON 字段。报告按实际记录提示饮食或睡眠缺项，初评 BMI 在成年且有有效身高与体重时由服务端计算。对应 REQ-01、REQ-02、REQ-06。

`PlanContent.cycle_recommendation` 保存评估给出的建议课次区间（12–120 节）与每周参考节数；老师选定总节数并生成详细周期后，`PlanContent.cycle` 保存建议区间、每周参考节数和四个阶段（包含每阶段 AI 分配的 `lessons` 课次数、标题、做法、目标、里程碑及每周/每日行动）。服务端与浏览器共用 `trainingCycleTimeline`：当四阶段均提供正整数 `lessons` 且总和等于目标总节数时直接使用 AI 分配的课次计算甘特图起点与宽度，历史旧记录无逐阶段 `lessons` 时按比例回退兼容。

## 权限、共享和服务配置

对应 REQ-03。

管理员和老师使用 Better Auth 密码认证。通过部署过程初始化首位管理员，由管理员通过 `/api/teachers` 管理老师账号（支持新增、编辑姓名/邮箱/登录别名、重置密码、停用/启用以及无关联学生档案时的物理删除），并在接口校验管理员权限。被停用的老师在 `readStaff` 校验及登录时均被拒绝，停用时立即清除其现有 `staff_session`。学生继续使用独立的分享链接和访问码会话。业务权限在服务端根据角色、档案归属和发布记录判断。老师的写入事务先锁定仍在职的老师记录，再锁定当前归属的学生档案。管理员移交使用相同锁顺序；停用和撤销会话使用同一事务。 [Better Auth Next.js 集成](https://better-auth.com/docs/integrations/next) · [Better Auth Drizzle 适配器](https://better-auth.com/docs/adapters/drizzle) · [账户管理](https://better-auth.com/docs/plugins/admin)

工作台登录可通过 `GET /api/login-studio` 读取 `YOGA_STUDIO_NAME` 配置的显示名，默认「禅逸瑜伽」。`POST /api/auth/sign-in/staff` 接收 `identifier`、`password` 和 `remember_me`，将帐号解析为认证邮箱后交给 Better Auth 原有的邮箱密码处理器。来源校验、限流及会话 Cookie 规则由 Better Auth 执行。邮箱认证入口继续用于邮箱登录和自动化。

`POST /api/teachers` 可接受唯一的 `login_alias`，数据库以可空的 `staff_user.login_alias` 保存。手机号统一规范，员工编号按小写保存。`GET /api/teachers` 额外返回每个老师的 `banned` 状态、`student_count` 及 `created_at`；`PATCH /api/teachers/{id}` 支持编辑姓名、邮箱、登录别名、重置密码与停用/启用。账号资料、Better Auth 密码重置和会话撤销使用同一事务。`POST /api/teachers/{id}/transfer` 接受 `target_teacher_id`（目标老师须未停用且不同于原老师），在事务内将原老师名下全部学生档案移交至目标老师并返回 `{ transferred_count }`；`DELETE /api/teachers/{id}` 仅在 `student_count === 0` 时允许物理删除，否则返回 `409` 提示改用停用账号或先移交档案。`GET /api/admin/overview` 聚合全馆学生统计、老师带教分布、最近评估动态及 OpenAI / RustFS 服务配置状态供管理员总览页使用。

| 角色 | 服务端授权规则 |
| --- | --- |
| 管理员 | 可以查看全局学生档案及业务记录并打开只读报告预览。只有管理员可读取和修改后台服务配置。业务记录由录入档案的老师编辑和发布。 |
| 老师 | 可以建档，并查看和操作自己录入的学生、评估、照片、计划、复测、分享授权和留言。每次访问按档案的录入老师校验。 |
| 学生 | 通过老师发放的专属链接和访问码验证，只可查看自己档案中已发布给自己的内容并就该内容留言。 |

#### 档案目录与进度

`GET /api/students` 返回按角色筛选的 `StudentDirectoryEntry`（含 `comment_count` 统计各学生的反馈留言总条数）。后端批量获取有权查看的初评身体资料、最新完成的评估、前 3 个观察标题、有效计划、进度和留言数。完整电话保留在档案存储，列表只发 `phone_display` 和 `phone_last4` 给有权限的工作人员。报告接口与建档响应使用各自的字段投影。

`POST /api/students` 接受可选的 `phone`。`PATCH /api/students/{id}` 支持建档老师修改学生姓名与联系电话（至少提供一项）。`PATCH /api/students/{id}/progress` 接受生效方案的 `plan_id` 与 `completed_sessions`，总节数读取该版本已保存的值。`PATCH /api/students/{id}/archive` 接受 `archived`。教师写入按档案归属校验，进度与归档在学生行锁下提交，相同值的重复提交保持状态一致。服务端优先选择最新阶段内有依据的草案或已发布计划；同阶段以已发布版本优先。提交时计划版本已变化则返回 409。归档后可以读取既有报告及管理分享，继续评估和方案写入需先恢复训练。归档状态优先显示，其余状态由完成评估、当前计划、未完成复测、上海日期与累计节数推导。

专属链接使用随机且不可枚举的标识，访问码保存为哈希，验证入口限制尝试频率。老师可设置共享长期有效或指定到期时间，服务端保存统一的到期时刻；已开通分享后可通过 `PATCH /api/students/{id}/share` 单独调整有效期（截断超出新到期时刻的已存会话 `expires_at`）而不重置访问码或中断未过期会话。每个会员档案使用独立的分享 Cookie 与服务端会话，浏览器可同时记住多个会员链接。每次请求报告、照片或留言时，检查当前授权的有效期、撤销状态、会话、学生归属及对应评估是否关联已发布方案。授权到期、撤销链接或重设访问码后，旧会话随之失效。受保护的照片响应由应用按当前权限交付并禁用缓存。

- **发布方案与报告开放。** `POST /api/plans/{id}/publish` 以当前 `revision` 确认已保存的规划。兼容请求附带的 `total_sessions` 仅用于核对。服务端在同一事务中发布方案，并在同阶段修订时按新总节数接续当时生效方案的最新完成数；只要评估记录已完成分析且至少存在一版已发布方案，该次评估的完整报告与最新三视角照片即随分享链接对会员可见，不再单独配置分字段发布范围（已移除 `PATCH /api/assessments/{id}/publication`、`assessment.publication` 列与 `/workspace/students/{id}/publication/{assessment_id}` 路由）。
- **学生报告投影。** 服务端使用当前分享会话返回该学生已发布计划以及关联已发布方案的完整评估记录（含身体指标、摘要、全部观察、亮点、体态指标、照片标注、分析详情与三视角最新照片；绝不向学生端返回 `review_notes` 或原始内部资料）。本次有实测时，从较早已开放的报告中查找最近可配对的身体数据，附带 `metrics_comparison`（上次体重、腰围、BMI 及记录类型和日期）。照片沿用紧邻的已完成评估作为对照。每张照片按具体评估是否已完成且关联已发布方案鉴权，仅放行各视角最新一张。留言仅来自学生有权读取的已发布计划或对应评估记录。
- **工作台报告预览。** `/workspace/students/{id}/preview` 请求 `GET /api/students/{id}/report-preview`。接口使用工作台会话和档案读取权限，可读管理员全馆档案或老师自有档案的现存评估、草案、照片以及关联留言（`comments`）。预览复用学生报告的数据契约和组件，管理员保持严格只读，建档老师可进行节数选定与 AI 周期规划、方案发布、分享管理以及回复学生反馈。分享授权与学生会话独立管理。

#### 报告数据结构 v2

学生与预览客户端分别从 `GET /api/share/{token}` 和 `GET /api/students/{id}/report-preview` 读取 `version: 2` 的 `ShareView`。服务端按权限为可见评估投影 `metrics`、`summary`、`findings`、`highlights`、`photos`、`photo_comparisons` 和 `analysis`；工作台预览在记录存在待老师复核提醒时额外返回 `review_notes`（学生分享接口绝不返回）。身体指标由录入值统一计算，评估时间与照片时间使用 ISO 格式。

服务端批量读取可见评估的照片元数据，为每个视角选出当前照片。先用完整评估历史定位上一次已完成的记录，再按读权限配对已获准读取的同视角照片。侧面配对要求双方注明同一侧。仅在上次记录获准读取时返回其引用，配对限该条记录。照片二进制继续通过应用的照片接口鉴权交付。

`ReportPlan` 只下发版本元数据、训练目标与方向、方案思路、预计复测、饮食、恢复、建议课次区间 `cycle_recommendation`、已生成的周期 `cycle`、已保存总节数 `total_sessions`（`number | null`，用于区分尚未生成详细周期的新草案与已生成详细规划的方案），以及统一计算的 `retest_nodes` 和 `action_map`（已移除废弃的 `schedule` 字段）。有周期时服务端与浏览器共用同一个时间线计算逻辑。

### 配置加载与可用性测试

配置接口只对管理员开放。OpenAI 配置包含接口地址、模型标识、API 密钥和请求超时。RustFS 配置包含连接地址、存储桶和访问凭据。配置接口与数据库使用小写字段，例如 `openai_model` 和 `rustfs_bucket`。部署通过 `OPENAI_MODEL` 和 `RUSTFS_BUCKET` 等环境变量提供初始值，后台保存的手动值优先。管理员清除某项手动覆盖后，该项重新从环境变量加载。页面显示生效值的来源和凭据配置状态。

建议应用使用 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL` 和 `OPENAI_TIMEOUT_MS` 作为模型配置的环境变量，使用 `RUSTFS_ENDPOINT`、`RUSTFS_BUCKET`、`RUSTFS_ACCESS_KEY_ID` 和 `RUSTFS_SECRET_ACCESS_KEY` 提供对象存储配置。OpenAI 的默认接口地址为 `https://api.openai.com/v1`。这些变量由 Web 和 Worker 读取，RustFS 容器独立使用自身的启动参数。

Web 和 Worker 从同一配置记录加载生效值。每次任务记录实际使用的配置修订和模型标识，便于复查评估结果。手动凭据只写入，加密后存储在服务端。加密密钥由部署环境注入。配置接口、连通性测试和日志只返回脱敏后的状态、耗时及失败原因。

管理员可以测试当前配置或尚未保存的候选配置。测试使用与业务流程相同的服务客户端，并分开给出连接结果和实际能力结果。

| 服务 | 连接与可用性测试 |
| --- | --- |
| OpenAI | 检查能否建立连接并完成鉴权。用指定模型对合成小图发起一次 Responses 请求，验证图片输入、结构化输出和响应解析，区分连接错误、鉴权失败、模型不可用和配额限制。 |
| RustFS | 检查连接及私有桶访问。向专用探针对象写入少量固定数据并读回核对，验证当前凭据在目标桶中的实际读写能力。 |

## RustFS 照片存储

- 使用本地 RustFS 容器的 S3 接口存放照片，持久化存储卷与容器分开配置，使替换容器后对象仍可读取。应用使用私有桶及受限服务凭据，根据档案归属、分享有效期及评估对应方案是否已发布授权照片读取。 [RustFS Docker 容器文档](https://docs.rustfs.com/en/installation/container/docker)
- 后端通过 `@aws-sdk/client-s3` 连接 RustFS 内网地址，为每次评估上传写入独立对象键。用 `sharp` 校验解码和像素范围，修正方向并移除非业务必需的元数据。照片与低体积预览使用独立对象引用，数据库保存对象键和业务引用。前端通过应用鉴权接口读取照片，评估任务从私有桶读取需要的图片字节。首版验证 JPEG、PNG 和 WebP，HEIC 取决于部署镜像里的解码能力，列入实现前的手机上传样例验证。 [AWS SDK JavaScript v3](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/welcome.html) · [sharp 输入格式](https://sharp.pixelplumbing.com/api-constructor/)
- 正式评估照片永久保留。新照片分别创建对象，历史照片沿用原有对象和存储位置引用。管理员更新存储位置时，该位置用于后续上传，历史读取仍按已保存的位置解析。上传后再次校验归属与评估状态，确认落库事务未提交时，使用原存储配置按对象键及返回的版本删除本次上传。补偿需要该对象的删除权限。补偿失败或提交结果不明确时保留对象，日志记录评估编号、存储位置、对象键和可用的对象版本，供后续核对。

## 多模态评估

### 输入快照

后端在发起任务前按场景校验必填信息、照片状态和授权，然后固定本次任务输入快照。复测核对本次三视图和授权，从同一学生的已完成评估中选择紧邻的上次记录，首轮使用初评，之后使用上一轮复测。老师可用原快照重试，或补充资料后发起新的分析。对应 REQ-01、REQ-04、REQ-06。

老师确认这组三视图时，编辑请求附带 `confirm_review_consent` 和 `review_consent_photo_ids`。后端在评估行锁下核对当前三张照片并记录确认时间。换照和清除授权在同一事务提交。复测发起接口和 Worker 校验快照中的授权，未发布旧评估缺少授权时须重新确认并完成分析后才能规划及发布。对应 REQ-04、AC-08。

| 场景 | 传给模型的信息 |
| --- | --- |
| 初评 | 身高、体重、年龄、训练目标、三视图及侧别。带上已录入的性别、腰围、饮食与睡眠、练习经验、不适、既往伤病、专业评估建议、训练限制、注意事项及评估备注。 |
| 阶段复测 | 本次三视图和上次已完成评估的对应三视图，带上复测开始时固定的上阶段计划、训练目标及相关保存背景。已有初评身体资料可作为背景，按档案来源标注；录入本次重新测量的体重或腰围时，以「本次复测实测」单独传入并可与上次比较。 |

以结构化标签标明照片所属记录、时间和视角。姓名、联系方式和访问码留在业务服务内。

### OpenAI Responses API 契约

Worker 用官方 `openai` SDK 的 `client.responses.create` 调用 `POST /v1/responses`，使用服务端凭据。模型版本由管理员选择，须支持图片输入和 Structured Outputs。每次请求完整携带该次快照所需的上下文。

| 请求字段 | 首版用法 |
| --- | --- |
| `model` | 管理员配置且已验证的模型标识。 |
| `instructions` | 本次分析的规则，包括证据要求、训练限制和结构化输出职责。 |
| `input` | 包含 `role: user` 的消息，消息的 `content` 中用 `input_text.text` 提供场景资料、目标、计划和照片标签。每张照片紧跟其标签放入一个 `type: input_image` 项。 |
| `input_image.image_url` | 服务端从 RustFS 私有桶读取图片字节，按真实 MIME 类型转换为 `data:<mime>;base64,<data>`。图片数据随请求正文传输，RustFS 对象和读取地址保持私有。 |
| `text.format` | 使用 `type: json_schema`、场景对应的 `name`、`strict: true` 及版本化 `schema`，约束初评和复测的输出结构。 |
| `store` | 建议设为 `false` 关闭该响应的应用状态留存。部署前再核对账号适用的数据保留和滥用监控政策。 |

仅将完成的响应送入草案生成。Worker 检查响应状态和内容，把 `output_text` 解析成 JSON 并执行 Zod 和业务校验。遇到 `refusal`、`incomplete`、缺少正文或校验失败时，将任务记录为需要老师处理的状态或相应错误。每次请求的图片格式、体积和张数按所选模型的接口能力校验。 [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) · [图像输入](https://developers.openai.com/api/docs/guides/images-vision) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [数据保留](https://developers.openai.com/api/docs/guides/your-data)

首版使用 Responses API 默认的完整响应模式。浏览器轮询评估任务状态，Worker 收到并校验完整 JSON 后才展示草案。实际送给模型的图片转换为 JPEG，并限制长边为 1536 px，RustFS 保留独立的照片记录。SSE 适合增量接收模型输出，图片仍在发起请求时提交。 [Responses 流式事件](https://developers.openai.com/api/reference/resources/responses/streaming-events)

### 输出与人工复核

模型返回 `analysis_result` 和 `plan` 等结构化内容。服务端逐项校验字段、枚举、记录引用及基本范围后生成草案。

| 输出 | 主要字段 |
| --- | --- |
| 评估结果 | 摘要、最多六项按训练优先级排序的具体观察、3–4 项积极身体亮点和待老师复核说明。观察包含短标题、所见事实、来源、依据、照片视角、可比性、非诊断性的日常影响，以及程度 `severity`（`mild` / `moderate` / `marked`，证据不足或待核对为 `null`）。提示词版本 `yoga-evaluation-v8` 的 `details` 在照片与体态指标齐全时生成整体体态等级 `grade`（A–D）、状态、优先方向、日常影响、有条件的定性改善展望，以及分别带 `text` 与 `evidence` 的链路、习惯/肌力诱因和未改善的潜在负荷风险。复测同时保留对比的记录引用。v8 之前保存的结果没有 `grade` 和 `severity`，按原记录读取，报告不显示对应标签。提示词版本 `yoga-evaluation-v9` 增加：观察的 `measure`/`reference`；`posture_metrics`（`label`、`value`、`unit`、`normal_min`、`normal_max`、`view`、`note`、`target`，照片二维估算，不重复 BMI/体重/腰围）；`photo_marks`（每视角 `caption`、`line` 与 0–4 个相对原图百分比的 `points`）；`details.risk_advice` 与 `details.priorities`。复测快照带上次的 `posture_metrics`（`previous_metrics`）以沿用指标名，报告按 `label` 生成 `posture_comparison`。体态指标与照片标注随评估发布，照片标注只随已发布视角下发。`yoga-evaluation-v10` 将评估照片输入分辨率提升为 `detail: "high"`，引入三视角从头到足全段与体成分/档案交叉核查框架，放宽至最多 6 项核心观察与 4 项亮点，并沿用 `yoga_evaluation_v9` 结构化输出格式。v9 之前的记录缺这些字段，报告回退到原有展示。 |
| 阶段计划草案 | 评估提示词 `yoga-evaluation-v13` 生成阶段目标、2–4 条描述性训练建议、饮食与睡眠建议、预计复测日期和 `cycle_recommendation`。建议通过 `title`、`target` 和 `guidance` 记录方向、改善目标与练习说明。建议课次区间为 12–120 节，存在明确停训禁忌时可留空。服务端只保存评估契约定义的计划字段。 |
| 详细周期规划 | 老师确定总节数后由单独的模型请求生成四阶段详情、每周和每日行动、阶段里程碑，以及三个递增的照片复测节点，最后一个位于末节。四个阶段的课次之和等于所选总节数。模型输出、草案展示、修订复用及发布沿用这一校验。报告和导图按实际课次展示复测节点。历史目录覆盖了已生成总节数时，从原四阶段总数折算到报告显示的总数。更早缺少逐阶段课次的记录以建议上限为折算基准。 |
| 待老师处理 | 低可比性、拍摄遮挡、训练限制冲突、新发或加重的不适等需要复核的事实或提示。 |

饮食卡保留餐次搭配、替换建议和训练日提示。数值建议经服务端核对成年、年龄、性别、身高、最新实测体重及档案明确录入的相关限制。校验每日参考热量下限、相对日常消耗的最大减脂缺口和蛋白、碳水、脂肪各一项且占比合计 100%。明确录入的饮食禁忌、限食、流质饮食医嘱、暂缓减重或进食障碍触发数值限制。受限制时也从饮食依据、餐次、补水和训练日说明中省略明确的数值热量、供能占比和体重目标。系统分别检查当前训练限制、注意事项、专业建议、饮食记录和既往病史。「医生要求」等引导语和后续限制内容按同一条医嘱处理。病史中的明确解除说明只取消紧邻记录中的对应限制。遇到多项限制但解除对象未写明时，保留限制。成人 BMI 超出参考上限且阶段减重目标在当前体重 5% 以内时保留该目标。草案保存接受「阶段减重 2 公斤」等明确的公斤数值表达，对无法识别或不符合条件的手动目标返回 422。

照片观察以照片中可见的体态现象为依据，比较条件有差异时标明无法可靠比较的视角。链路、诱因与风险项目基于可见照片、实测数据及档案背景给出非诊断性体态力学与习惯分析，有已录入专业评估建议时优先引用并遵循；缺证据时返回空项，避免临床诊断或疾病预测。改善说明使用有条件的定性表述，照片参考线用于取景参考。缺少饮食与睡眠记录时，建议可按一般习惯提供，依据写明记录缺项。可发布的计划与生活建议避免复述评估私密信息。康复理疗方案以老师录入的专业建议和限制为前提，新发或加重不适交给老师确认。对应 REQ-02、REQ-06。

### 失败、重试和发布一致性

- 任务状态记录待处理、处理中、成功或失败。同一提交意图使用一致的请求标识，重复到达时返回已有任务。老师明确选择重试时生成新请求标识，可继续使用同一输入快照。老师补充输入后再分析时记录新快照。
- Worker 统一控制模型重试，将 SDK 的 `maxRetries` 设为 0。对短期限流和明确可重试的临时故障使用有限退避。遇到鉴权、额度或模型配置问题时，提示管理员检查。遇到返回结构无效、模型拒绝或远端响应结果无法确认时，记录原因并由老师决定是否重新发起。Worker 异常后重新领取任务时，先检查已保存的尝试和结果。 [OpenAI SDK 重试说明](https://github.com/openai/openai-node#retries)
- 模型任务结果与生成草案在同一事务中落库，每个任务最多产生一份有效草案。任务日志记录状态、模型、耗时和失败类别，身体信息、照片内容和凭据留在受控存储。
- 老师保存或发布时带上当前草案修订标识。服务端检查并发改动，发生编辑冲突时提示老师重新核对。发布时原子保存已发布快照与当前版本指向。收到对同一草案修订的重复发布请求时，返回已发布的版本。新草案生成失败时，学生继续查看原先已经发布的内容。

## 行动思维导图融合渲染

当前计划版本与复测节点计算函数由服务端报告投影（`loadReportView`）在后端统一计算并在每条 `ReportPlan` 上直接下发 `retest_nodes` 与融合版四维 `action_map`（`goals_text` + 4 个分支及其完整 `entries`），同时服务于 `/api/students/{id}/report-preview` 与 `/api/share/{token}`。报告页横向「照片复测计划」与全宽「行动思维导图」直接消费后端同源结构渲染现代靛蓝 `1 + 2×2`（窄屏竖排）完整明细卡片，并从报告视图合同中移除废弃的 `schedule` 字段，不再提供额外弹层或 PNG 导出。对应 REQ-05。

## 交付顺序与验证

1. **建档和初评。** 打通管理员服务配置、环境变量回退、两项服务的连通性与可用性测试、老师档案范围、RustFS 私有上传及评估。用测试图片和固定模型回复验证必填校验、Responses API 传参、结构校验、重复提交和老师用原快照重试。
2. **计划及学生查看。** 核对建议编辑、方案修订、周期保存、确认发布、内嵌融合版行动思维导图、访问码和留言。覆盖草案隔离、工作台真实记录预览与管理员只读、越权访问、分享失效和重复发布请求。
3. **复测及下一阶段。** 从同一名学生的初评走完两次复测和下一阶段建议发布。验证每次分析对照本阶段当前生效的计划（发起复测后发布的同阶段修订同样生效），只发送本次与上次完成评估的三视图。核对同视角配对、不充分证据提示、方案关联开放范围和历史照片回看。

Node.js 内置测试覆盖照片格式、方向处理和模型探针契约。Playwright 使用合成模型服务，覆盖真实 RustFS、评估队列、权限、发布版本和分享生命周期。在 1,280 px 与 390 px 对照设计稿，并在 1,440 px、768 px 与 320 px 检查自适应布局。实体手机验收关注系统照片选择、导图排版与实际分享浏览器。 [验收文档](acceptance.md)

## 实施时核对

- 部署时填写主机、馆外访问域名与 HTTPS 入口、本地 RustFS 的网络和卷参数。开通服务后，由管理员确认生效配置并执行连接与可用性测试。
- 访问码生成规则、学生设备会话期限和参与支持的手机浏览器。
- 图像大小与张数预算，以及账号适用的模型数据保留设置。
