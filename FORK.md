# dahaiyang/openmaic — 个人 fork 说明

这个 fork 在 上游 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) `main` 之上只保留少量部署定制 + 两条自动化。

## 自动化链路

1. **`.github/workflows/sync-upstream.yml`** —— 每小时 :17（UTC）和手动 `workflow_dispatch`：
   `git fetch upstream main` → `git merge --no-edit upstream/main` → `git push origin main`。
   上游没有新提交时直接退出（Already up to date）。合并冲突会让这次 run 失败并等人工解决。
   注：用 `GITHUB_TOKEN` 推送的提交不会再触发其它 workflow（GitHub 限制）。
2. **5o2 自动部署** —— ubuntu crontab 每 5 分钟跑 `/home/ubuntu/bin/openmaic-autodeploy.sh`：
   `git fetch origin main` 发现新提交 → `git reset --hard origin/main` → `sudo docker compose build openmaic`
   → `sudo docker compose up -d openmaic` → 轮询 `http://127.0.0.1:3000/api/health`。日志 `/home/ubuntu/openmaic-autodeploy.log`。
   在线站点：https://maic.830113.xyz （5o2 上 `127.0.0.1:3000`，Caddy 反代）。

## 部署定制（相对上游）

- `proxy.ts`：`/fixer` 同域反代到 5o2 宿主机的 homework-fixer（`host.docker.internal:8801`），
  复用 `ACCESS_CODE` 的 `openmaic_access` cookie 做门禁，服务端注入 `X-Access-Code`。
- `app/classic-home.tsx` / `components/workbench/workspace/WorkspaceRail.tsx`：导航加「错题集」入口。
- `lib/i18n/locales/*.json`：`workspace.sections.fixer`。
- `next.config.ts`：`experimental.proxyTimeout: 600_000`（/fixer 的 /analyze 要 50~290 秒）。
- `docker-compose.yml`：`extra_hosts: host.docker.internal:host-gateway`；挂载 `./openmaic.yml`；
  附加 `searxng` 服务（`profiles: ["searxng"]`，默认 up 不拉起）。
- `Dockerfile`：`pnpm build` 的 Node 堆调到 4096MB（默认堆下 TypeScript 检查会 OOM）。

## 上游维护者专用 workflow

`Flaky CI Report`、`Issue Lifecycle Reminders`、`Issue Triage`、`Maintainer Sweep Digest`、
`Stuck PR Reminders`、`Publish OpenMAIC skill`、`Publish @openmaic packages`、`Publish PostgreSQL packages`
在这个 fork 里是 **disabled**（`gh workflow disable`），因为它们需要上游的 environment/reviewers 与 secrets。
`CI`、`Docs Build`、`PostgreSQL on Windows`、`Storage PostgreSQL Contract`、`Windows Unit Tests` 保持启用。
