# 瑜伽身体评估与训练计划

老师用身体数据、三视角照片和会员反馈制定瑜伽与普拉提训练方案。评估先说明训练依据、优先方向、建议课次和饮食睡眠配合。老师在报告中选定 12–120 节课，点击「生成规划方案」后，后台先制定四阶段大纲和三个照片复测节点，再并行生成四堂代表课。老师可离开页面，从原报告继续查看进度。断线时页面主动核对提交结果，若始终查不到记录，可用原请求编号再次提交。生成失败时可只重试未完成的部分。每个阶段可切换查看一堂代表课，包含课堂顺序、每段用时、具体练习、简化方法和进阶条件。馆内按需使用器械普拉提，同时给出垫上替代。

每位会员最多有一份生效方案和一份草案。老师可直接「重新生成方案」，沿用评估和可用的训练方向，规划请求只发送文字。新草案确认发布后替换原方案。同一轮保留已完成节数，上限为新总节数，复测后进入下一轮从零开始。已发布评估、照片和留言仍可回看，旧方案正文不再保留。

老师管理当前负责的会员档案，管理员可以查看全馆记录、管理员工和后端服务，报告预览只读。会员通过专属链接和访问码查看已开放的评估、当前训练方案和行动思维导图，可在评估或生效方案下留言。老师可在预览中回复、管理分享或发起复测。每次复测重新确认照片授权，仅与上次已完成评估的同视角照片比较。模型使用 OpenAI Responses API，私有照片保存在 RustFS。

## 本地启动

使用 Node.js 24 LTS、pnpm 10.33.2 和 Docker Compose。先安装依赖、生成本地配置，再启动数据库与照片存储。

```bash
pnpm install --frozen-lockfile
pnpm init:env
docker compose up -d --wait postgres rustfs
pnpm db:setup
```

首次安装使用空库。`pnpm db:setup` 按顺序执行尚未应用的迁移，也可在已应用 [0000_initial](drizzle/0000_initial.sql) 的数据库上升级。更早且迁移历史不同的数据库需先单独核对基线。

在两个终端分别运行 `pnpm dev` 和 `pnpm worker`。打开 `http://localhost:3000`，用本地 `.env` 的 `ADMIN_EMAIL` 和 `ADMIN_PASSWORD` 登录。登录界面使用「禅逸瑜伽」品牌。`YOGA_STUDIO_NAME` 设置登录服务返回的门店名称。管理员可开通老师账号，并为其选填登录手机号或员工编号。在「服务配置」设置 OpenAI 模型和 API 密钥并测试可用性。已保存的管理员配置优先于环境变量。

环境变量示例按应用鉴权、PostgreSQL、初始管理员、RustFS 和 OpenAI Responses API 分组。Compose 按服务注入环境变量。数据库连接由 `POSTGRES_PASSWORD` 拼出，RustFS 使用内网地址 `http://rustfs:9000`，管理员凭据只交给初始化任务。模板末尾的 `DATABASE_URL`、`RUSTFS_ENDPOINT` 和 `INIT_RUSTFS_BUCKET` 仅供主机直接运行 `pnpm dev`、`pnpm worker`、`pnpm db:setup` 使用，纯容器部署可删除。 [.env.example](.env.example)

在仓库内也可以用 `docker compose up -d --build` 启动全部容器。同目录的 `compose.override.yaml` 会自动合并，改用当前代码构建镜像，并把 PostgreSQL、RustFS 开放到本机 `127.0.0.1`。部署时将 `APP_URL` 设成学生手机能访问的地址。馆内局域网使用时可以将 Web 的 `APP_BIND_ADDRESS` 设为 `0.0.0.0`，并把 `APP_URL` 指向主机的局域网地址。正式外部入口使用 HTTPS，数据库和 RustFS 继续在内网运行。

## 镜像构建与单机部署

提交到 `master` 的 PR 会执行 lint、类型检查、单测、端到端验收（临时 PostgreSQL 与 RustFS 服务容器、合成模型接口）、镜像构建和空库启动检查。`master` 已开启分支保护，须经 PR 且 `verify`、`e2e` 检查通过后合并。推送到 `master` 后，同样通过检查的 `linux/amd64` 镜像发布到 `ghcr.io/maqsoodawanhaha/yoga`，同时打 `latest` 和 `sha-<完整提交 SHA>` 两个标签。发布任务的 Actions 摘要会给出固定版本的 `YOGA_IMAGE`。 [构建流程](.github/workflows/container.yml)

部署主机只需要 [compose.yaml](compose.yaml) 和由 [环境模板](.env.example) 另存的 `.env`，无需拉取代码或构建镜像。两个文件放在同一目录，`.env` 限制为当前用户可读写（`chmod 600 .env`），填写正式网址和凭据，模板末尾的本地开发项可删除。镜像默认拉取 `latest`，需要固定版本时设置 `YOGA_IMAGE`。首次部署在该目录运行以下命令。

```bash
docker compose config --quiet
docker compose pull
docker compose up -d --wait
```

Compose 会先启动 PostgreSQL 与 RustFS，再用应用镜像创建数据库表、队列、私有照片桶和首位管理员。初始化容器正常退出后，Web 和 Worker 启动。

### 已有部署升级

[0003 迁移](drizzle/0003_cycle_task.sql) 新增后台规划任务表。升级时请先完成迁移，同步更新 Web 与 Worker。规划从同步返回课表改为返回任务编号，旧 Worker 无法处理新队列。完整生成通常调用模型五次，四个阶段会同时请求模型。每个 Worker 默认可同时处理 4 份规划。所有规划合计最多同时发出 4 个模型请求，初评与复测共用独立的评估队列。

**[0001_single_active_plan](drizzle/0001_single_active_plan.sql) 会永久删除多余的历史方案、失效草案和关联进度行。** 先核对迁移基线，停止旧 Web 和 Worker 写入，备份数据库、照片卷和部署密钥。保持项目名与数据卷不变，更新镜像后执行上述 `pull` 和 `up`，让初始化任务先完成迁移，Web 与 Worker 必须同步升级。若要恢复已删除的旧方案，需要恢复升级前备份及配套镜像。

迁移会记录每次评估的首次发布时间，将被替换方案的留言转到原评估。当前方案若缺完整代表课，老师在原报告内重新生成并确认发布，会员在此之前看到更新提示。升级和打开报告均不会批量调用模型。验证步骤见 [AC-32](docs/acceptance.md#ac-32-单一生效方案与旧数据升级req-02req-03req-04req-05)。

### 部署配置

| 环境变量 | 部署时的值 |
| --- | --- |
| `APP_URL` | 学生手机可访问的 HTTPS 地址（经 cloudflared 等隧道访问时填公网域名）。员工也通过该地址登录。 |
| `YOGA_IMAGE` | 可选。默认 `ghcr.io/maqsoodawanhaha/yoga:latest`，回滚或固定版本时填 Actions 摘要中的完整镜像引用。 |
| `BETTER_AUTH_SECRET`、`APP_CONFIG_ENCRYPTION_KEY` | 分别运行 `openssl rand -hex 32` 生成两个独立密钥。后者用于解密已保存的服务凭据与历史照片位置。 |
| `POSTGRES_PASSWORD` | 用 `openssl rand -hex 24` 生成十六进制密码。Compose 用它生成容器内的数据库连接。 |
| `RUSTFS_SECRET_ACCESS_KEY` | 单独用 `openssl rand -hex 24` 生成 RustFS 密钥。访问账号和私有桶默认是 `yoga-storage`、`yoga-photos`，可在模板中配置。 |
| `ADMIN_EMAIL`、`ADMIN_PASSWORD` | 首位管理员的登录邮箱和至少 12 字符的密码。同一邮箱已经是管理员时，重新部署会保留其当前密码。 |
| `OPENAI_*` | 可选默认值。管理员可在「服务配置」里填写和测试，后台保存的值优先。 |
| `TRUSTED_PROXY_IPS`、`TRUST_X_REAL_IP` | 通过反代提供工作台时，填写受信代理地址并由入口清洗客户端地址头。仅在 Web 只经受信入口访问且入口覆盖 `X-Real-IP` 时，可使用 `TRUST_X_REAL_IP=1`。 |
| `CYCLE_PLAN_CONCURRENCY` | 每个 Worker 同时处理的会员规划数，取 1–4，默认 4。设为 1 时逐份处理，每份仍可并行生成四堂代表课。调整后重建 Worker 容器。 |
| `ALLOW_PRIVATE_OPENAI_URL` | 使用经授权的内网模型网关时设为 `1`。 |

Web 在容器内监听 `3000`，默认映射到宿主机 `127.0.0.1:3000`。已有的宿主机反向代理使用 `443` 提供 HTTPS，并转发到该地址。`APP_PORT` 可避开宿主机端口冲突。反代需放行 15 MiB 照片及表单开销。后台规划和评估均使用生效的模型空闲超时配置，`OPENAI_TIMEOUT_MS` 默认 180000 毫秒，允许 1000–300000 毫秒。规划失败由老师手动重试。提交后浏览器轮询状态，反向代理无需为整个规划过程保持一个长连接。PostgreSQL `5432` 和 RustFS `9000` 通过 Compose 内网访问，RustFS 控制台关闭。Worker 和初始化任务无入站端口。

默认项目名为 `yoga`。`yoga_postgres_data` 保存 `/var/lib/postgresql/data` 下的账户、档案、报告及队列，`yoga_rustfs_data` 保存 `/data` 下的私有照片。Docker 管理这两个命名卷。备份时同时保留 PostgreSQL、RustFS 数据和原部署密钥。日常停机用 `docker compose down`，`docker compose down -v` 会删除数据卷。

部署检查覆盖 REQ-01、REQ-03 和 REQ-04 的初始化、身份验证和照片存储。CI 使用临时数据库与照片桶检查管理员登录、Worker 就绪和 RustFS 读写。历史照片保留及配置优先级的完整验收见 AC-16、AC-17。 [验收场景](docs/acceptance.md#验收用例)

## 验证

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

浏览器验收使用独立的测试数据库和 RustFS 桶。将 `.env` 另存为 `.env.e2e`，把 `DATABASE_URL` 指向独立数据库、`RUSTFS_BUCKET` 设为独立测试桶，并将 `APP_URL` 设为可用的本机地址，例如 `http://127.0.0.1:32170`。确认测试库已创建，清空测试配置中的真实模型凭据。先初始化测试库和桶，在独立终端启动 Web 与 Worker，再安装浏览器并运行测试。

```bash
pnpm exec tsx --env-file=.env.e2e src/server/setup.ts
pnpm dev:e2e
pnpm exec tsx --env-file=.env.e2e src/worker.ts
pnpm exec playwright install chromium
pnpm test:e2e
```

端到端用例在本机运行合成模型接口，提交合成照片，实际经过 RustFS、PostgreSQL 队列、Worker 和学生分享接口。迁移测试在独立的数据库 schema 中创建历史记录并在结束时回滚。报告验收从已保存的测试档案打开预览，在 1,440 px、1,280 px、768 px、390 px 和 320 px 核对版式与评估授权。使用已安装的 Edge 可将 `PLAYWRIGHT_CHANNEL` 设为 `msedge`。验证 WebKit 时先运行 `pnpm exec playwright install webkit`，再将 `PLAYWRIGHT_BROWSER` 设为 `webkit` 后运行验收。

可单独运行 `pnpm exec playwright test tests/cycle-concurrency.spec.ts` 验证 4 位老师同时规划、重复提交、失败重试和档案隔离。Worker 和测试进程使用同一份 `.env.e2e` 及相同的 `CYCLE_PLAN_CONCURRENCY`，切换并发值时先重启测试 Worker。仅使用一个隔离 Worker 和本机模拟模型，不产生模型费用。

需要联调真实模型时，在 `.env` 填好 OpenAI 配置并启动隔离测试服务，再运行 `pnpm test:live`。该命令会进行实际付费请求，用合成图片执行能力探针、初评和两次复测，并用文字生成 60 节方案、同轮改为 36 节和下一轮 48 节方案（每份一次大纲和四次阶段请求），核对进度和评估来源。请使用独立测试环境，命令结束时会清除测试环境中写入的模型配置。测试 Web、Playwright 和联调脚本均可通过 `PLAYWRIGHT_ENV_FILE` 指定测试配置路径，Worker 和初始化命令的 `--env-file` 应指向同一文件。

## 文档入口

| 文档 | 用途 |
| --- | --- |
| [需求文档](docs/requirements.md) | 确认角色、评估报告、训练计划、发布授权和阶段复测的业务规则 |
| [产品设计](docs/product-design.md) | 了解页面、操作路径和各状态下的交互 |
| [技术方案](docs/technical-design.md) | 了解架构、数据与模型接口、照片权限、报告预览和内嵌行动思维导图 |
| [验收场景](docs/acceptance.md) | 按需求编号核对交付行为和端到端流程 |
| [项目工作约定](AGENTS.md) | 了解开发和验证时如何使用上述文档 |
