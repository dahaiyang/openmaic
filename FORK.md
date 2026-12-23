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
- **账号制（`HOST_ACCOUNTS_ENABLED=1`）**：见下节。不设置时这些代码全部不生效，行为与上游一致。
- `app/classic-home.tsx` / `components/workbench/workspace/WorkspaceRail.tsx`：导航加「错题集」入口。
- `lib/i18n/locales/*.json`：`workspace.sections.fixer`。
- `next.config.ts`：`experimental.proxyTimeout: 600_000`（/fixer 的 /analyze 要 50~290 秒）。
- `docker-compose.yml`：`extra_hosts: host.docker.internal:host-gateway`；挂载 `./openmaic.yml`；
  附加 `searxng` 服务（`profiles: ["searxng"]`，默认 up 不拉起）。
- `Dockerfile`：`pnpm build` 的 Node 堆调到 4096MB（默认堆下 TypeScript 检查会 OOM）。

## 账号制（注册/登录）

`HOST_ACCOUNTS_ENABLED=1` 时，站点从「ACCESS_CODE + 单人模式」切成账号制：每个账号是一个独立
owner（`user:<uuid>`，带 `course:publish`），未登录的请求一律被挡在 `/login` 之外。

- `lib/server/accounts/session.ts` —— `maic_account` cookie：`base64url(payload).base64url(HMAC-SHA256)`，
  payload `{u,e,x}`，30 天；密钥由 `OPENMAIC_SECRET_KEY` 派生（未设置时拒签拒验并打错误日志）。
- `lib/server/accounts/store.ts` —— Postgres 表 `maic_account`（按需 `CREATE TABLE IF NOT EXISTS`），
  密码存 scrypt（`scrypt$16384$8$1$<salt>$<hash>`）。
- `lib/server/accounts/owner-auth.ts` —— 上游身份扩展点的 `OwnerAuthMethod`，在
  `lib/server/instrumentation-node.ts` 里注册（`anonymousFallback: false`）。
- `app/api/auth/{register,login,logout,me}` —— 开放注册，无邀请码；开关关闭时一律 404。
- `proxy.ts` —— 账号模式下公开 `/login`、`/api/auth/*`、`/api/health`、`/api/access-code/*`；
  其余页面重定向到 `/login?next=…`，其余 `/api/*` 返回 401；`/fixer` 也要登录。该模式下不再
  预种匿名 owner cookie（没有请求会解析到它）。
- `app/login/page.tsx` + `components/accounts/account-shell-extensions.tsx` —— 登录/注册页，
  以及工作区账号块里的邮箱与退出登录。

5o2 上的 `.env.local`（compose 的 `env_file` 在 `docker-compose.defaults.env` 之后读它，所以能覆盖默认值）：

```
HOST_ACCOUNTS_ENABLED=1
OWNER_SINGLE_USER=false          # 默认文件里是 true，账号制下必须关掉，否则启动即报错
OWNER_ANONYMOUS_PREMINT=false    # 关掉启动期的匿名 cookie 警告
# ACCESS_CODE 删掉（账号制取代访问码；留着会多一层门禁）
# OPENMAIC_SECRET_KEY 保持不变：它派生 session 签名密钥，换掉等于让所有人掉线
```

## 上游维护者专用 workflow

`Flaky CI Report`、`Issue Lifecycle Reminders`、`Issue Triage`、`Maintainer Sweep Digest`、
`Stuck PR Reminders`、`Publish OpenMAIC skill`、`Publish @openmaic packages`、`Publish PostgreSQL packages`
在这个 fork 里是 **disabled**（`gh workflow disable`），因为它们需要上游的 environment/reviewers 与 secrets。
`CI`、`Docs Build`、`PostgreSQL on Windows`、`Storage PostgreSQL Contract`、`Windows Unit Tests` 保持启用。
