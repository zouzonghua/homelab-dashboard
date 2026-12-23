# Homelab

[![Docker Pulls](https://img.shields.io/docker/pulls/zouzonghua/homelab-dashboard)](https://hub.docker.com/r/zouzonghua/homelab-dashboard)
[![GitHub release](https://img.shields.io/github/v/release/zouzonghua/homelab-dashboard)](https://github.com/zouzonghua/homelab-dashboard/releases)
[![License](https://img.shields.io/github/license/zouzonghua/homelab-dashboard)](LICENSE)

[English](README.md) | 简体中文

一个紧凑的自托管服务导航面板，使用 React、Base UI、Go API 和 SQLite。

[**在线体验 Demo**](https://homelab-dashboard-cf.vsx3bpatx.workers.dev/) · 无需登录，可编辑、排序、导入导出 JSON，随时恢复示例数据。修改只保存在你自己的浏览器，不会影响其他访客，也不会暴露个人 Homelab 配置。

## 界面预览

Gruvbox 深色 · 纵向布局

![Gruvbox 深色纵向布局](assets/readme/dashboard-dark.png)

Gruvbox 浅色 · 纵向布局

![Gruvbox 浅色纵向布局](assets/readme/dashboard-light.png)

Gruvbox 深色 · 横向布局

![Gruvbox 深色横向布局](assets/readme/dashboard-horizontal.png)

## 功能

- Gruvbox 深色、浅色和跟随系统主题；紧凑控件与固定工具栏。
- 宽度达到 640px 时支持横向、纵向布局；手机保持单列，并记住用户原来的布局选择。
- 编辑服务和分组、拖拽排序、JSON 导入导出、操作记录。
- 支持键盘导航和操作。按 **`?`** 查看帮助，**`Esc`** 关闭弹窗，**`Ctrl/⌘ + Enter`** 保存表单。
- 实时健康状态与自动获取服务图标。
- 支持 PWA 安装、本地图标和独立窗口；通过 HTTPS 或 localhost 访问后，可从浏览器菜单安装。

交互控件使用无样式的 [Base UI](https://base-ui.com/react/overview/quick-start)，配合基础 CSS。Dnd Kit 用于排序，Font Awesome 提供分组和工具栏图标。

## 本地开发

使用 Node.js 24、Go 1.26.10 或更高版本。

```bash
git clone https://github.com/zouzonghua/homelab-dashboard.git
cd homelab-dashboard
npm ci --prefix web
make dev
```

打开 `http://localhost:5173`。Vite 会将 `/api` 请求代理到 `http://127.0.0.1:8080` 的 Go 服务。

本地运行生产构建：

```bash
npm --prefix web run build
go run ./cmd/server
```

打开 `http://localhost:8080`。

## Docker

```bash
docker compose -f deploy/compose.yml up -d --build
```

通过 `8080` 端口访问。Compose 将 SQLite 数据库和图标缓存持久化到仓库的 `data/` 目录。已发布镜像为 `zouzonghua/homelab-dashboard:latest`。

应用没有内置用户账号。多人或公网访问时，应通过 Authentik 等认证反向代理保护入口。

## Cloudflare（免费 Workers + D1）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zouzonghua/homelab-dashboard)

在免费额度内，无需家庭服务器、Docker 容器或 Cloudflare 付费服务即可独立部署。

1. 点击上方按钮，关联 GitHub 并选择 Free 套餐，Cloudflare 自动创建仓库、Worker 和 D1 数据库。
2. 设置 Worker Secret `DASHBOARD_PASSWORD`（至少 16 位的随机密码，可用 `openssl rand -hex 24` 生成）。如果部署页面没有提示设置，前往 **Worker → Settings → Variables and Secrets** 添加。通过 HTTPS Worker 地址访问，用户名为 `admin`。
3. 通过 **Config tools → Import config** 导入 Docker 版的 JSON 备份，或直接添加分组与服务。云端数据库默认为空，不会导入原有个人 Homelab 模板。

构建命令为 `npm run build`，部署命令自动执行 D1 迁移后发布 Worker。数据及密钥位于部署者自己的 Cloudflare 账户。密码未配置时拒绝所有请求，前端及 API 均需认证，不公开缓存响应，请勿提交密钥。

云端版复用 React 前端和 v1 API，使用独立 D1 适配器，支持编辑、排序、瀑布流布局、JSON 导入导出、审计日志及 PWA。面向个人使用（最多 100 个分组、100 个服务，配置和 JSON 上限 512 KiB）。自动图标使用本地首字母图标，浏览器仍支持显式 HTTP(S) 图片地址。

云端健康探测默认关闭。可选设置 `MONITOR_ORIGINS` 为逗号分隔、由部署者明确控制和信任的公网 HTTPS origin（例如 `https://status.example.com`）；每次最多检查 20 个目标，仅发 HEAD 请求、不跟随重定向，打开面板时才轮询。不支持直接探测家庭内网；完整内网健康检查及自动 favicon 获取请继续使用 Docker 版。监控设置仍保存在可迁移的 JSON 中。

参考 [Workers 官方定价](https://developers.cloudflare.com/workers/platform/pricing/) 和 [D1 官方定价](https://developers.cloudflare.com/d1/platform/pricing/)。静态资源也经过 Worker 鉴权，因此计入请求额度；免费额度用尽可能暂停服务，并非无限量托管。

### 公开 Demo 模式（可选）

公开 Demo 使用虚构示例和各浏览器独立的本地存储，复用 Cloudflare API 的数据校验及编辑逻辑。不需要密码，也不会访问真实 D1 面板和审计数据。访客可编辑、恢复自己的示例，彼此互不影响；服务端健康探测关闭。

部署 Demo 时使用 `VITE_HOMELAB_DEMO=1 npm run build` 构建前端，并在 Worker 配置中将 `DEMO_MODE` 设置为 `"1"` 后发布。需要同时启用两项配置；普通 Docker 与 Cloudflare 部署不变，普通 Cloudflare API 仍然需要密码。公开 Demo 仅使用示例数据。

### CLI 本地开发

使用 Node.js 24：

```bash
npm ci
npm run build
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，设置独立的本地测试密码 DASHBOARD_PASSWORD
npm run db:local
npm run dev
```

访问 Wrangler 输出的本地地址。手动云端部署时，执行 `npx wrangler login`、`npx wrangler d1 create homelab-dashboard`，用自己的数据库 ID 替换 `wrangler.jsonc` 占位符，执行 `npm run deploy`；通过 `npx wrangler secret put DASHBOARD_PASSWORD` 设置密钥，未设置时部署将保持关闭访问。

验证：`npm run typecheck`、`npm test`（真实本地 Worker + D1）、`npm run deploy:check`（不创建云资源）。

## 数据与配置

默认 JSON 位于 [`internal/config/default-dashboard.json`](internal/config/default-dashboard.json)，基于 2026-10-26 的 Authentik 快照整理，包含 **7 个分组、32 个入口**。分组顺序由数组决定，已移除编号和面板自身的快捷方式。

空数据库首次使用时导入默认 JSON；修改默认文件**不会覆盖已有数据库**。需要替换已保存的数据时，先导出备份，再通过 **Config tools → Import config** 导入。后续 Authentik 变更不会自动同步。

| 环境变量 | 默认值 |
| --- | --- |
| `PORT` | `8080` |
| `HOMELAB_DB_PATH` | `data/homelab.db` |
| `HOMELAB_STATIC_DIR` | `web/dist` |
| `HOMELAB_SEED_PATH` | 内嵌默认 JSON；可指定其他文件路径 |

API 文档入口为 `/api/docs`，契约位于 [`api/openapi.yaml`](api/openapi.yaml)，资源接口使用 `/api/v1/`。

配置导出会保存各屏幕宽度的瀑布流布局，兼容不含布局的旧 JSON；审计日志和图标缓存不包含在 JSON 中，完整恢复应备份 SQLite 数据库及数据目录。容器和 Kubernetes 可使用 `/healthz` 做存活检查、`/readyz` 做数据库就绪检查。SIGTERM 支持优雅停机（预留至少 15 秒），JSON 请求体上限为 4 MiB。所有客户端共享短期服务状态缓存，仅在有请求时执行探测。

## 验证与贡献

```bash
npm --prefix web run api:types:check
npm --prefix web test
npm --prefix web run typecheck
npm --prefix web run build
npm --prefix web run test:e2e
go test ./api ./cmd/... ./internal/...
npm --prefix web audit
```

E2E 测试使用独立数据库和固定样例，不会修改本地面板数据。

开发采用 [main-only + GitHub Flow](CONTRIBUTING.md)：从 `main` 创建短期分支，PR 直接合入 `main`，CI 通过后 Squash。合入 `main` 会发布 Docker 镜像，版本标签会额外发布对应版本镜像。

## 许可证

[MIT](LICENSE) © zouzonghua
