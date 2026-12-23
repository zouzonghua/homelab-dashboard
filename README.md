# Homelab

[![Docker Pulls](https://img.shields.io/docker/pulls/zouzonghua/homelab-dashboard)](https://hub.docker.com/r/zouzonghua/homelab-dashboard)
[![GitHub release](https://img.shields.io/github/v/release/zouzonghua/homelab-dashboard)](https://github.com/zouzonghua/homelab-dashboard/releases)
[![License](https://img.shields.io/github/license/zouzonghua/homelab-dashboard)](LICENSE)

English | [简体中文](README.zh-CN.md)

A compact dashboard for self-hosted services, built with React, Base UI, and a Go API backed by SQLite.

[**Try the live demo**](https://homelab-dashboard-cf.vsx3bpatx.workers.dev/) · No sign-in. Edit, reorder, import/export JSON, and reset the example dashboard. Changes remain in your browser; no shared or personal Homelab data is exposed.

## Preview

Gruvbox dark · vertical layout

![Gruvbox dark vertical layout](assets/readme/dashboard-dark.png)

Gruvbox light · vertical layout

![Gruvbox light vertical layout](assets/readme/dashboard-light.png)

Gruvbox dark · horizontal layout

![Gruvbox dark horizontal layout](assets/readme/dashboard-horizontal.png)

## Features

- Gruvbox light, dark, and system themes; compact controls and a sticky toolbar.
- Horizontal or vertical groups at widths of 640px and above. Phones use one column while preserving the saved layout preference.
- Service and category editing, drag sorting, JSON import/export, and an activity log.
- Keyboard navigation and actions. Press **`?`** for help; **`Esc`** closes dialogs and **`Ctrl/⌘ + Enter`** saves forms.
- Live health status and automatic service icons.
- Installable PWA with local icons and a standalone window. Use HTTPS or localhost, then install from your browser's menu.

Controls use unstyled [Base UI](https://base-ui.com/react/overview/quick-start) components with plain CSS. Dnd Kit handles sorting; Font Awesome supplies category and toolbar icons.

## Local development

Use Node.js 24 and Go 1.26.10 or later.

```bash
git clone https://github.com/zouzonghua/homelab-dashboard.git
cd homelab-dashboard
npm ci --prefix web
make dev
```

Open `http://localhost:5173`. Vite proxies `/api` to the Go server at `http://127.0.0.1:8080`.

To serve a production build locally:

```bash
npm --prefix web run build
go run ./cmd/server
```

Open `http://localhost:8080`.

## Docker

```bash
docker compose -f deploy/compose.yml up -d --build
```

Open port `8080`. The Compose file persists SQLite and the icon cache in the repository's `data/` directory. Published images are available as `zouzonghua/homelab-dashboard:latest`.

The app has no built-in user accounts. Protect shared or public access with an authenticated reverse proxy such as Authentik.

## Cloudflare (free Workers + D1)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zouzonghua/homelab-dashboard)

Deploy a separate, serverless instance using the **Workers Free** plan and D1. No home server, Docker container, or paid Cloudflare service is required within the free quotas.

1. Click the button, connect GitHub, and select the Free plan. Cloudflare creates a repository, Worker and D1 database.
2. Set the secret `DASHBOARD_PASSWORD` to a unique random password (at least 16 characters, e.g. `openssl rand -hex 24`). If setup does not prompt for the secret, add it in **Worker → Settings → Variables and Secrets**. Open the HTTPS Worker URL and log in as `admin`.
3. Use **Config tools → Import config** to transfer a JSON backup from your Docker deployment, or add categories and services. A new cloud database starts empty; it does not copy the personal Homelab seed.

The build runs `npm run build`; deploy runs D1 migrations and then `wrangler deploy`. Data and credentials stay in your own Cloudflare account. The Worker rejects all requests until the password is configured and authenticates both the UI and API; its responses are not publicly cached. Do not commit secrets.

This edition shares the React frontend and v1 API but uses a separate D1 adapter. Editing, reorder, masonry layout backup, audit logs, health endpoints and PWA assets work without a home server. It is sized for personal use (up to 100 categories, 100 services and 512 KiB dashboard/JSON). The cloud icon endpoint returns a local letter icon; explicit HTTP(S) image URLs are supported by the browser.

Cloud monitoring is off by default. Optionally set `MONITOR_ORIGINS` to comma-separated, explicitly trusted public HTTPS origins (e.g. `https://status.example.com`). The Worker performs at most 20 HEAD probes per snapshot, never follows redirects, and polls only while the dashboard is open. Private LAN addresses are not reachable from Cloudflare; use Docker for full LAN checks and automatic favicon discovery. Monitor settings remain portable in JSON exports.

See [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/). Authentication runs before static assets, so authenticated asset requests also count against Worker request limits. Free-tier limits can interrupt service; this is not an unlimited hosting plan.

### Public demo mode (optional)

A standalone public demo uses synthetic example data in browser-local storage and the same validation/editing logic as the Cloudflare API. It requires no password and never accesses the real D1 dashboard or audit log. Visitors can change or reset their own copy without affecting anyone else. Server-side health checks are disabled.

To deploy a public demo, build the frontend with `VITE_HOMELAB_DEMO=1 npm run build`, then set `DEMO_MODE` to `"1"` in the Worker configuration before deploying. Both switches are required; regular Docker and Cloudflare deployments remain unchanged and the regular Cloudflare API still requires a password. Store only sample data in the public demo.

### Local Cloudflare development (CLI)

Use Node.js 24:

```bash
npm ci
npm run build
cp .dev.vars.example .dev.vars
# Edit .dev.vars and set DASHBOARD_PASSWORD to a unique local test password.
npm run db:local
npm run dev
```

Open the local URL printed by Wrangler. For manual remote deployment, run `npx wrangler login`, create D1 with `npx wrangler d1 create homelab-dashboard`, replace the placeholder database ID in your own `wrangler.jsonc`, set the Worker secret with `npx wrangler secret put DASHBOARD_PASSWORD` (or add it after first deployment), and run `npm run deploy`. The Worker is closed until its secret is set.

Cloudflare validation: `npm run typecheck`, `npm test` (real local Worker + D1), and `npm run deploy:check` (no cloud resources created).

## Data and configuration

The default JSON at [`internal/config/default-dashboard.json`](internal/config/default-dashboard.json) contains **7 groups and 32 shortcuts**, based on the Authentik snapshot from 2026-10-26. Group order follows the JSON array; numeric prefixes and the dashboard's own shortcut are removed.

An empty database is initialized from this JSON. Changing the seed does **not** overwrite an existing database. Use **Config tools → Import config** to replace saved data, and export a backup first. Authentik changes are not synchronized automatically.

| Environment variable | Default |
| --- | --- |
| `PORT` | `8080` |
| `HOMELAB_DB_PATH` | `data/homelab.db` |
| `HOMELAB_STATIC_DIR` | `web/dist` |
| `HOMELAB_SEED_PATH` | Embedded default JSON; set a path to override it |

Config exports preserve saved masonry layouts across screen widths (older JSON files without layouts remain importable). Audit logs and cached icons are not included; back up the SQLite database and data directory for full recovery.

For containers and Kubernetes, use `/healthz` for liveness and `/readyz` for database readiness. The server handles SIGTERM gracefully; allow at least 15 seconds for termination. JSON request bodies are limited to 4 MiB. Service checks share a short-lived snapshot across clients and only run while requested.

API docs: `/api/docs`. The contract is in [`api/openapi.yaml`](api/openapi.yaml); resources use `/api/v1/`.

## Validation and contributions

```bash
npm --prefix web run api:types:check
npm --prefix web test
npm --prefix web run typecheck
npm --prefix web run build
npm --prefix web run test:e2e
go test ./api ./cmd/... ./internal/...
npm --prefix web audit
```

E2E tests use an isolated database and fixture, not the configured local dashboard data.

Follow [main-only + GitHub Flow](CONTRIBUTING.md): branch from `main`, open a PR to `main`, and squash after CI passes. Merging to `main` publishes the Docker image; version tags publish versioned images.

## License

[MIT](LICENSE) © zouzonghua
