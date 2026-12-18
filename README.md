# kemail

基于 Cloudflare Workers 的自托管临时邮箱。你可以用自己的域名生成收件地址，在管理台阅读邮件、提取验证码，也可以通过 API 自动取信、标记已读或删除邮件。

[首次部署](#首次部署) · [接口使用](#接口使用) · [管理与运维](#管理与运维) · [已有实例升级](#已有实例升级) · [本地开发](#本地开发) · [MIT 许可证](./LICENSE)

| 想做什么 | 部署后打开 |
| --- | --- |
| 收发邮件、搜索、管理标签和查看统计 | `/manage` 或 `/` |
| 查阅发号与取信示例 | `/api-docs` |
| 导入公开接口定义 | `/openapi.json` |
| 确认线上版本 | `/api/version` |

> **默认保留 3 天。** 定时任务会清理过期邮件，启用的清理规则还可能提前删除匹配项。接收正式邮件前，请在管理台的「邮件清理」中确认设置。

## 首次部署

准备一个已接入 Cloudflare 的域名、一个空的 D1 数据库和一个 KV 命名空间。本地推荐使用 Node.js 24 和 npm。项目已包含 Wrangler。

已有实例请直接看[升级说明](#已有实例升级)，避免覆盖本地配置或重复建表。

### 1. 安装依赖并配置 Worker

在仓库根目录执行以下命令。仅在尚无 `wrangler.toml` 时复制模板。

```bash
npm ci
npx wrangler login
cp -n wrangler.demo.toml wrangler.toml
```

编辑本地 `wrangler.toml`，保留[模板](./wrangler.demo.toml)中的绑定名。

| 配置 | 需要确认的内容 |
| --- | --- |
| `name` | 当前环境的 Worker 名称 |
| `DB` | 填入 D1 的 `database_name` 和 `database_id` |
| `CACHE` | 填入 KV 命名空间的 `id`，用于未授权请求限流及发信域名拒绝缓存 |
| `ASSETS` | 保留 `./public` 目录和三个管理页入口的 `run_worker_first` 设置 |
| `INBOX_PUSH` | 实时推送使用 Durable Object，保留 `InboxPush` 绑定及对应迁移 |
| `[triggers]` | 模板按 UTC 每小时整点执行邮件治理和域名同步 |

模板默认启用 `workers.dev`，方便首次验证。使用自定义域名或 Route 时，请核对实际对外提供服务的入口。

### 2. 初始化 D1

确认绑定的数据库为空后，在仓库根目录执行一次 [schema.sql](./schema.sql)。

```bash
npx wrangler d1 execute DB --remote --file=./schema.sql
```

也可以在 D1 控制台执行同一文件。初始化后有 14 张业务表、15 个显式索引和 2 个视图，包含 Duck 和 Resend 所需结构。新装无需再执行历史迁移。已有数据或初始化中断时，先按[已有实例升级](#已有实例升级)核对结构，避免重复建表。

### 3. 配置密钥

按用途选择角色。所有启用的 API 密钥必须互不相同，建议用密码管理器分别生成至少 32 字节的随机值。

| Secret | 用途 | 管理台权限 |
| --- | --- | --- |
| `READ_API_KEY` | 查询域名、普通邮箱发号、只读取信 | 查看收件箱和统计，不含原始 MIME |
| `CONSUME_API_KEY` | 可选，允许普通和 Duck 发号、取信、标记已读或删除 | 无 |
| `ADMIN_API_KEY` | 全部操作，包括读取已保存的原始 MIME | 可写，含域名池、Duck 别名、邮件清理和发信 |
| `CLOUDFLARE_API_TOKEN` | 从 Cloudflare 同步域名池，不使用同步时可省略 | 不用于登录 |
| `DUCK_ENCRYPTION_KEY` | 可选，保护 Duck 凭证 | 不用于登录 |
| `RESEND_ENCRYPTION_KEY` | 可选，保护 Resend 凭证 | 不用于登录 |

两项加密密钥分别使用独立的 32 字节随机值，编码为 64 个十六进制字符并妥善备份。

使用 [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) 交互式输入密钥值。只执行需要的命令。

```bash
npx wrangler secret put ADMIN_API_KEY
npx wrangler secret put READ_API_KEY
npx wrangler secret put CONSUME_API_KEY       # 自动化消费
npx wrangler secret put CLOUDFLARE_API_TOKEN  # 域名池同步及发信 DNS 配置
npx wrangler secret put DUCK_ENCRYPTION_KEY
npx wrangler secret put RESEND_ENCRYPTION_KEY
```

### 4. 检查并发布

先运行预检。它会构建管理台和接口文档，并执行 `wrangler deploy --dry-run`。

```bash
npm run verify:predeploy
```

确认目标账户、Worker 名称和资源绑定无误后，再正式发布。

```bash
npm run deploy
```

### 5. 接通收件路由并验证

1. 在 Cloudflare Email Routing 中，将目标地址或 catch-all 指向刚部署的 Worker。使用随机地址时，确保规则覆盖这些地址。
2. 打开 `/manage`，使用管理员密钥登录。首次使用空域名池时，配置好域名同步令牌，进入「域名池」并点击「同步 Cloudflare 域名」。
3. 选择状态为 `active` 的收件域名，点击「启用发放」，再用「快速发号」生成测试地址。
4. 向该地址发送一封测试邮件，在收件箱确认主题、收件地址和正文。使用 API 的客户端还可按下节示例读取同一封邮件。

**发号与收信分别配置。** 发号返回 `409 No issuable domains configured` 时，检查域名状态和发放开关。能发号但收不到信时，先核对 Email Routing 的目标地址和 Worker。

## 接口使用

业务接口使用 `Authorization: Bearer <API_KEY>`。完整请求与响应示例见 `/api-docs`。管理员也可在管理台「接口文档」切换到内部接口，或访问 `/api/admin/openapi`。

| 步骤 | 接口 | 说明 |
| --- | --- | --- |
| 查询可用域名（可选） | `GET /api/domains` | 无可用域名时返回空数组 |
| 生成地址 | `POST /api/mailboxes` | 每次返回一个地址，可指定一个或多个候选域名 |
| 读取邮件 | `POST /api/messages/next` | 默认只查未读邮件，未匹配时返回 `message: null` |

普通域名生成地址不会预留邮箱。请求体可留空或传 `{}`，此时从整个可发放域名池随机选一个域名。也可以用 `domain` 指定单个域名或非空候选数组。任一候选不可发放时返回 `409`。

```json
{ "domain": ["example.com", "example.net"] }
```

将示例域名换成 `GET /api/domains` 返回的域名。接口默认随机生成 10 位小写十六进制前缀，完整地址在 `mailbox.address` 中返回。

可选的 `pattern` 控制 `@` 左侧的格式。它可以和 `domain` 一起传，也可以单独传。

```json
{ "domain": ["example.com", "example.net"], "pattern": "ci-{hex:10}-{digit:3}" }
```

可能生成 `ci-a1b2c3d4e5-037@example.net`。固定片段可使用小写字母、数字、下划线和连字符。随机段支持 `{hex:n}`（小写十六进制）、`{digit:n}`（数字）和 `{lower:n}`（小写字母），其中 `n` 为 1–64 的整数，不带前导零。展开后最多 64 个字符，随机空间至少为 2⁴⁰。比如 `{digit:13}` 可用，`{digit:12}` 会返回 `400 Invalid pattern`。

普通邮箱使用 `address` 取信。Duck 别名需单独提交 `{"domain":"duck.com"}` 申请，并把返回的 `mailbox.address` 传给 `to`。遇到限流时检查业务错误码及 `Retry-After`。

收到测试邮件后，向 `POST /api/messages/next` 提交以下 JSON。`effect` 为 `none` 时保留邮件及其已读状态。

```json
{ "address": "a1b2c3d4e5@example.com", "effect": "none" }
```

要同时查询已读邮件，设置 `unread_only: false`。使用 `mark_read` 或 `delete` 需要消费或管理员密钥。只有管理员可以通过 `include_source: true` 请求原始 MIME。

<details>
<summary>取信筛选字段与响应内容</summary>

至少提供一个筛选条件。多个条件必须同时满足。

| 字段 | 匹配方式 |
| --- | --- |
| `address` | 精确匹配实际投递地址 |
| `to` / `from` | 按阅读器显示的地址匹配，收件人精确匹配，发件人按字面包含匹配 |
| `original_recipient` / `original_sender` | 精确匹配邮件头中的原始收发件地址 |
| `sender_contains` | 在记录的发件人字段中查找指定文本 |

返回的 `message` 包含摘要 `preview`、正文 `content.text` 和 `content.html`、原文 `content.source`，以及提取出的 `artifacts.codes`。原文受权限和大小限制。

</details>

## 管理与运维

### 收件箱与实时推送

管理台只在当前标签页的会话存储中保存登录密钥，刷新时重新验证。浏览器禁用存储时仍可手动登录。使用完毕请主动退出。

- 新邮件到达后，可见的收件箱会静默刷新。定时治理实际删除邮件后，会推送一次通知，收件箱按当前筛选条件重新加载第一页。
- 长连接在线时每 15 分钟补查一次，断开或未配置 `INBOX_PUSH` 时每 60 秒检查一次。
- HTML 正文在沙箱 iframe 中显示。远程图片默认拦截。在「系统 → 总设置」可选择自动加载 HTTPS 图片或优先显示纯文本，偏好仅保存在当前浏览器，同一浏览器的会话共用。阅读器内的切换仅对当前邮件临时生效。允许加载后浏览器会直接连接图片来源，可能泄露 IP 地址和阅读时间。支持 `data:` 图片，暂不解析 `cid:` 附件映射。

### 邮件清理与存储

在「邮件清理」中设置保留天数、启停自动清理或手动执行任务。按收件人、发件人或主题创建清理规则时，先预览匹配范围。Cron 决定执行时间，D1 保存治理设置。缺少治理设置表或规则表时，定时任务记录错误并跳过清理。

| 原始邮件大小 | 保存内容 |
| --- | --- |
| ≤ 120,000 字节 | 尝试解析正文并保存原始 MIME |
| > 120,000 字节且 ≤ 256 KiB | 尝试解析正文，不保存原始 MIME |
| > 256 KiB 且 ≤ 1 MiB | 仅保存基础信息和提示，跳过正文解析 |
| > 1 MiB | 停止继续读取，记录超限状态和基础信息 |

邮件保留期只适用于邮件表。统计、备份和平台日志的保留期限需分别确认。

<details>
<summary>环境隔离、密钥轮换与日志</summary>

- 开发、演示和生产分别使用独立的 Worker、D1、KV、Durable Object 命名空间、邮件路由和密钥。演示环境只使用合成邮件。
- 每个角色只有一个生效值。轮换前清点调用方，替换目标 Worker 的 Secret 后同步更新客户端并验证。怀疑泄露时立即替换，停用可选角色时移除对应 Secret。域名同步令牌还需在签发端撤销旧值。
- 密钥值不要写入命令参数、配置模板、截图或日志。Worker 应用错误日志仅保留操作名、错误类别和指定的方法或数量字段。排障时按时间和操作名关联指标，另外核对平台日志的访问权限与导出范围。

</details>

<details>
<summary>限流、资源用量与异常处置</summary>

未授权请求使用 KV 计数，阈值为 60。已授权的管理读取、普通读取、写入和分析请求分别为 200、180、60 和 30，使用 Worker 实例内存计数，不能作为全站配额。计数随获准请求续期 60 秒。触发限流时返回 `429` 和 `Retry-After`。

按套餐核对[边缘限流规则](https://developers.cloudflare.com/waf/rate-limiting-rules/)，结合正常峰值和预算设置告警。关注 Workers 请求量、CPU、429 和 5xx，D1 读写行数与容量，KV 操作量，以及 Durable Objects 请求量、连接和运行时长。

告警时核对时间段、最近发布和定时任务。必要时暂停异常任务或回退配置。指标恢复后，用测试地址验证收件、取信和推送，再逐步恢复任务。

</details>

### Duck 别名

打开「Duck 别名」，选择自动或指定账号生成别名。点击别名按收件人查信。「账号管理」可编辑每日额度（默认 30，UTC 日）和校验令牌。需先编辑停用才能移除。「管理别名」可停用和启用单个别名。「账号管理 → 生成日志」仅记录通过 Kemail 生成别名的请求，不涉及账号注册。未收到地址时避免重复提交。详细请求与响应见 `/api-docs` 和管理员接口文档。

发号仅使用个人 Duck 地址和发号令牌。管理员在 Duck 账号列表新增账号，校验令牌后按需启用并设置每日上限。消费或管理员密钥可向 `POST /api/mailboxes` 提交 `{"domain":"duck.com"}`，再用返回地址作为 `POST /api/messages/next` 的 `to` 参数。

使用 `Idempotency-Key` 发号时，每笔新申请使用新键。同一申请重试沿用原键。收到 `RESULT_UNKNOWN` 时，保留操作编号并在生成日志核实。未知结果占用申请当天额度，确认未生成后释放。自动发号优先选当天占用最少的可用账号，配额按 UTC 日计算。

发布前依次运行 `npm run build:manage` 和 `npm test`。在隔离环境使用专用账号复验真实发号、多别名投递、收件箱刷新以及邮件消费。

启用前配置 `DUCK_ENCRYPTION_KEY`。旧库请先核对[升级说明](#已有实例升级)。

自动发号遇到 Duck 明确拒绝时由服务端改选账号，沿用原申请编号，每笔最多尝试 8 个账号，自预占起有 40 秒可发送并等待上游结果。明确达到 Duck 上限的账号暂停到下一个 UTC 日，普通上游 429 暂停 60 秒。指定账号时只使用该账号。结果不明时停止换号。Duck 发号客户端建议等待 60 秒，传输失败后沿用原幂等键。显示的 Kemail 剩余额度仍按本地成功和预占计算。

### Resend 发信设置

在已有域名池的 D1 数据库上启用发信时，为 Worker 单独配置 Secret `RESEND_ENCRYPTION_KEY`（32 字节随机数，编码为 64 个十六进制字符）。妥善备份该密钥，更换或丢失后需要重新录入各账号的 API Key。

首次同步会自动启用已验证且归属明确的池内域名。旧库请先核对[升级说明](#已有实例升级)。

在「邮箱管理 → 发信设置」保存账号和有域名读取权限的 Key，编辑留空保留原 Key。打开页面、刷新及每小时任务会同步已启用账号。验证中的域名在页面内每 10 秒跟踪一次，最多 12 次。只有账号启用、域名池 active、Resend 已验证并允许发信、未暂停的绑定才能发送。重复登记保留原归属，无归属时先在 Resend 消除冲突。短暂故障保留上次结果并暂停新增绑定，明确拒绝访问时停用账号。单域名暂停跨刷新保留。移除账号只清理本地凭证与绑定，不删除远端域名。

选择目标账号后点击「配置并验证」，需要可管理域名的 Key 和目标区域有 DNS 编辑权限的 `CLOUDFLARE_API_TOKEN`。Resend 接受注册后才补齐发信 DNS 并提交验证。冲突记录和根域 MX 不覆盖。明确拒绝的免费公共域名按完整域名记入 CACHE KV（`resend:public-domain:` 前缀），跨账号标示且禁用，不影响收信。普通同步不会创建域名或写 DNS。免费团队参考额度包含待验证和池外域名，实际限制由 Resend 判定。

### 写邮件与已发送

完成发信设置后使用。管理员共用已发送记录。编辑器支持加粗、斜体、下划线、列表、引用和网页链接，粘贴时只保留文字。编辑内容只保留在当前页面，切换页面后可从顶部邮件标签继续编辑，关闭或刷新后无法恢复。点击发送时，控制台使用 `POST /api/admin/outbound`（`action=deliver`、`revision=0`）一次提交邮件。校验通过后才在 D1 记录发送尝试和正文。旧版草稿数据与 API 保留兼容，控制台不再创建或展示草稿。

只有明确操作「发送」按钮才会投递。在输入框按回车不会发信。选择已启用账号绑定的域名，填写发件地址、一个收件人、主题和正文。仅当原收件地址所属域名已启用发信时显示回复，回复锁定原收件地址并优先使用原信的 Reply-To，转发仅包含文本，不附带附件。Duck 别名不能作为自有发信域名，转发时需自行填写发件地址。

“已受理”表示 Resend 接受请求。打开待投递邮件的详情会自动查询一次最新状态，也可以手动刷新。若发送中断、状态未知或长时间显示发送中，请先在 Resend 核实，系统不会自动重复发送。

在「已发送」中可按主题、发件人和收件人搜索，按历史发件域名、投递状态及本地日期范围筛选。默认按记录时间倒序，每次加载 30 封。桌面端在右侧阅读，手机端点击邮件后查看。打开待投递邮件时仅查询当前邮件的状态。列表和详情显示最新已知状态，已送达表示对方服务器已接收。总设置中的列表密度、摘要行数和纯文本偏好同时作用于收件箱与已发送。

管理员使用 `GET /api/admin/outbound?folder=sent` 查询发送记录。可传 `q`、`from`、`to`、`domain`、`status`（pending、delivered、failed、unknown）、`sort`（asc、desc）、`start`（含）、`end`（不含）和 `limit`（1 至 100）。时间使用 ISO 8601。继续加载时沿用原筛选条件并将 `next_cursor` 作为 `cursor` 传入，与旧版 `offset` 二选一。附加 `view=domains` 可单独查询历史发件域名。

## 已有实例升级

升级前先备份数据并核对现有表结构。**不要在已有实例上重跑首次安装 SQL。**

### 邮件与治理升级

在实际绑定的 D1 上检查现有结构。构建和部署不会代为执行 SQL。

```sql
SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%';
PRAGMA table_xinfo(emails);
PRAGMA table_info(mail_daily_metrics);
PRAGMA table_info(duck_issue_accounts);
```

- 对照 [schema.sql](./schema.sql) 按依赖顺序补建缺失的表和索引。已有表缺列时只补缺失列，不重建表。邮件地址索引依赖 `original_sender`、`original_recipient` 和两个虚拟列。先按文件中的列定义使用 `ALTER TABLE emails ADD COLUMN` 添加 `recipient_key`，再添加 `recipient_domain`。
- 仅当统计表缺少删除计数时执行 `ALTER TABLE mail_daily_metrics ADD COLUMN deleted_total INTEGER NOT NULL DEFAULT 0;`。
- 邮件清理依赖 `mail_governance_settings` 和 `mail_cleanup_rules`。首次读取时自动创建默认设置，已有设置保留。
- 首次启用实时推送时，将模板中的 `INBOX_PUSH` 绑定和 `inbox-push-v1` 迁移追加到现有配置，保留历史迁移及三个管理入口的 `run_worker_first` 设置。
- 管理端使用 `/api/admin/messages` 及其子路由，分页信息从 `page_info` 读取。

### Duck 与发信升级

- 旧库缺少 Duck 表或索引时，从 [schema.sql](./schema.sql) 仅执行缺失对象的定义。已有账号表缺少限流字段时，执行一次 `ALTER TABLE duck_issue_accounts ADD COLUMN rate_limited_until TEXT;`。
- 已有 `managed_domains`、尚无发信表时，从 [001](migrations/001_resend.sql) 开始。已有账号与绑定表但缺少发件表时用 [002](migrations/002_outbound.sql) 创建发件表。发件表缺少 `html_body` 时执行 [003](migrations/003_html.sql)。
- 通过 `PRAGMA table_info(resend_accounts);` 核对快照字段。仅在完成 003 且尚未增加快照、暂停字段、同步锁和视图时执行 [004](migrations/004_resend_domain_sync.sql)。部分完成的库请先逐项对照完整结构，只补缺失项。
- 用 `SELECT sql FROM sqlite_schema WHERE name='resend_sendable';` 核对视图。使用 `JOIN managed_domains` 的旧版执行 [005](migrations/005_resend_sendable.sql)，已有 `EXISTS` 版本直接跳过。缺少视图时从完整结构按依赖顺序补建。
- 按编号依次执行尚未完成的步骤，每份仅一次。示例命令为 `npx wrangler d1 execute DB --remote --file=./migrations/005_resend_sendable.sql`。Wrangler 配置中的 `[[migrations]]` 仅用于 Durable Object。

## 本地开发

用 `.dev.vars` 或 `.env` 保存独立的开发密钥。在干净的工作目录中依次执行以下命令。测试会导入构建生成的内部 OpenAPI 文件，因此需要先构建。

```bash
npm ci
# 已配置 wrangler.toml 且本地 D1 为空时执行一次
npx wrangler d1 execute DB --local --file=./schema.sql
npm run build:manage
npm test
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 构建静态资源并启动本地 Worker |
| `npm run dev:client` | 启动 Vite 管理台开发服务，API 请求转发到本地 Worker |
| `npm run dev:scheduled` | 启动支持定时事件测试的本地 Worker |
| `npm test` | 运行类型检查、后端测试、路由与 OpenAPI 一致性检查、架构检查 |
| `npm run tail` | 查看已部署 Worker 的实时日志 |

### 代码目录

| 路径 | 职责 |
| --- | --- |
| [worker.js](./worker.js) 和 [worker/](./worker/) | HTTP、收信、定时任务、实时推送、域名管理、发信和统计 |
| [client/](./client/) | React、TypeScript 和 Vite 管理台 |
| [manage-src/](./manage-src/) | 独立的公开 API 文档页 |
| [specs/openapi.json](./specs/openapi.json) | 完整接口定义，构建时区分公开和管理端文档 |
| [scripts/build-manage-assets.mjs](./scripts/build-manage-assets.mjs) | 整合前端产物，生成文档、指纹资源和响应头 |

修改源文件后运行 `npm run build:manage`。`public/` 只存放生成的公开资源，`.generated/` 中的管理端 OpenAPI 由 Worker 打包并在鉴权后返回。HTML 内容安全策略在 [worker/shared/constants.js](./worker/shared/constants.js) 中统一定义。
