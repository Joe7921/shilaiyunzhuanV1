# Vercel 迁移与运维

## 范围

迁移基线是 GitHub `fec5304af15f49a39562d31843ce806d8b5d0f9f`。在独立分支 `codex/vercel-migration` 替换托管与服务端依赖，保留厨房布局、背景、菜单、素材、占卜动效和推荐流程。登录方式改为已获授权的邮箱验证码；不绑定自有域名。

| 能力 | 当前实现 |
| --- | --- |
| 页面与 API | Next.js 16，Vercel Node.js 22 |
| 结构化数据 | Turso，东京区域，Starter |
| 登录 | Descope User Auth Free 托管邮箱验证码，OIDC 授权码 + PKCE |
| 应用会话 | NextAuth 4 + 官方 Drizzle adapter，Turso 数据库会话 |
| 照片 | Vercel 私有 Blob，东京区域，生产 OIDC 授权 |
| AI | 原统一调度器，平台及模型由服务端变量选择 |

Vercel 项目为 `shilaiyunzhuan-v1`，团队 `joe7921s-projects`，正式网址为 `https://shilaiyunzhuan-v1.vercel.app`。Clerk 已从项目断开，不参与当前认证。

## 配置

环境变量名见 `.env.example`，不提交实际值。

- `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`：生产数据库连接。
- `DESCOPE_PROJECT_ID`、`NEXT_PUBLIC_DESCOPE_PROJECT_ID`、`NEXT_PUBLIC_DESCOPE_BASE_URL`：已开通的 Descope 项目。
- `NEXTAUTH_URL`：正式站点 origin；OIDC 回调路径为 `/api/auth/callback/descope`。
- `NEXTAUTH_SECRET`：随机生成的应用密钥，配置为 Vercel Secret；不能在每次构建时重新生成。
- `NEXT_PUBLIC_SITE_URL`：正式分享链接 origin。
- `BLOB_STORE_ID`、`BLOB_WEBHOOK_PUBLIC_KEY`：私有存储连接注入；不另发放长期浏览器写入凭证。
- `AI_PROVIDERS`、`AI_ROUTES` 及其中引用的 API 密钥：仅服务端配置，两个菜谱入口共用统一调度器。

Descope 使用已保存的 `sign-up-or-in` 纯邮箱验证码流程；正式域名在 Approved Domains 中。本站不接收 Google 登录。生产登录是否可用以实际验证码与回调测试为准，不能用服务开通、授权页可打开来替代。

Vercel Secret 拉取时可能得到 `[SENSITIVE]` 占位符，这不是可用密钥。不要据此覆盖远端配置或用于本地连通测试。开发域名、开发 Blob 授权与生产环境应分别配置；生产 Blob OIDC 不接受本地 development 身份。

## 数据迁移

使用 `scripts/migrate-vercel.mjs`，不在 API 请求或构建阶段修改 schema：

```powershell
node --env-file=.env.production.local scripts/migrate-vercel.mjs --snapshot '完整旧站导出文件的绝对路径'
```

脚本先验证完整八表导出、来源、列结构、批准的行数和 SHA-256；在 `0002` 后、冰箱迁移 `0003` 前导入旧数据。SQL 与迁移台账原子提交；重复执行核对现有记录，不覆盖冲突内容。已执行 SQL 的校验和固定，后续只能新增迁移。

本次旧站导出包含一条 `kitchen_profiles`，其余七张表没有记录。原始导出保存在仓库忽略的本地输出目录，校验值为：

```text
5ad4cde33028dcae80ddc0d20cdcde60ee9acc3e7974df1cd287917be211b2bb
```

线上已应用 `0000` 至 `0006`，旧资料读取核对一致。`0006_descope_auth.sql` 新增认证表并扩展身份映射支持 Descope，没有重写先前已执行的迁移。

旧资料保留 Sites `user_id`。新 Descope 用户默认使用独立的 `descope:<subject>` 业务身份。不能把第一位新注册用户、同名用户或未经确认的邮箱自动设为旧资料主人。本人完成新站登录并确认目标账号后，才可在 `kitchen_identity_links` 添加经过核对的明确映射；未完成前旧资料不会自动出现在新账号中。

旧站没有登记的照片或动态，故没有可按数据库记录迁移的图片。这不表示旧 R2 中绝无孤立文件。此次不删除旧站、旧数据库或旧图片桶。

## 照片链路

1. 已登录浏览器向 `/api/upload` 申请一次性上传票据。
2. 浏览器将照片直接 PUT 至受约束的 Blob 临时路径，避开 Vercel Function 请求体大小限制。
3. 完成请求由服务端读取实际字节，检查签名、尺寸、类型与大小，再写入客户端无写权限的正式路径并登记所有权。
4. 日记引用正式图片 key；读取经过原有私密或社区权限检查。

仍限制 JPEG / PNG / WebP、5 MiB。票据有时限，完成操作使用租约与幂等状态，异常清理不能删除其他请求已登记的图片。签名 URL 和会话令牌不能写入日志。

## 验证与发布

```powershell
npm ci
node node_modules/typescript/bin/tsc --noEmit
node --test tests/*.test.mjs lib/calendar/calendar.test.mjs
npm run build
```

数据库测试使用真实 SQLite，覆盖完整迁移、旧冰箱升级、身份映射保留、冲突回滚和进程重启持久化。服务端测试仅在外部会话 SDK 边界提供显式测试会话，不依赖生产绕过开关。AI 流式、终止与推荐依据的现有断言继续保留。

提交迁移分支并推送 GitHub 后，从该提交的源码部署，使用 Vercel Linux 构建，不上传 Windows `.next` 预构建产物：

```powershell
vercel --prod --yes --scope joe7921s-projects
```

正式验收还要实际检查：邮箱收码与回调、刷新后会话、退出及写入拒绝、个人资料隔离、普通与占卜后菜谱的真实流式回复、终止请求、照片直传及私密读取。构建通过、测试通过或授权页可打开，只是阶段性证据。

保留前次可用 deployment 供回滚。回滚页面版本不会回滚数据库；本次迁移是新增认证表及约束兼容扩展，不在回滚时删除用户、会话、资料或图片。
