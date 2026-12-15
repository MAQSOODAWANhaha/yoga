# 技术方案

本方案把[首版需求](requirements.md)落实为实现栈、数据、权限和服务边界。已确认采用管理员、老师、学生三类角色、本地 RustFS 容器服务和 OpenAI Responses API。正式评估照片长期保存。下文说明现行技术栈、运行参数和部署方式。页面布局与视觉规范见[产品设计](product-design.md#前端与视觉方案)，交付场景见[验收文档](acceptance.md)。

## 实现语言与框架

应用使用 **TypeScript**，以 **Node.js 24 LTS** 运行 **Next.js 16 App Router + React 19**。同一仓库维护 Web 和评估 Worker，使用 pnpm 锁定应用依赖。业务数据库选 **PostgreSQL 17**，用 **Drizzle** 管理查询和迁移，评估队列选 **pg-boss**。这一组合让页面、后端、表单校验和模型数据契约共用类型，数据库事务覆盖评估入队和方案发布。 [Node.js 发布周期](https://nodejs.org/en/about/previous-releases) · [Next.js App Router](https://nextjs.org/docs/app) · [PostgreSQL 版本策略](https://www.postgresql.org/support/versioning/)

| 用途 | 首版依赖 | 使用范围 |
| --- | --- | --- |
| Web 与运行时 | `next`、`react`、`react-dom`、`typescript` | App Router 页面和 Route Handlers。上传、鉴权和 API 在 Node.js 运行时处理 |
| 页面组件 | `tailwindcss`、`@tailwindcss/postcss`、`postcss`、`lucide-react`、`radix-ui` | Tailwind CSS 4、CSS Modules 及共享主题变量管理布局，表单、弹窗和抽屉使用仓库内封装的组件 |
| 表单与契约 | `react-hook-form`、`@hookform/resolvers`、`zod` | 初评、发放分享和计划编辑表单。服务端使用 Zod 校验输入及模型生成结果 |
| 数据库和迁移 | `drizzle-orm`、`pg`，开发依赖 `drizzle-kit`、`@types/pg` | 结构化记录、关联查询、事务和迁移 |
| 后台账户 | `better-auth`、`@better-auth/drizzle-adapter` | 管理员和老师的登录、会话及账户开通。学生的分享会话由业务侧独立管理 |
| 评估任务 | `pg-boss` | PostgreSQL 上的持久化排队和重试。由独立 Worker 消费任务 |
| 模型、存储与图片处理 | `openai`、`@aws-sdk/client-s3`、`sharp` | Responses API 调用、RustFS 私有桶读写、方向修正、照片校验和模型输入图压缩 |
| 行动思维导图 | React 组件 | 直接根据当前方案与复测节点在报告内渲染 `1 + 2×2` 思维导图卡片 |
| 检查与测试 | `eslint`、`eslint-config-next`、Node.js 内置 `node:test`、`@playwright/test` | 编码检查、照片与模型探针单测、桌面及手机端业务验收 |

组件和依赖按功能切片引入，安装时以 pnpm 锁文件固定实际版本。初评身体数据用带单位的数值卡展示。 [Radix UI](https://www.radix-ui.com/primitives/docs/overview/introduction) · [Tailwind CSS](https://tailwindcss.com/docs/installation/framework-guides/nextjs) · [Drizzle](https://orm.drizzle.team/docs/get-started-postgresql) · [Playwright](https://playwright.dev/docs/test-projects)

### 后端语言取舍

| 语言 | 适用场景与本项目的取舍 |
| --- | --- |
| TypeScript | 首版推荐。Next.js、Worker 和表单复用请求及模型输出的数据定义。评估主要在等待对象存储和外部模型接口，图片处理交给 `sharp` 并由 Worker 控制并发。 |
| Go | 如果团队主要维护 Go，或后端已经需要独立提供给多个客户端，Go 的独立 API 服务和 Worker 值得采用。前端通过 OpenAPI 或 JSON Schema 与 Go 共享接口契约。 |
| Rust | 如果后续引入本地姿态估计、大批量图像计算，或团队已有成熟的 Rust 服务基础，可考虑用 Rust 实现相应的处理服务。RustFS 通过 S3 接口接入，存储服务与应用语言各自选型。 |

## 整体架构

使用一个 Web 应用服务承载管理后台、老师端、学生端和 API。关系型数据库管理业务记录，RustFS 保存私有照片对象。后端负责调用 OpenAI 并提供评估任务状态，按身份、档案归属、分享链接及方案发布状态返回数据。

| 组成 | 职责 |
| --- | --- |
| Web 页面 | 管理员全局查看、管理后台服务配置。老师录入、复核、在报告内规划周期节数与发布方案、设置分享。学生用访问码查看综合评估、训练建议与周期、饮食计划、睡眠与恢复以及完整内嵌行动思维导图。 |
| 服务端 | 校验身份、访问范围、表单和业务状态。管理服务配置、上传、评估任务、方案草案与发布、复测发布和留言。 |
| 数据库 | 保存业务记录、评估输入快照、模型任务状态、草案、生效方案和学生访问授权。用事务提交发布和生成结果。 |
| RustFS | 本地容器服务，以私有 S3 桶持久化评估照片，通过服务端鉴权后读取。 |
| OpenAI Responses API | 服务端按初评或复测场景组装照片和上下文，接收并校验结构化回复。老师选定总课次后，Worker 用独立的文字请求制定大纲和四阶段课程。 |

App Router 页面通过业务服务和 Route Handlers 读取档案、计划与阶段记录。上传、发布、链接验证、留言和任务状态通过 Route Handlers 提供接口。浏览器组件负责多选表单、报告目录与评估记录切换、图片预览与对比、任务进度和思维导图。鉴权统一在业务服务和数据查询入口执行。

Web 创建评估输入快照和任务记录时，通过 pg-boss 的 Drizzle 事务适配器一并入队。队列载荷只带任务编号。Worker 从数据库读取快照，从 RustFS 读取照片，调用模型并写回结构化草案。页面查询任务状态，任务失败时可按当前资料重新发起。部署时先运行数据库和队列迁移，再启动 Web 和 Worker。 [pg-boss 事务适配器](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md)

### LLM 任务队列

评估与详细规划分别使用 pg-boss 的 `yoga-evaluation`、`yoga-cycle-plan` 队列。Web 在事务中创建业务任务并入队，队列载荷仅包含任务编号。评估队列每个 Worker 一次处理一个任务，规划队列可并发处理不同会员的任务。前端收到任务编号后轮询进度，关闭页面不会取消任务。

1. 初评处理一组三视图，复测对照上次和本次两组三视图。Worker 读取快照和照片，用一次多模态请求生成评估及训练方向，输出上限为 16000 Token。
2. 详细规划不发照片。老师确定节数后，Worker 先请求一份统一大纲，再并行生成四个阶段。每次模型请求输出上限为 3000 Token。每个 Worker 用 `CYCLE_PLAN_CONCURRENCY` 限制同时处理的规划数，可选 1–4，未设置或留空时为 4，非法值告警并按 1 处理。这个部署参数由 Worker 启动时读取。大纲、阶段与重试共用 4 个请求名额，按申请顺序获取，取消时离开等待队列，失败后释放。评估使用独立的消费位置。因此单个 Worker 最多可同时发出 4 个规划请求和 1 个评估请求。增加 Worker 实例时需评估模型网关的总并发能力。
3. 评估、规划和功能探针均通过 Responses API 的 SSE 接口取得完整响应。生效的模型超时为请求头和后续事件的空闲上限，默认 180 秒。每次模型调用另有 540 秒总上限。规划任务的大纲与所有并行请求共用 540 秒预算，队列执行过期时间为 600 秒。网页请求只等待入队或状态查询。

队列使用同一个 PostgreSQL 实例和独立队列结构。数据库中的评估记录仍是任务和结果的查询入口，可通过受控记录与日志按任务号核对处理状态、模型、耗时和失败原因。

## 首版部署拓扑

建议使用单台 Linux 主机和 Docker Compose。Web 与 Worker 来自同一仓库，分别启动，便于独立重启。Next.js Web 镜像采用 standalone 构建，Worker 与初始化任务在精简生产依赖中通过 `tsx` 直接执行 TypeScript 入口。 [Next.js 自托管指南](https://nextjs.org/docs/app/guides/self-hosting)

| 服务 | 职责 |
| --- | --- |
| HTTPS 入口 | 向老师、管理员和持有分享链接的学生提供访问入口。学生在馆外使用链接时，入口域名需要能从馆外访问 |
| Web | 运行页面与 API，处理认证、业务读写和鉴权后的照片访问 |
| Worker | 消费 PostgreSQL 队列并发起 OpenAI 请求。通过内网读取 RustFS 私有照片 |
| PostgreSQL | 保存账户、档案、评估、方案、会话和队列数据，使用独立持久卷 |
| RustFS | 运行本地 S3 兼容对象存储，使用独立持久卷和私有桶 |

客户端流量从 HTTPS 入口到达 Web。数据库、RustFS 对象接口和管理端口位于内网。PostgreSQL 和 RustFS 使用独立持久卷，容器替换时继续挂载原卷。进程启动参数、数据库连接和服务配置加密密钥由部署环境注入。

GitHub Actions 检查 PR 和 `master` 的应用、端到端验收及容器部署，并将通过空库启动检查的 `master` 镜像按提交 SHA 发布到 GHCR。同一镜像用于初始化、Web 和 Worker。正式部署 Compose 拉取指定镜像，由一次性初始化任务在依赖就绪后迁移数据库、初始化队列、创建私有照片桶及首位管理员。宿主将 Web 的回环映射端口交给 HTTPS 入口，PostgreSQL 和 RustFS 使用各自的内部端口。部署变量、端口及数据卷见 [镜像构建与单机部署](../README.md#镜像构建与单机部署)。涉及 REQ-01、REQ-03、REQ-04 和 AC-16、AC-17。

## 数据与方案生命周期

| 记录 | PostgreSQL 表 | 数据与关联 |
| --- | --- | --- |
| 员工认证 | `staff_user`、`staff_account`、`staff_session`、`staff_verification` | 分别保存账号身份、认证凭据、登录会话及认证框架的验证记录。`ban_expires_at` 保存封禁到期时间，`password_hash` 保存密码哈希，`impersonator_id` 保存代登录的发起者。Better Auth 通过 Drizzle 映射读取。 |
| 学生档案 | `student` | 保存姓名、可选电话、`customer_stage`（`'lead' | 'member'`，默认 `'member'`）、`converted_at`（可空，首次成交转正时间）和归档时间。`owner_id` 记录当前负责老师，移交档案或线索时更新。身体资料、目标及照片分析授权随对应评估保存。 |
| 客户线索 | `customer_lead` | 通过 `student_id` 唯一外键关联 `student.id`，复用 `student.name`、`phone` 与 `owner_id` 避免双表信息分裂。保存 `wechat_id`、`source`（渠道枚举）、`source_detail`、`status`（`new`、`contacted`、`visited_assessed`、`negotiating`、`converted`、`lost`）、`intent_level`（`high`、`medium`、`low`）、`interest_goals`（JSONB 字符串数组）、`next_follow_up_at`、`last_follow_up_at`、`lost_reason`、`lost_note`、`converted_at`、`lost_at`、`created_at` 与 `updated_at`。按 `(status, next_follow_up_at)` 和 `source` 建查询索引。 |
| 线索跟进记录 | `lead_follow_up` | 通过 `lead_id` 外键级联关联 `customer_lead.id`，`author_id` 关联 `staff_user.id`。保存沟通方式 `channel`（`wechat`、`phone`、`in_store`、`assessment_review`、`reassigned`、`other`）、沟通纪要 `content`、状态与意向变更快照（`status_after`、`intent_after`、`next_follow_up_at`）及 `created_at`，按 `(lead_id, created_at)` 建时间轴查询索引。 |
| 评估记录 | `assessment` | 同一学生仅允许一份未发布初评（唯一索引条件为 `kind = 'initial' AND published_at IS NULL`），保留历次已发布初评。每轮训练至多一份复测。`input_data` 保存录入资料，`analysis_result` 保存评估结果，`latest_task_id` 指向当前任务。`published_at` 标记评估曾随方案开放，即使方案被替换，仍保留原有查看权限和编辑限制。复测的 `source_plan_id` 记录发起分析时对应的生效方案编号。 |
| 评估照片 | `assessment_photo`、`storage_location` | 照片通过 `assessment_id` 归属评估，保存视角、侧别、上传时间、像素尺寸（`width_px`、`height_px`）和对象键。`storage_location_id` 引用历史存储位置，`encrypted_config` 保存该位置的加密配置。换桶后仍可按原位置读取。 |
| 评估任务 | `assessment_task` | 每次任务保存所属评估、请求编号、输入与照片快照（`input_snapshot`）、运行状态、错误消息（`error_message`）和模型标识（`model_id`）。`assessment_id` 与 `request_id` 共同保证同一次请求的幂等性。pg-boss 在独立的 `pgboss` schema 保存队列投递和重试状态。 |
| 训练方案 | `training_plan` | 每行关联所属学生及来源评估。`plan_student_status_unique` 约束同一学生最多一份 `draft` 与一份 `published`。`stage` 表示初评或复测后安排的训练轮次，每轮详细规划另含四个渐进阶段。`content` 保存训练方向、生活建议、周期和预计复测日期等，`revision` 用于并发写入校验。 |
| 规划任务 | `cycle_task` | 每名学生只保留最近一次尝试，记录请求编号、原失败任务编号、源方案编号与修订号、评估任务编号、老师、课次、周频、任务状态、已通过的大纲和阶段、失败阶段、提示及目标草案编号。来源或结果方案删除时级联清理。 |
| 训练进度 | `training_progress` | 以 `plan_id` 为主键，保存对应方案的计划总节数（`total_sessions`）、累计完成节数（`completed_sessions`）与更新时间。数据库校验总节数 1–120、完成节数 0–总节数。 |
| 学生共享 | `student_share`、`student_share_session`、`student_share_attempt` | 分别保存每份档案的分享授权、各浏览器会话及访问码尝试计数。`access_code_hash` 保存访问码哈希，尝试计数 `attempt_count` 按 `share_id` 保存。授权版本与到期时间用于判定会话有效性。 |
| 留言 | `record_comment` | 关联学生档案，按 `target_type` 与 `target_id` 标记对应的评估或生效方案，`author_role` 记录作者角色。服务端校验留言目标的归属和可见性。 |
| 后台服务配置 | `service_setting` | 管理员按配置项保存覆盖值与更新时间。手动凭据加密存储，未覆盖的配置取环境变量。 |

`assessment.source_plan_id`、`assessment.latest_task_id` 和 `record_comment.target_id` 是应用层引用，目前未声明数据库外键。结构变更以 `src/server/schema.ts` 为准，同步提交 `drizzle` 中的迁移 SQL、日志和相应结构快照。数据库命名遵循 [项目工作约定](../AGENTS.md#实现要点)。

`drizzle/0000_initial.sql` 是建表基线。空库和已应用该基线的数据库均通过 `pnpm db:setup` 按顺序应用迁移并初始化队列。后续新增客户跟踪表与 `student.customer_stage`、`converted_at` 列的迁移（如 `0004_customer_leads.sql`）将存量 `student` 默认标记为 `'member'`，不改动已有会员评估、方案与进度。数据库、业务类型、API、持久化 JSON、队列载荷与模型业务内容共用 `snake_case` 字段。Better Auth 和外部 SDK 保留其约定字段。对应 REQ-01 至 REQ-07。

### 重新初评

`POST /api/students/{id}/assessments` 提交 `kind: "initial"` 与 `restart_from_id`。后端在档案行锁下核对负责老师、归档状态及生效方案对应的已发布初评，拒绝过期或跨档案的来源。重复请求复用未发布初评。新建时复制原录入资料并重置授权，按最新三视角另建照片记录，复用原 RustFS 对象与存储位置。新旧照片按各自评估鉴权，替换照片不影响原记录。进入录入页不触发模型调用。

新初评沿用首轮分析、规划与发布流程。发布时按同轮接续进度，首次复测对照新初评。若老师已打开同轮复测，系统同步更新沿用的档案资料，保留本次反馈、实测及照片，要求重新确认授权。复测录入页保存时提交 `comparison_id`，若对照评估已变化，拒绝旧页面写入并提示刷新。后续轮次不能重新初评。

`publishPlan` 发布新初评的方案时，在同一事务内把原方案和旧初评上的留言改挂到新初评，删除旧方案与进度，再删除旧初评的分析任务、照片记录和评估行。新初评中复制自旧初评、但已被换掉不再展示的照片记录一并删除。删除的照片对象若仍被新初评当前展示的照片记录引用（沿用原照片）则保留，其余在事务提交后逐个从 RustFS 删除；单个对象删除失败只记日志（`Deleted replaced initial assessment`，含学生、新旧评估编号和删除计数），不回滚已提交的发布。对应 REQ-01、REQ-02、REQ-03、REQ-04。

### 模型模块

[`model.ts`](../src/server/model.ts) 封装模型客户端、流式响应、错误处理和服务探针。[`assessment-model.ts`](../src/server/assessment-model.ts) 负责初评和复测，[`cycle-model.ts`](../src/server/cycle-model.ts) 负责规划大纲、分阶段请求与合并校验。二者共用[`training-instructions.ts`](../src/server/training-instructions.ts) 中的瑜伽与普拉提训练原则。[`cycle-worker.ts`](../src/server/cycle-worker.ts) 负责任务调度和进度写回，[`cycle-concurrency.ts`](../src/server/cycle-concurrency.ts) 控制每个进程的规划模型请求数。

### 后台规划任务

[`0003_cycle_task.sql`](../drizzle/0003_cycle_task.sql) 新增规划任务表，已有方案内容不变。部署时同步升级 Web 和 Worker。申请、领取和写回时复查老师状态、档案归属、归档、评估授权、草案位置、源方案 `revision` 和评估的 `latest_task_id`。任务引用现有输入，模型调用期间不持有数据库事务。草案和已发布方案在整体验收成功之前保持原样。

阶段请求可以乱序结束。获得请求名额后先核对任务仍在运行，阶段请求将编号加入 `running_phases`。等待名额的阶段保持待生成，失效任务不再发起后续请求。每个分支结束后用一条原子更新移出运行编号并追加通过校验的结果或失败编号，避免并发完成时覆盖其他阶段。全部分支结束后按原编号排序，统一校验课次总数、课堂结构、主练差异、复测递增与末次课次。保存草案、写入总课次、标记任务成功和清理临时正文在同一事务内完成。失败时仅保留可复用结果，重复的主练需重做冲突阶段。新尝试分配新编号，旧任务只能更新仍运行的原编号。正常失败与中断恢复使用相同的阶段筛选逻辑，按阶段编号保留首次出现的有效主练组合。编辑来源或结果草案、发布、归档、移交及停用老师使相应任务失效。

浏览器在报告层统一轮询进度。提交响应丢失后按请求编号核对任务，遇到暂时为空或上一次失败的记录时继续查询。连续六次查询仍未确认后，保持低频查询，并提供复用原请求编号和参数的手动提交入口。收到并发冲突时重新读取报告，使用已受理任务的课次和状态。留言刷新仅更新留言，旧报告请求不能覆盖后续任务状态。

### 方案升级与替换

升级前备份数据库和照片卷，保留原部署密钥。[`0001_single_active_plan.sql`](../drizzle/0001_single_active_plan.sql) 根据已有发布记录补齐 `assessment.published_at`，按训练轮次与发布时间保留每名学生的当前生效方案，再按轮次与创建时间选取一份可继续处理的草案。评估失效、落后生效轮次或与其他评估的在途任务冲突的草案不保留。迁移清理多余方案及其进度行。被替换方案的留言与回复转到原评估。评估、照片、分享和必要的来源编号继续保留。`source_plan_id` 用于标识复测的分析依据，即使对应方案已删除，也不能改指后续方案。

迁移将仍在排队或运行的旧逐节排课任务置为失败，清理终态任务快照中的 `source_plan` 和 `plan`。当前生效行保留到新草案发布，旧格式的详细周期不再参与展示或课次折算。缺少有效代表课等必要内容的方案保留可用的评估、方向与课次，提示老师按需重新生成。原方向不可用时，重新生成草案直接采用四个阶段各自的标题、目标及指导作为训练方向。迁移、读取报告和切换评估均不自动调用模型。

| 操作 | 接口与行为 |
| --- | --- |
| 编辑草案 | `PATCH /api/plans/{id}` 提交 `revision` 与可编辑的 `content`，包括目标、总体思路、1–6 条训练方向、饮食、睡眠与预计复测日期。改变目标、总体思路或训练方向时移除旧周期、复测节点、阶段目标及草案进度，重新生成后才可发布。 |
| 生成或重新生成 | `POST /api/plans/{id}/cycle` 提交 `revision`、`total_sessions`（12–120）和可选 `weekly_lessons`（1–7，默认评估建议或 2）。返回 202 和 `task`。浏览器为每次提交生成 UUID 格式的 `request_id`，省略时服务端自动生成。当前尝试内，同编号、同条件的重发直接返回原任务，包括已成功或失败的结果。新请求与活动规划条件相同时也复用原任务。冲突返回 409。草案成功后递增修订号，生效方案成功后另存待发布草案。 |
| 查看规划进度 | `GET /api/plans/{id}/cycle` 返回最新 `task` 或 null。负责老师及管理员可读。任务含 `request_id`、状态、`outline_ready`、各阶段编号、标题和状态、课次、周频、错误提示与成功后的 `result_plan_id`。员工预览的 `ReportPlan.cycle_task` 只携带排队、运行或失败任务。进度查询按会员和方案编号关联，仅提取阶段标题和已完成编号，不读取完整代表课正文。分享接口不返回此字段。 |
| 重试失败部分 | 提交新的 `request_id` 并附原失败任务的 `retry_task_id`，仅可复用相同输入、修订、课次和周频下最近一次失败任务。已有大纲时仅补缺失阶段，已有四段时仅校验保存。省略该字段会重新规划整份。 |
| 确认发布 | `POST /api/plans/{id}/publish` 提交 `revision`。服务端核对已保存总数和完整规划，若附带 `total_sessions` 也须一致。事务内转移原方案留言、删除原方案与对应进度、发布草案、保存新进度并标记关联评估已发布。发布时递增 `revision`，避免旧草案页面误生成同阶段替换方案。同阶段接续发布当时最新完成数并以新总数为上限，下一阶段从零开始。 |

同一学生的重新初评、复测和手动重新生成共用一个方案草案位置。已有排队或运行中的评估任务、其他待发布方案时，不得生成冲突草案。老师录入复测资料期间可以重新生成同阶段方案，新草案待发布期间仍可保存复测资料。提交复测分析时，快照和复测记录均使用当前生效方案的目标。复测提交分析后，排队或运行期间禁止手动生成另一份草案。已有同阶段替换草案时，先确认发布后再发起复测分析。手动生成在调用模型前和结果落库前均核对可操作状态，避免覆盖并发产生的草案。对应 REQ-02、REQ-03、REQ-04、REQ-05。

评估按原记录读取，方案按来源评估关联。性别、分析详情和计划周期是当前记录的可选 JSON 字段。报告按实际记录提示饮食或睡眠缺项，初评 BMI 在成年且有有效身高与体重时由服务端计算。对应 REQ-01、REQ-02、REQ-06。

`PlanContent.cycle_recommendation` 保存评估建议课次区间（12–120 节）和每周参考节数。老师选定总节数后，`PlanContent.cycle` 保存建议区间、每周参考节数及四个阶段。每阶段包括 `lessons`、标题、做法、目标、里程碑、每周与每日行动及代表课。服务端按已保存的各阶段课次累加起止节数，按总节数除以每周节数向上取整得到预计周数。阶段课次必须全部为正整数且相加等于选定总节数。

## 权限、共享和服务配置

对应 REQ-03。

管理员和老师使用 Better Auth 密码认证。通过部署过程初始化首位管理员，由管理员通过 `/api/teachers` 管理老师账号（支持新增、编辑姓名/邮箱/登录别名、重置密码、停用/启用以及无关联学生档案时的物理删除），并在接口校验管理员权限。被停用的老师在 `readStaff` 校验及登录时均被拒绝，停用时立即清除其现有 `staff_session`。学生继续使用独立的分享链接和访问码会话。业务权限在服务端根据角色、档案归属和发布记录判断。老师的写入事务先锁定仍在职的老师记录，再锁定当前归属的学生档案。管理员移交使用相同锁顺序；停用和撤销会话使用同一事务。 [Better Auth Next.js 集成](https://better-auth.com/docs/integrations/next) · [Better Auth Drizzle 适配器](https://better-auth.com/docs/adapters/drizzle) · [账户管理](https://better-auth.com/docs/plugins/admin)

工作台登录可通过 `GET /api/login-studio` 读取 `YOGA_STUDIO_NAME` 配置的显示名，默认「禅逸瑜伽」。`POST /api/auth/sign-in/staff` 接收 `identifier`、`password` 和 `remember_me`，将帐号解析为认证邮箱后交给 Better Auth 原有的邮箱密码处理器。来源校验、限流及会话 Cookie 规则由 Better Auth 执行。邮箱认证入口继续用于邮箱登录和自动化。

`POST /api/teachers` 可接受唯一的 `login_alias`，数据库以可空的 `staff_user.login_alias` 保存。手机号统一规范，员工编号按小写保存。`GET /api/teachers` 额外返回每个老师的 `banned` 状态、`student_count`（当前名下正式会员与潜客档案总数）及 `created_at`；`PATCH /api/teachers/{id}` 支持编辑姓名、邮箱、登录别名、重置密码与停用/启用。账号资料、Better Auth 密码重置和会话撤销使用同一事务。`POST /api/teachers/{id}/transfer` 接受 `target_teacher_id`（目标老师须未停用且不同于原老师），在事务内将原老师名下全部正式会员与潜客线索档案移交至目标老师并返回 `{ transferred_count }`；`DELETE /api/teachers/{id}` 仅在 `student_count === 0`（名下既无正式会员也无潜客线索）时允许物理删除，否则返回 `409` 提示改用停用账号或先移交档案。`GET /api/admin/overview` 支持可选查询参数 `range`（`month | 30d | all`，默认 `month`），按正式会员口径聚合全馆会员统计，同时返回 `lead_funnel`、`lead_sources`、包含 `active_lead_count` 与 `overdue_lead_count` 的老师带教分布、`recent_assessments`（附带 `customer_stage` 区分潜客与正式会员）及 OpenAI / RustFS 服务配置状态供管理员总览页使用。

| 角色 | 服务端授权规则 |
| --- | --- |
| 管理员 | 可以查看全馆正式会员档案、潜客线索与跟进时间轴并打开只读报告预览；可在「客户跟踪」新建线索指派老师或移交线索（自动写入 `reassigned` 留痕）。只有管理员可读取和修改后台服务配置。评估、方案、留言及老师日常沟通记录由当前负责老师编辑和发布，管理员不代写。 |
| 老师 | 可以建档或新建线索，并查看和操作自己负责的正式会员、潜客线索、跟进记录、评估、照片、计划、复测、分享授权和留言。每次访问按档案的当前 `owner_id` 校验。 |
| 学生 | 通过老师发放的专属链接和访问码验证，只可查看自己档案中已发布给自己的内容并就该内容留言。 |

#### 档案目录与进度

`GET /api/students` 仅返回 `customer_stage = 'member'` 且按角色筛选的 `StudentDirectoryEntry`（含 `comment_count` 统计各学生的反馈留言总条数），未成交潜客不进入该目录。后端批量获取有权查看的初评身体资料、最新完成的评估、前 3 个观察标题、有效计划、进度和留言数。目录反馈条数汇总全档案。管理员点击后通过 `?feedback=latest#report-comments` 定位到最近一条可见留言对应的评估。完整电话保留在档案存储，列表只发 `phone_display` 和 `phone_last4` 给有权限的工作人员。报告接口与建档响应使用各自的字段投影。

`POST /api/students` 接受可选的 `phone` 与可选的 `customer_stage`（默认 `'member'`；由 `/workspace/assessment/new` 传入 `'lead'` 时同时在同一事务内创建 `customer_lead`，初始阶段为 `visited_assessed`）。`PATCH /api/students/{id}` 支持当前负责老师修改姓名与联系电话（至少提供一项）。`PATCH /api/students/{id}/progress` 接受生效方案的 `plan_id` 与 `completed_sessions`，总节数读取已发布方案保存的值；若目标客户仍为 `customer_stage = 'lead'`，服务端拒绝更新正式课次并返回 `409`（须先确认成交转为正式会员）。`PATCH /api/students/{id}/archive` 接受 `archived`。教师写入按档案归属校验，进度与归档在学生行锁下提交，相同值的重复提交保持状态一致。待处理草案优先决定目录的待规划状态，即使同阶段已有生效方案，进度仍读取和写入生效方案。提交时生效方案已变化则拒绝写入。归档后可以读取既有报告及管理分享，继续评估和方案写入需先恢复训练。归档状态优先显示，其余状态由完成评估、当前计划、已开始但未完成的复测、上海日期与累计节数推导。只有沿用资料的空复测记录不触发待复评。上传本次照片、保存本次资料或提交分析算作开始。预计日期已到或满课仍独立触发待复评。

#### 客户跟踪接口与提醒派生

对应 REQ-07。

- **列表与统计（`GET /api/leads`）**：老师仅读取 `student.owner_id = actor.id`，管理员读取全馆并支持 `owner_id` 筛选；支持 `status`、`intent_level`、`source`、`reminder_state` 与关键词 `q`（匹配姓名、规范化电话末四位、`wechat_id`）过滤。列表返回 4 项统计汇总（`active_count`、`due_count`、`high_overdue_count`、`visited_assessed_count`、`converted_this_month`、`conversion_rate`）、各线索基础信息、评估/方案联动状态（`assessment_status`、`assessment_id`、`plan_status`）、最近一条跟进摘要与实时派生的 `reminder_state`，默认按提醒紧迫度、意向度与更新时间排序。
- **导航角标摘要（`GET /api/leads/reminder-summary`）**：返回当前账号可见的活跃潜客待处理提醒数（`due_count`）与高意向逾期数（`high_overdue_count`），供工作台顶栏与移动底栏展示角标。
- **实时提醒派生规则**：对 `status` 不为 `'converted'` 且不为 `'lost'` 的潜客，按 `Asia/Shanghai` 当日边界与当前时间实时计算 `reminder_state`：
  1. `high_overdue`：`intent_level === 'high'` 且（`next_follow_up_at <= now`，或 `next_follow_up_at IS NULL` 且 `now - coalesce(last_follow_up_at, latest_assessment_completed_at, lead.created_at) > 48h`）；
  2. `overdue`：`next_follow_up_at IS NOT NULL` 且 `next_follow_up_at < start_of_shanghai_today`（或 `next_follow_up_at <= now` 且未命中 `high_overdue`）；
  3. `due_today`：`next_follow_up_at` 位于 `Asia/Shanghai` 当日范围且尚未逾期；
  4. `post_assessment_pending`：存在已完成初评且 `now - latest_assessment_completed_at > 24h`，且 `last_follow_up_at IS NULL` 或 `last_follow_up_at < latest_assessment_completed_at`；
  5. `scheduled`：其余活跃潜客。
- **新建与防重（`POST /api/leads`）**：老师为本人新建，管理员须指定启用中的 `owner_id`；`phone` 与 `wechat_id` 至少填一项；同一 `owner_id`（或同门店活跃线索）存在相同规范化手机号或微信号时返回 `409` 并提示已有线索编号，防止重复建档。在事务内创建 `student`（`customer_stage = 'lead'`）与 `customer_lead`。
- **详情、资料编辑与流失控制（`GET /api/leads/{id}`、`PATCH /api/leads/{id}`）**：返回线索详情、完整跟进时间轴（含关联评估、方案与移交事件）及关联评估/方案摘要；`PATCH` 仅允许当前负责老师修改联系资料、来源、意向度、初步诉求、下次跟进时间、阶段、`lost_reason`/`lost_note` 或将 `lost` 重新激活；标记 `lost` 时强制校验 `lost_reason` 非空，已有 `converted` 状态禁止直接改回活跃阶段。
- **记录跟进（`POST /api/leads/{id}/follow-ups`）**：仅当前负责老师可调用，事务内锁定在职老师与 `student`/`customer_lead` 行，写入 `lead_follow_up`、更新 `last_follow_up_at`、按请求同步更新 `next_follow_up_at`/`intent_level`（若原状态为 `new` 且未显式指定阶段，自动推进至 `contacted`）。
- **成交转正与未消课转入（`POST /api/leads/{id}/convert`、`POST /api/students/{id}/to-lead`）**：`convert` 仅当前负责老师可调用，在事务内锁定老师与档案，将 `student.customer_stage` 更新为 `'member'`、`converted_at = now`，将 `customer_lead.status` 更新为 `'converted'`、`converted_at = now` 并写入时间轴记录，原有评估、照片、方案、分享与留言保持原 ID 零迁移留存。`to-lead` 仅允许对 `customer_stage = 'member'`、尚无复测且当前生效或草案进度均为 `completed_sessions = 0` 的初评档案调用，事务内将其切换为 `'lead'` 并补充/更新 `customer_lead`（阶段为 `visited_assessed`）。
- **管理员移交线索（`POST /api/leads/{id}/reassign`）**：仅管理员可调用，校验目标老师 `target_teacher_id` 为启用状态且不同于原负责老师，在事务内更新 `student.owner_id` 并写入一条 `channel = 'reassigned'` 的 `lead_follow_up` 留痕。

专属链接使用随机且不可枚举的标识，访问码为 6–12 位数字，保存为哈希，验证入口限制尝试频率。老师可设置共享长期有效或指定到期时间，服务端保存统一的到期时刻；已开通分享后可通过 `PATCH /api/students/{id}/share` 单独调整有效期（截断超出新到期时刻的已存会话 `expires_at`）而不重置访问码或中断未过期会话。每个会员档案使用独立的分享 Cookie 与服务端会话，浏览器可同时记住多个会员链接。「记住此设备」最多保留 7 天，否则仅当前浏览器会话且最长 24 小时。请求报告、照片或留言时校验分享有效期、撤销状态、会话、档案归属及目标记录的可见性。授权到期、撤销链接或重设访问码后，旧会话随之失效。受保护的照片响应由应用按当前权限交付并禁用缓存。

- **发布方案与报告开放。** 评估须已完成且 `assessment.published_at` 有值才对学生开放。方案被替换后，旧评估、授权照片和留言可继续读取。已开放的评估不允许原地更改资料、替换照片或重新分析。
- **学生报告投影。** 服务端按分享会话返回获准查看的评估和唯一生效方案。评估含身体指标、摘要、观察、亮点、体态指标、照片标注、分析详情与最新三视角照片，排除 `review_notes` 和原始内部资料。本次有实测时，从较早已开放的评估中查找最近可配对的身体数据，附带 `metrics_comparison`。照片只与紧邻的上次已完成评估对照。学生照片接口仅放行各可见评估每个视角的最新一张。学生可在生效方案或已开放评估下留言。
- **工作台报告预览。** `/workspace/students/{id}/preview` 请求 `GET /api/students/{id}/report-preview`。接口使用工作台会话和档案读取权限，可读管理员全馆档案或老师自有档案的现存评估、草案、照片以及关联留言（`comments`）。预览复用学生报告的数据契约和组件，管理员保持严格只读，当前负责老师可进行节数选定与 AI 周期规划、方案发布、分享管理以及回复学生反馈。分享授权与学生会话独立管理。

#### 报告数据结构 v2

学生与预览客户端分别从 `GET /api/share/{token}` 和 `GET /api/students/{id}/report-preview` 读取 `version: 2` 的 `ShareView`。服务端按权限为可见评估投影 `metrics`、`summary`、`findings`、`highlights`、`photos`、`photo_comparisons` 和 `analysis`；工作台预览在记录存在待老师复核提醒时额外返回 `review_notes`（学生分享接口绝不返回）。身体指标由录入值统一计算，评估时间与照片时间使用 ISO 格式。

服务端批量读取可见评估的照片元数据，为每个视角选出当前照片。先用完整评估历史定位上一次已完成的记录，再按读权限配对已获准读取的同视角照片。侧面配对要求双方注明同一侧。仅在上次记录获准读取时返回其引用，配对限该条记录。照片二进制继续通过应用的照片接口鉴权交付。

报告页面分别读取 `analysis.chain` 与 `analysis.causes`。空关联可引用当前评估 `findings` 中的照片或现场观察，空因素可引用 `summary.daily_impact` 或本人反馈。引用的观察必须有依据且 `comparable` 不为 `false`。页面标明待核对，不补写等级、关联或原因，不改动存量评估。

`ReportPlan` 返回方案及来源评估编号、状态、并发标识、可展示的方案内容、已保存总课次 `total_sessions`、待更新标志 `needs_regeneration`、复测节点 `retest_nodes` 和行动导图 `action_map`。有完整详细周期时，报告按 `timeline` 的课次范围和 `cycle.phases` 的阶段名生成四个切换按钮，按所选阶段 `sample_class.blocks` 的 `minutes` 绘制课堂分钟条。`storedPlan` 仅在结构校验通过且周期总数与已存课次一致时保留详细内容。未生成过规划的普通草案不标记需要更新。需重新生成时，页面隐藏周期详情、复测节点与导图。预览优先显示所选评估的草案，学生仅显示对应的生效方案。无关联方案的评估不显示其他评估的训练与生活建议。

### 配置加载与可用性测试

配置接口只对管理员开放。OpenAI 配置包含接口地址、模型标识、API 密钥和请求超时。RustFS 配置包含连接地址、存储桶和访问凭据。配置接口与数据库使用小写字段，例如 `openai_model` 和 `rustfs_bucket`。部署通过 `OPENAI_MODEL` 和 `RUSTFS_BUCKET` 等环境变量提供初始值，后台保存的手动值优先。管理员清除某项手动覆盖后，该项重新从环境变量加载。页面显示生效值的来源和凭据配置状态。

应用使用 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL` 和 `OPENAI_TIMEOUT_MS` 作为模型配置的环境变量，使用 `RUSTFS_ENDPOINT`、`RUSTFS_BUCKET`、`RUSTFS_ACCESS_KEY_ID` 和 `RUSTFS_SECRET_ACCESS_KEY` 提供对象存储配置。OpenAI 的默认接口地址为 `https://api.openai.com/v1`。这些变量由 Web 和 Worker 读取，RustFS 容器独立使用自身的启动参数。

Web 和 Worker 从同一配置记录加载生效值。每次任务记录实际使用的配置修订和模型标识，便于复查评估结果。手动凭据只写入，加密后存储在服务端。加密密钥由部署环境注入。配置接口、连通性测试和日志只返回脱敏后的状态、耗时及失败原因。

管理员可以测试当前配置或尚未保存的候选配置。测试使用与业务流程相同的服务客户端，并分开给出连接结果和实际能力结果。

| 服务 | 连接与可用性测试 |
| --- | --- |
| OpenAI | 检查能否建立连接并完成鉴权。用指定模型对合成小图发起一次 Responses 请求，验证图片输入、结构化输出和响应解析，区分连接错误、鉴权失败、模型不可用和配额限制。 |
| RustFS | 检查连接及私有桶访问。向专用探针对象写入少量固定数据并读回核对，验证当前凭据在目标桶中的实际读写能力。 |

## RustFS 照片存储

- 使用本地 RustFS 容器的 S3 接口存放照片，持久化存储卷与容器分开配置，使替换容器后对象仍可读取。应用使用私有桶及受限服务凭据，根据档案归属、分享有效期及评估是否曾随方案发布授权照片读取。 [RustFS Docker 容器文档](https://docs.rustfs.com/en/installation/container/docker)
- 后端通过 `@aws-sdk/client-s3` 连接 RustFS 内网地址，每次写入独立对象键。仅接受单帧 JPEG、PNG 或 WebP，原文件最大 15 MiB、输入最多 5000 万像素。用 `sharp` 校验解码、修正方向、移除非必要元数据并归一为 JPEG，归档后最大 32 MiB。数据库保存对象键、存储位置引用与尺寸。前端通过应用鉴权接口读取照片，评估任务从私有桶读取并生成模型输入。 [AWS SDK JavaScript v3](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/welcome.html) · [sharp 输入格式](https://sharp.pixelplumbing.com/api-constructor/)
- 正式评估照片永久保留。新照片分别创建对象，历史照片沿用原有对象和存储位置引用。管理员更新存储位置时，该位置用于后续上传，历史读取仍按已保存的位置解析。上传后再次校验归属与评估状态，确认落库事务未提交时，使用原存储配置按对象键及返回的版本删除本次上传。补偿需要该对象的删除权限。补偿失败或提交结果不明确时保留对象，日志记录评估编号、存储位置、对象键和可用的对象版本，供后续核对。

## 多模态评估

### 输入快照

后端在发起任务前按场景校验必填信息、照片状态和授权，然后固定本次任务输入快照。复测核对本次三视图和授权，从同一学生的已完成评估中选择紧邻的上次记录，首轮使用初评，之后使用上一轮复测。自动重试沿用当前任务。老师主动重试会根据当时的资料和生效方案建立新的输入快照。对应 REQ-01、REQ-04、REQ-06。

老师确认这组三视图时，编辑请求附带 `confirm_review_consent` 和 `review_consent_photo_ids`。后端在评估行锁下核对当前三张照片并记录确认时间。换照和清除授权在同一事务提交。复测发起接口和 Worker 校验快照中的授权，未发布旧评估缺少授权时须重新确认并完成分析后才能规划及发布。对应 REQ-04、AC-08。

| 场景 | 传给模型的信息 |
| --- | --- |
| 初评 | 身高、体重、年龄、训练目标、三视图及侧别。带上已录入的性别、腰围、饮食与睡眠、练习经验、不适、既往伤病、专业评估建议、训练限制、注意事项及评估备注。 |
| 阶段复测 | 本次三视图和上次已完成评估的对应三视图，带上分析开始时该阶段生效的计划、训练目标及上次已完成评估的可用观察。计划包含方向、复测节点、饮食依据与训练日配合、睡眠依据与回顾办法。已有初评身体资料可作为背景，按档案来源标注；录入本次重新测量的体重或腰围时，使用 `review_measurements` 单独传入，沿用的档案数据保存在 `body_metrics`。 |

照片标签注明基线初评、上次复测或本次评估，并标明视角和侧别。姓名、联系方式和访问码留在业务服务内。

### OpenAI Responses API 契约

Worker 用官方 `openai` SDK 的 `client.responses.create` 调用 `POST /v1/responses`，使用服务端凭据。模型版本由管理员选择，须支持图片输入和 Structured Outputs。每次请求完整携带该次快照所需的上下文。

| 请求字段 | 首版用法 |
| --- | --- |
| `model` | 管理员配置且已验证的模型标识。 |
| `instructions` | 本次分析的规则，包括证据要求、训练限制和结构化输出职责。 |
| `input` | 包含 `role: user` 的消息，消息的 `content` 中用 `input_text.text` 提供场景资料、目标、计划和照片标签。每张照片紧跟其标签放入一个 `type: input_image` 项。详细规划只发送文字。 |
| `input_image.image_url` | 服务端从 RustFS 私有桶读取图片字节，按真实 MIME 类型转换为 `data:<mime>;base64,<data>`。图片数据随请求正文传输，RustFS 对象和读取地址保持私有。 |
| `text.format` | 使用 `type: json_schema`、场景对应的 `name`、`strict: true` 及版本化 `schema`，约束初评和复测的输出结构。 |
| `store` | 请求设为 `false` 关闭该响应的应用状态留存。部署前再核对账号适用的数据保留和滥用监控政策。 |

仅将完成的响应送入草案生成。Worker 检查响应状态和内容，把 `output_text` 解析成 JSON 并执行 Zod 和业务校验。遇到 `refusal`、`incomplete`、缺少正文或校验失败时，将任务记录为需要老师处理的状态或相应错误。每次请求的图片格式、体积和张数按所选模型的接口能力校验。 [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) · [图像输入](https://developers.openai.com/api/docs/guides/images-vision) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [数据保留](https://developers.openai.com/api/docs/guides/your-data)

Worker 从 SSE 结束事件取得完整 JSON。浏览器轮询评估和规划任务状态，校验保存完成后才展示草案。实际送给模型的图片转换为 JPEG，并限制长边为 1536 px，RustFS 保留独立的照片记录。

### 输出与人工复核

初评和复测采用提示词 `yoga-evaluation-v17`，每次正常评估一次多模态请求，老师确认课次后再发起后台规划任务。Worker 读取已授权快照中的归档图像，按本次各视角归一化文件的 SHA-256 判断完全重复，命中时在请求前失败并指明视角。不在数据库或日志中保存摘要。模型在同一次请求中检查视角与可见范围。若 `mismatched_views` 指明明确错放的上传位置，任务提示重传，不保存本次草案。局部遮挡、侧别存疑等限制放入复核提醒。

初评和复测使用输出格式 `yoga_evaluation_v17`。在 v14 基础上，`analysis_result` 新增 `region_checks`（视角 × 部位 × 状态 × 所见，状态为 `aligned`、`mild`、`marked`、`hidden`）、`landmarks`（视角、标志名、相对原图百分比坐标、`high`/`medium`/`low` 可信度，正背面左右按画面左右记录）、`muscle_patterns`、`screening_tests` 和 `goal_advice`。服务端校验同一视角内部位与标志不重复、坐标在 0–100 之间。网关仍返回旧结构时，新栏按空数组处理。照片角度由 `src/lib/posture-geometry.ts` 计算：Worker 记录送给模型的 JPEG 宽高比，把百分比坐标换成等比例平面坐标后，计算与铅垂或水平线的夹角，或三点偏离直线的角度。只用中、高可信度且唯一的标志点，点距过近或超过 45° 时不出读数。结果写入 `posture_metrics`，注明「照片估测 · 可信度 · 非临床测量」，与模型的同名读数合并时以系统读数为准。基础代谢（Mifflin-St Jeor）和腰高比由 `bodyReportMetrics` 计算，并随身体数据送给模型。复测快照另存上次的 `region_checks`、`muscle_patterns` 和 `screening_tests`（`previous_region_checks` 只保留可比视角），详细规划请求带入轻度及以上的逐区所见、肌肉推测、首课测试和目标建议。分区评分由 `src/lib/region-scores.ts` 在页面汇总，不入库。提示词要求 `summary` 首句突出本次重点（30 字内），次句说明优先行动与复核方法（40 字内），`outlook` 在 16 字内。`grade`、`chain`、`causes` 与 `risks` 独立判断，关联可写常见共现表现，其中一端须有照片、记录或反馈支持，另一端标为待现场确认。照片发现按所见程度标注 `severity`。提示词为观察、亮点、关联、影响因素、风险和肌肉推测给出建议条数，依据不足时允许少于建议数。可能影响因素只取有记录的触发或缓解条件。`plan.rationale` 在 50 字内，方向标题 4–8 字，目标约 12 字，练习步骤、停止条件和复核方法放入 `guidance`。需暂停或限制活动时，标题或目标直接写明。模型在 `plan.training_directions` 中说明瑜伽体式与普拉提如何配合会员目标。器械按需选用，说明具体练习、器械作用和垫上替代方法，不预设器械清单、负重或弹簧档位。

详细规划先以 `yoga_cycle_outline` 生成阶段重点、课次、主练组合、里程碑及三个复测节点。大纲通过后，四个 `yoga_cycle_expand_1` 请求分别使用完整大纲和仅含一个编号的 `assigned_phases`，保留目标、经验、限制和专业建议，精简重复观察。大纲及各阶段请求都携带原始 `rationale`。从总体思路、反馈、训练限制、注意事项及专业建议中识别明确且一致的全周期单课分钟数，写入 `duration_minutes`。范围、阶段限定、局部动作时长和冲突描述不作为全周期固定值，保留原文交给模型和老师判断。阶段返回及合并保存时核对指定编号和明确的单课时长。新生成的每个阶段都须包含 `cycle.phases[].sample_class`。其中 `duration_minutes` 表示单课时长，`blocks` 按课堂顺序保存 4–6 个环节，每个环节含标题 `title`、分钟数 `minutes` 和练习说明 `instruction`。课长和分段分钟数均为正整数，服务端核对各段合计等于课长后再保存。代表课另含简化方法 `simplification` 和进阶条件 `progression`。阶段级 `weekly_action` 说明阶段内的变化，`daily_action` 说明无需器械的居家练习。 `invalidSampleClassPhases` 比较主练说明，忽略空白和常见次数、组数与时长差异，拦截单阶段主练全部相同或跨阶段主练序列重复。动作是否适合会员、不同阶段是否真正进阶仍需人工复核。

模型返回 `analysis_result` 和 `plan` 等结构化内容。服务端逐项校验字段、枚举、记录引用及基本范围后生成草案。

| 输出 | 主要字段 |
| --- | --- |
| 评估结果 | 摘要说明会员目标与身体基础，观察最多六项、亮点最多四项，无依据可为空。观察保留具体表现、来源、依据、视角、可比性、日常影响和可选程度。不可比时将程度清空。`details.grade` 可为 `null`，保存时省略，其他有依据的分析保留。无标定时不估算距离或角度，可靠标注使用原图百分比坐标。报告沿用现有版本读取历史记录。 |
| 阶段计划草案 | 模型结合瑜伽体式与普拉提生成阶段目标、2–4 条描述性训练建议、饮食与睡眠建议、预计复测日期和 `cycle_recommendation`。建议通过 `title`、`target` 和 `guidance` 记录方向、改善目标与练习说明。建议课次区间为 12–120 节，停训或待复诊且练习范围未定时可留空。服务端只保存评估契约定义的计划字段。 |
| 详细周期规划 | 传递已确认目标、训练方向、可用观察及其来源、依据、影响和限制，排除 `comparable=false` 的观察。沿用练习经验、具体诉求和既往史，优先遵循老师确认的目标和专业限制。输出四阶段详情、每周和每日行动、里程碑，以及三个严格递增的照片复测节点，最后一个位于末节。保存、报告展示及发布均须核对所选总数与实际规划。 |
| 待老师处理 | 低可比性、拍摄遮挡、训练限制冲突、新发或加重的不适等需要复核的事实或提示。 |

复测快照使用紧邻的上次已完成评估。`previous_observations` 与 `previous_metrics` 进入模型前排除不匹配的照片视角，侧面须为相同侧别。上次待核对的观察不作为已确认发现。报告按指标名称、单位、视角和同侧别照片配对，两次任一记录标明该视角不可比时省略该指标对比。当前记录同名读数有歧义时不合并。

饮食卡保留餐次搭配、替换建议和训练日提示。后端统一计算 `nutrition_reference`，按 Mifflin-St Jeor 乘 1.375 估算维持热量并取整至 50 千卡。BMI 正常或偏低时，低于维持参考的热量及其供能比例不予保留。数值建议经服务端核对成年、年龄、性别、身高、最新实测体重及档案明确录入的相关限制。校验每日参考热量下限、相对日常消耗的最大减脂缺口和蛋白、碳水、脂肪各一项且占比合计 100%。明确录入的饮食禁忌、限食、流质饮食医嘱、暂缓减重或进食障碍触发数值限制。受限制时也从饮食依据、餐次、补水和训练日说明中省略明确的数值热量、供能占比和体重目标。系统分别检查当前训练限制、注意事项、专业建议、饮食记录和既往病史。「医生要求」等引导语和后续限制内容按同一条医嘱处理。病史中的明确解除说明只取消紧邻记录中的对应限制。遇到多项限制但解除对象未写明时，保留限制。成人 BMI 超出参考上限且阶段减重目标在当前体重 5% 以内时保留该目标。草案保存接受「阶段减重 2 公斤」等明确的公斤数值表达，对无法识别或不符合条件的手动目标返回 422。

照片观察以照片中可见的体态现象为依据，比较条件有差异时标明无法可靠比较的视角。链路、诱因与风险项目基于可见照片、实测数据及档案背景给出非诊断性体态力学与习惯分析，有已录入专业评估建议时优先引用并遵循；缺证据时返回空项，避免临床诊断或疾病预测。改善说明使用有条件的定性表述，照片参考线用于取景参考。缺少饮食与睡眠记录时，建议可按一般习惯提供，依据写明记录缺项。可发布的计划与生活建议避免复述评估私密信息。康复理疗方案以老师录入的专业建议和限制为前提，新发或加重不适交给老师确认。对应 REQ-02、REQ-06。

### v14 评估调用次数的验证依据

2026-12-11，使用同一个模型 `codex/gpt-6.2-sol` 和四组合成输入，分别验证维持体重的塑形诉求、持续伏案不适、复诊前的活动限制和侧别变化的复测。每种路径每组各运行一次，按 AC-30 先校验结构、再逐项复核内容。分步试验先核查图片与记录，再仅凭核查结果和原始文字生成报告。老师确认课次后的周期请求另计。

改进后的单次请求和分步请求均遵循复诊限制，另测错放图片时都能指出背面和侧面互换。分步试验仍有一次把正常 BMI 列入问题，未观察到稳定的质量收益。单次试验平均用时 43.2 秒，分步合计平均 67.9 秒。选择单次评估，辅以后端内容检查和老师复核。最终 v14 增加营养参考、复测上下文和视角错放校验后，四组平均用时 46.9 秒。以上数据包含网络等待，仅用于本次选型。合成示意图不能证明真人体态识别准确率。

### v15 瑜伽与普拉提方案样例复核

在合成资料上按 AC-30 至 AC-32 复核了两类会员的四阶段代表课。12 节伏案肩颈样例的单课时长为 60 分钟，从椅上转胸和垫上抬放，进阶到核心床手臂下拉、站立换重心和取放物品。36 节臀腿塑形样例按 45 分钟设计，从猫牛式、浅椅子式和垫上控制，进阶到核心床蹬踏、单侧支撑和台阶练习。器械环节都提供了垫上替代。人工复核关注练习顺序、动作差异、呼吸配合、训练量、简化和进阶条件。

另用站立转向样例调用真实模型，完成初评、60 节规划、同轮重新生成 36 节、两次复测及下一轮 48 节规划。同轮发布后已完成的 8 节得到保留，换轮后归零。三次规划请求分别约用时 89、82 和 82 秒，仅代表这次联调。模型将示意图的判断限制与现场记录分开，未虚构真人体态读数。真人照片识别准确率及实际训练效果仍需独立验证。

### v17 评估后的规划并行验证

使用 `codex/gpt-6.2-sol` 和同一份合成评估，按 36 节、每周 2 节、每节 45 分钟进行三轮试验。计入模型请求、校验和合并，单次完整生成平均 98.6 秒，大纲后分两路平均 70.6 秒，分四路平均 51.4 秒。四路原型含缓存的输入和输出 Token 总量约为单次的 3.77 倍，费用取决于实际计价。当前实现精简了各阶段的重复输入。初评拆分后计入失败重试，未观察到稳定收益，保留原调用方式。

在隔离的 Web、PostgreSQL 和 Worker 环境联调时，第一次大纲未通过课次与复测节点校验，未发起阶段请求。明确总课次、剩余节数和复测课次后，同一合成样例在 42 毫秒内受理，从提交到读回完整草案用时 57.3 秒。四段分别为 8、10、10、8 节，复测在第 12、24、36 节。人工复核了从山式抬臂、核心床推蹬配合浅椅子式，到战士二式与站稳伸手的进阶安排，以及垫上替代、呼吸和停止条件。该样例只验证本次流程，实际耗时随模型负载、并发限制和排队情况变化。

另一次联调只在老师编辑的总体思路中写入每节 45 分钟及前两个阶段不安排手腕支撑。四堂代表课均为 45 分钟，课堂分段加总一致。人工检查前两阶段使用坐姿、山式、仰卧伸臂、浅椅子式和核心床推蹬，没有安排手腕支撑。动作限制仍需老师复核。

### 多老师同时规划的验证依据

按 [AC-36](acceptance.md#ac-36-后台规划进度恢复与分阶段重试req-02req-03req-04req-06) 使用单个 Worker、隔离数据库和本机模拟模型。4 位老师各为一名会员提交 24、36、48、60 节方案，同时各重放一次提交。每组配置轮换顺序运行 3 轮。每轮初次生成共 20 次模型请求，刻意让一份方案的第 3 阶段失败，另外三份正常保存。老师重试后仅新增 1 次调用，所有草案均与原会员匹配，规划模型请求峰值为 4。

大纲和单阶段请求各模拟 1.5 秒，接近实际联调时两类请求的耗时比例。以下为三轮平均秒数，首轮处理从点击提交计至四份方案全部返回成功或失败，包含排队与状态查询等待。最后一列还包含重试、读取草案和权限校验。

| 每个 Worker 并发规划数 | 最后一份开始生成大纲 | 首轮处理 | 含重试及核对 |
| --- | --- | --- | --- |
| 1 | 9.89 | 13.11 | 15.70 |
| 2 | 5.21 | 9.97 | 12.05 |
| 4 | 0.55 | 8.42 | 10.50 |

另外用大纲 1.5 秒、单阶段 0.5 秒模拟阶段回复更快的情况，三个并发配置的首轮均时分别为 9.34、5.95、4.35 秒。两组均以同时处理 4 份方案的整批用时最短，故默认采用 4。不同方案需要共享名额，单个会员的某些阶段仍可能等待。这些结果只反映本机调度，外部网关限流和真实模型吞吐量需在实际部署中观察。

### 失败、重试和发布一致性

- 评估任务状态记录待处理、处理中、成功或失败。同一提交意图使用一致的请求标识，重复到达时返回已有任务。老师明确选择重试时生成新请求标识，按当前资料生成快照。老师补充输入后再分析时记录新快照。
- Worker 控制评估模型重试，将 SDK 的 `maxRetries` 设为 0。对短期限流和明确可重试的临时故障使用有限退避。遇到鉴权、额度或模型配置问题时，提示管理员检查。遇到返回结构无效、模型拒绝或远端响应结果无法确认时，记录原因并由老师决定是否重新发起。Worker 异常后重新领取任务时，先检查已保存的尝试和结果。 [OpenAI SDK 重试说明](https://github.com/openai/openai-node#retries)
- 规划失败由老师手动重试。队列重投不会自动重复已发起的模型调用。Worker 定期检查超过 11 分钟未更新的任务，将中断运行的任务置为失败。批量核对超时排队任务，再逐个确认未在队列中找到的编号，只有对应队列项已丢失或终止时才置为失败。日志记录任务号、模型、配置修订、各次调用耗时及响应编号，不记录个人正文。
- 评估任务结果与生成草案在同一事务中落库，每个任务最多产生一份有效草案。任务日志记录状态、模型、耗时和失败类别，身体信息、照片内容和凭据留在受控存储。任务结束后清理快照中的方案正文，排队和执行期间仅保留本次评估所需的来源方案。
- 编辑、生成和发布均带 `revision`。服务端拒绝过时请求或草案冲突。重复确认同一已成功发布且仍生效的方案时返回该方案。模型失败或结果未通过校验时，原生效方案和进度不变。

## 行动思维导图融合渲染

服务端报告投影 `loadReportView` 为当前可见方案计算 `retest_nodes` 和四维 `action_map`（`goals_text`、四个分支及分支条目 `entries`），供工作台预览和学生分享共用。「照片复测计划」与「行动思维导图」使用相同的复测节点。导图以现代靛蓝 `1 + 2×2`（窄屏竖排）明细卡内嵌展示，无额外弹层或 PNG 导出。对应 REQ-05。

## 交付顺序与验证

1. **建档和初评。** 打通管理员服务配置、环境变量回退、两项服务的连通性与可用性测试、老师档案范围、RustFS 私有上传及评估。用测试图片和固定模型回复验证必填校验、Responses API 传参、结构校验、重复提交和老师主动重试。
2. **计划及学生查看。** 核对草案编辑、重新生成、代表课结构及周期保存、确认发布、内嵌融合版行动思维导图、访问码和留言。覆盖草案隔离、工作台真实记录预览与管理员只读、越权访问、分享失效和重复发布请求。
3. **复测及下一阶段。** 从同一名学生的初评走完两次复测和下一阶段建议发布。验证每次分析对照本阶段当前生效的计划（录入复测后、提交分析前替换的方案同样生效），只发送本次与上次完成评估的三视图。核对同视角配对、不充分证据提示、方案关联开放范围和历史照片回看。

Node.js 内置测试覆盖照片格式、方向处理和模型探针契约。Playwright 使用合成模型服务，覆盖真实 RustFS、评估队列、权限、方案替换和分享生命周期。在 1,280 px 与 390 px 对照设计稿，并在 1,440 px、768 px 与 320 px 检查自适应布局。实体手机验收关注系统照片选择、导图排版与实际分享浏览器。 [验收文档](acceptance.md)

## 实施时核对

- 部署时填写主机、馆外访问域名与 HTTPS 入口、本地 RustFS 的网络和卷参数。开通服务后，由管理员确认生效配置并执行连接与可用性测试。
- 核对访问码、分享期限与学生端浏览器的实际会话行为。
- 图像大小与张数预算，以及账号适用的模型数据保留设置。
