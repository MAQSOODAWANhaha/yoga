# 瑜伽身体评估与训练计划

老师录入身体数据，上传正面、背面和侧面照片，借助多模态模型识别可能存在的问题，生成针对性的训练建议、四阶段周期规划以及饮食、作息和恢复建议。老师可在报告内选定课程总节数并确认发布方案。学生通过专属链接与访问码打开自适应报告。需要复测时，老师上传同视角的新照片并确认分析授权，系统与上次已完成评估逐一对比，生成下一阶段建议。

老师操作自己录入的学生档案，管理员可查看全馆记录并管理后端服务配置。模型接口采用 OpenAI Responses API，照片长期保存在本地容器部署的 RustFS。

工作台桌面使用顶部导航，手机从底部菜单进入档案和账户。老师从档案列表直接打开初评或复测录入，也可打开已保存的报告。分析完成后，在报告内完成草案编辑、周期节数规划、确认发布方案、打开分享抽屉设置访问授权或发起阶段复测；管理员保持严格只读预览。行动思维导图作为全宽融合详版卡片直接内嵌展示在报告中，学生可在已发布的计划或评估下留言并由老师回复。

## 本地启动

使用 Node.js 24 LTS、pnpm 10.33.2 和 Docker Compose。先安装依赖、生成本地配置，再启动数据库与照片存储。

```bash
pnpm install --frozen-lockfile
pnpm init:env
docker compose up -d --wait postgres rustfs
pnpm db:setup
```

本版本以全新的 PostgreSQL 数据库初始化，`pnpm db:setup` 需要连接空库。使用 Docker Compose 时，可为 PostgreSQL 准备独立的新数据卷。前端、后端与 Worker 应同期切换到使用 `snake_case` 业务字段的版本。

在两个终端分别运行 `pnpm dev` 和 `pnpm worker`。打开 `http://localhost:3000`，用本地 `.env` 的 `ADMIN_EMAIL` 和 `ADMIN_PASSWORD` 登录。登录界面的馆名取自 `YOGA_STUDIO_NAME`，默认「禅逸瑜伽」。管理员可开通老师账号，并为其选填登录手机号或员工编号。在「服务配置」设置 OpenAI 模型和 API 密钥并测试可用性。已保存的管理员配置优先于环境变量。

环境变量示例按应用鉴权、PostgreSQL、初始管理员、RustFS 和 OpenAI Responses API 分组。主机进程使用 `DATABASE_URL` 和 `RUSTFS_ENDPOINT`，Compose 中的应用容器使用 `COMPOSE_DATABASE_URL` 和 `RUSTFS_INTERNAL_ENDPOINT`。 [.env.example](.env.example)

也可以用 `docker compose up -d --build` 启动全部容器。部署时将 `APP_URL` 设成学生手机能访问的地址。馆内局域网使用时可以将 Web 的 `APP_BIND_ADDRESS` 设为 `0.0.0.0`，并把 `APP_URL` 指向主机的局域网地址。正式外部入口使用 HTTPS，数据库和 RustFS 继续在内网运行。

## 验证

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

浏览器验收使用独立的测试数据库和 RustFS 桶。将 `.env` 另存为 `.env.e2e`，把 `DATABASE_URL` 指向独立数据库、`RUSTFS_BUCKET` 设为独立测试桶，并将 `APP_URL` 设为可用的本机地址，例如 `http://127.0.0.1:32170`。先在测试数据库和桶上完成初始化，再在不同终端运行：

```bash
pnpm exec tsx --env-file=.env.e2e src/server/setup.ts
pnpm dev:e2e
pnpm exec tsx --env-file=.env.e2e src/worker.ts
pnpm exec playwright install chromium
pnpm test:e2e
```

端到端用例在本机运行合成模型接口，提交合成照片，实际经过 RustFS、PostgreSQL 队列、Worker 和学生分享接口。报告验收从已保存的测试档案打开预览，在 1,440 px、768 px、390 px 和 320 px 核对版式与评估授权。使用已安装的 Edge 可将 `PLAYWRIGHT_CHANNEL` 设为 `msedge`。验证 WebKit 时先运行 `pnpm exec playwright install webkit`，再将 `PLAYWRIGHT_BROWSER` 设为 `webkit` 后运行验收。

需要联调真实模型时，在 `.env` 填好 OpenAI 配置并启动隔离测试服务，再运行 `pnpm test:live`。该命令会发送合成图片，执行模型能力探针、初评和两次复测，结束后清理写入测试环境的临时模型配置。

## 文档入口

| 文档 | 用途 |
| --- | --- |
| [需求文档](docs/requirements.md) | 确认角色、评估报告、训练计划、发布授权和阶段复测的业务规则 |
| [产品设计](docs/product-design.md) | 了解页面、操作路径和各状态下的交互 |
| [技术方案](docs/technical-design.md) | 了解架构、数据与模型接口、照片权限、报告预览和思维导图导出 |
| [验收场景](docs/acceptance.md) | 按需求编号核对交付行为和端到端流程 |
| [项目工作约定](AGENTS.md) | 了解开发和验证时如何使用上述文档 |
