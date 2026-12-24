# dahaiyang/openmaic — 个人 fork 说明

这个 fork 在 上游 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) `main` 之上只保留少量部署定制 + 两条自动化。

> 这份文件是公开的：只写**变量名**和机制，不写主机名、IP、端口、服务器上的路径与口令。
> 具体值留在部署机的 `.env.local` 和部署脚本里。

## 自动化链路

1. **`.github/workflows/sync-upstream.yml`** —— 每小时 :17（UTC）和手动 `workflow_dispatch`：
   `git fetch upstream main` → `git merge --no-edit upstream/main` → `git push origin main`。
   上游没有新提交时直接退出（Already up to date）。合并冲突会让这次 run 失败并等人工解决。
   注：用 `GITHUB_TOKEN` 推送的提交不会再触发其它 workflow（GitHub 限制）。
2. **自动部署** —— 部署机（代号 5o2）上由 cron 定时跑一个部署脚本：
   `git fetch origin main` 发现新提交 → `git reset --hard origin/main` → `docker compose build openmaic`
   → `docker compose up -d openmaic` → 轮询容器的 `/api/health` 直到就绪，过程写进脚本自己的日志。
   站点本身不直接对外监听，由本机的反代转发。

## 部署定制（相对上游）

- `proxy.ts` + `lib/server/fixer-proxy.ts`：`/fixer` 同域反代到宿主机回环上的 homework-fixer
  （子路径单点登录）。反代目标**由 `lib/server/fixer-proxy.ts` 决定，不由请求路径拼出**
  （`/fixer//evil.example.com/x` 这类写法会被拒绝，构造后还会复核 origin 没变）；转发前删掉客户端
  自带的 `X-Forwarded-*`／`X-Real-IP`／`Forwarded`／`Host`，再覆盖式写入 fixer 的 access code
  （`FIXER_ACCESS_CODE`，浏览器永远拿不到）。门禁见下节：账号制下 `/fixer` 要求账号会话。
- **账号制（`HOST_ACCOUNTS_ENABLED=1`）**：见下节。不设置时这些代码全部不生效，行为与上游一致。
- `app/classic-home.tsx` / `components/workbench/workspace/WorkspaceRail.tsx`：导航加「错题集」入口。
- `lib/i18n/locales/*.json`：`workspace.sections.fixer`。
- `next.config.ts`：`experimental.proxyTimeout: 600_000`（/fixer 的 /analyze 要 50~290 秒）。
- `docker-compose.yml`：`extra_hosts: host.docker.internal:host-gateway`；挂载 `./openmaic.yml`；
  附加 `searxng` 服务（`profiles: ["searxng"]`，默认 up 不拉起）。
  `postgres` 只接在 **internal 的 `db` 网络**上（没有出网路由、也不发布端口到宿主机），
  只有 app 与 runtime 同时在这张网上；`searxng` 这类第三方镜像只在 `default` 上
  ——账号表里是全部账号的口令哈希，口令不该是唯一的屏障。
- `Dockerfile`：`pnpm build` 的 Node 堆调到 4096MB（默认堆下 TypeScript 检查会 OOM）。

## 账号制（注册/登录）

`HOST_ACCOUNTS_ENABLED=1` 时，站点从「ACCESS_CODE + 单人模式」切成账号制：每个账号是一个独立
owner（`user:<uuid>`，带 `course:publish`），未登录的请求一律被挡在 `/login` 之外。

- `lib/server/accounts/session.ts` —— `maic_account` cookie：`base64url(payload).base64url(HMAC-SHA256)`，
  payload `{u,e,x,v}`，30 天；密钥由 `OPENMAIC_SECRET_KEY` 派生（未设置时拒签拒验并打错误日志）。
  `v` 是账号的 `session_version`：每个请求都对着库里的当前代数校验，所以**会话可吊销**。
- `lib/server/accounts/store.ts` —— Postgres 表 `maic_account`（按需 `CREATE TABLE IF NOT EXISTS`），
  密码存 scrypt（`scrypt$16384$8$1$<salt>$<hash>`），另有 `session_version` 列。
- `lib/server/accounts/owner-auth.ts` —— 上游身份扩展点的 `OwnerAuthMethod`，在
  `lib/server/instrumentation-node.ts` 里注册（`anonymousFallback: false`）。
- `app/api/auth/{register,login,logout,me,password}` —— 开放注册，无邀请码；开关关闭时一律 404。
  - `POST /api/auth/password`（`{currentPassword,newPassword}`）改密码，顺带把 `session_version`
    推进一代：旧 cookie 全部作废，只有改密码的这个浏览器拿到新一代的 cookie。
  - `POST /api/auth/logout` 同样推进 `session_version`，所以「退出登录」对泄漏出去的 cookie 也有效。
- **限速**（`lib/server/attempt-limiter.ts`）：`TRUST_PROXY_HEADERS=true`（有可信反代）时，登录按客户端
  10 次/分、注册 8 次/10 分；登录另有一条**无论是否可信都生效**的按邮箱兜底 15 次/15 分
  （邮箱服务端归一化，猜密码的人换不掉它）。改密码按账号 id 10 次/5 分。超限答 `RATE_LIMITED` + 429。
- `proxy.ts` —— 账号模式下公开 `/login`、`/api/auth/*`、`/api/health`、`/api/access-code/*`；
  其余页面重定向到 `/login?next=…`，其余 `/api/*` 返回 401；`/fixer` 要求账号会话
  （不再看 ACCESS_CODE 的 cookie）。该模式下不再预种匿名 owner cookie（没有请求会解析到它）。
- `app/login/page.tsx` + `components/accounts/account-shell-extensions.tsx`
  + `components/settings/account-settings.tsx` —— 登录/注册页，工作区账号块里的邮箱与退出登录，
  以及设置弹窗「系统设置」里的账号区块（邮箱、改密码、退出登录）。

部署机的 `.env.local`（compose 的 `env_file` 在 `docker-compose.defaults.env` 之后读它，所以能覆盖默认值）
需要设的变量，值不在这里写：

```
HOST_ACCOUNTS_ENABLED=1
OWNER_SINGLE_USER=false          # 默认文件里是 true，账号制下必须关掉，否则启动即报错
OWNER_ANONYMOUS_PREMINT=false    # 关掉启动期的匿名 cookie 警告
TRUST_PROXY_HEADERS=true         # 仅当站点确实在可信反代之后：限速要靠它才能认出客户端
# ACCESS_CODE 删掉（账号制取代访问码；留着会多一层门禁）
# OPENMAIC_SECRET_KEY 保持不变：它派生 session 签名密钥，换掉等于让所有人掉线
# FIXER_ACCESS_CODE：/fixer 的 access code，由服务端注入
```

## 上游维护者专用 workflow

`Flaky CI Report`、`Issue Lifecycle Reminders`、`Issue Triage`、`Maintainer Sweep Digest`、
`Stuck PR Reminders`、`Publish OpenMAIC skill`、`Publish @openmaic packages`、`Publish PostgreSQL packages`
在这个 fork 里是 **disabled**（`gh workflow disable`），因为它们需要上游的 environment/reviewers 与 secrets。
`CI`、`Docs Build`、`PostgreSQL on Windows`、`Storage PostgreSQL Contract`、`Windows Unit Tests` 保持启用。
