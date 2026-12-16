# kemail

基于 Cloudflare Workers 的自托管临时邮箱。你可以用自己的域名生成收件地址，在管理台阅读邮件、提取验证码，也可以通过 API 自动取信、标记已读或删除邮件。

[首次部署](#首次部署) · [接口使用](#接口使用) · [管理与运维](#管理与运维) · [已有实例升级](#已有实例升级) · [本地开发](#本地开发) · [MIT 许可证](./LICENSE)

| 想做什么 | 部署后打开 |
| --- | --- |
| 收信、搜索、管理标签和查看统计 | `/manage` 或 `/` |
| 查阅发号与取信示例 | `/api-docs` |
| 导入公开接口定义 | `/openapi.json` |
| 确认线上版本 | `/api/version` |

> **默认保留 3 天。** 定时任务会清理过期邮件，启用的清理规则还可能提前删除匹配项。接收正式邮件前，请在管理台的「邮件治理」中确认设置。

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
| `CACHE` | 填入 KV 命名空间的 `id`，用于未授权请求限流 |
| `ASSETS` | 保留 `./public` 目录和三个管理页入口的 `run_worker_first` 设置 |
| `INBOX_PUSH` | 实时推送使用 Durable Object，保留 `InboxPush` 绑定及对应迁移 |
| `[triggers]` | 模板按 UTC 每小时整点执行邮件治理和域名同步 |

模板默认启用 `workers.dev`，方便首次验证。使用自定义域名或 Route 时，请核对实际对外提供服务的入口。

### 2. 初始化 D1

在 Cloudflare 控制台打开 **与 `DB` 绑定的空数据库**，在 D1 控制台执行下方 SQL。完成后应有 8 张业务表。

<details>
<summary>展开全新安装 SQL（仅执行一次）</summary>

```sql
CREATE TABLE emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient TEXT NOT NULL,
  sender TEXT NOT NULL DEFAULT '',
  original_sender TEXT,
  original_recipient TEXT,
  subject TEXT NOT NULL DEFAULT '',
  preview_text TEXT NOT NULL DEFAULT '',
  text_body TEXT NOT NULL DEFAULT '',
  html_body TEXT NOT NULL DEFAULT '',
  raw_source TEXT NOT NULL DEFAULT '',
  headers_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  artifacts_json TEXT NOT NULL DEFAULT '{"codes":[]}',
  source_available INTEGER NOT NULL DEFAULT 0,
  source_truncated INTEGER NOT NULL DEFAULT 0,
  parse_status TEXT NOT NULL DEFAULT 'parsed',
  received_at TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_recipient ON emails (recipient);
CREATE INDEX idx_recipient_received_at ON emails (recipient, received_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_original_sender_received_at
ON emails (original_sender, received_at DESC, id DESC) WHERE original_sender IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_original_recipient_received_at
ON emails (original_recipient, received_at DESC, id DESC) WHERE original_recipient IS NOT NULL;
CREATE INDEX idx_received_at ON emails (received_at);
CREATE INDEX idx_is_read ON emails (is_read);
ALTER TABLE emails ADD COLUMN recipient_key TEXT GENERATED ALWAYS AS (
  lower(coalesce(nullif(trim(original_recipient), ''), trim(recipient)))
) VIRTUAL;
ALTER TABLE emails ADD COLUMN recipient_domain TEXT GENERATED ALWAYS AS (
  CASE WHEN instr(recipient_key, '@') > 1 THEN nullif(substr(recipient_key, instr(recipient_key, '@') + 1), '') END
) VIRTUAL;
CREATE INDEX idx_email_recipient_key ON emails(recipient_key, received_at DESC, id DESC);
CREATE INDEX idx_email_recipient_domain ON emails(recipient_domain, received_at DESC, id DESC);
CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
);
CREATE TABLE recipient_tags (
  recipient_key TEXT NOT NULL,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (recipient_key, tag_id)
) WITHOUT ROWID;
CREATE INDEX idx_recipient_tags_tag ON recipient_tags(tag_id, recipient_key);

CREATE TABLE managed_domains (
  zone_id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  zone_status TEXT,
  issuable_enabled INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT,
  sync_error TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_daily_metrics (
  day TEXT PRIMARY KEY,
  received_total INTEGER NOT NULL DEFAULT 0,
  deleted_total INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_sender_daily_metrics (
  day TEXT NOT NULL,
  sender TEXT NOT NULL,
  received_total INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (day, sender)
);

CREATE TABLE mail_governance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_enabled INTEGER NOT NULL DEFAULT 1,
  retention_days INTEGER NOT NULL DEFAULT 3,
  retention_last_run_at TEXT NOT NULL DEFAULT '',
  retention_last_deleted_count INTEGER NOT NULL DEFAULT 0,
  retention_last_error TEXT NOT NULL DEFAULT '',
  rules_last_run_at TEXT NOT NULL DEFAULT '',
  rules_last_deleted_count INTEGER NOT NULL DEFAULT 0,
  rules_last_rule_count INTEGER NOT NULL DEFAULT 0,
  rules_last_error TEXT NOT NULL DEFAULT '',
  scheduled_last_run_at TEXT NOT NULL DEFAULT '',
  scheduled_last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_cleanup_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  recipient TEXT NOT NULL DEFAULT '',
  sender_contains TEXT NOT NULL DEFAULT '',
  subject_contains TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  last_run_at TEXT NOT NULL DEFAULT '',
  last_match_count INTEGER NOT NULL DEFAULT 0,
  last_deleted_count INTEGER NOT NULL DEFAULT 0,
  total_deleted_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

</details>

### 3. 配置密钥

按用途选择角色。所有启用的 API 密钥必须互不相同，建议用密码管理器分别生成至少 32 字节的随机值。

| Secret | 用途 | 管理台权限 |
| --- | --- | --- |
| `READ_API_KEY` | 查询域名、普通邮箱发号、只读取信 | 查看收件箱和统计，不含原始 MIME |
| `CONSUME_API_KEY` | 可选，允许普通和 Duck 发号、取信、标记已读或删除 | 无 |
| `ADMIN_API_KEY` | 全部操作，包括读取已保存的原始 MIME | 可写，含域名池、Duck 邮箱和邮件治理 |
| `CLOUDFLARE_API_TOKEN` | 从 Cloudflare 同步域名池，不使用同步时可省略 | 不用于登录 |

使用 [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) 交互式输入密钥值。只执行需要的命令。

```bash
npx wrangler secret put ADMIN_API_KEY
npx wrangler secret put READ_API_KEY
npx wrangler secret put CONSUME_API_KEY       # 自动化消费
npx wrangler secret put CLOUDFLARE_API_TOKEN  # 域名池同步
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

业务接口使用 `Authorization: Bearer <API_KEY>`。完整请求与响应示例见 `/api-docs`。管理员也可在管理台「文档中心」切换到内部接口，或访问 `/api/admin/openapi`。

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
- HTML 正文在沙箱 iframe 中显示。远程图片默认拦截，手动允许后，浏览器会直接连接图片来源。支持 `data:` 图片，暂不解析 `cid:` 附件映射。

### 邮件治理与存储

在「邮件治理」中设置保留天数、启停自动清理或手动执行任务。按收件人、发件人或主题创建清理规则时，先预览匹配范围。Cron 决定执行时间，D1 保存治理设置。缺少治理设置表时，定时任务按默认的 3 天保留期清理。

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

## 已有实例升级

升级前先备份数据并核对现有表结构。**不要在已有实例上重跑首次安装 SQL。**

发布前，在实际绑定的 D1 上核对邮件索引和 Duck 字段。Duck 功能启用后才需要核对该字段。

```sql
SELECT name, sql FROM sqlite_schema
WHERE type = 'index' AND tbl_name = 'emails'
  AND name IN ('idx_received_at', 'idx_recipient_received_at');
PRAGMA table_info(duck_issue_accounts);
```

邮件索引缺失时按下方 SQL 补齐。Duck 账号表缺少 `rate_limited_until` 时，按 [Duck 邮箱升级说明](#duck-邮箱) 补列。构建及部署预检不会替目标库执行这些 SQL。

- 仅当 `mail_daily_metrics` 缺少 `deleted_total` 时，执行 `ALTER TABLE mail_daily_metrics ADD COLUMN deleted_total INTEGER NOT NULL DEFAULT 0;`。缺少索引或治理表时，按下方说明补齐。
- 首次启用**实时推送**时，将模板中的 `INBOX_PUSH` 绑定和 `inbox-push-v1` 迁移追加到现有配置，保留历史迁移及三个管理入口的 `run_worker_first` 设置。推送本身无需修改邮件表。
- 定时邮件清理需要先初始化治理表。治理设置表或清理规则表缺失时，定时任务会记录迁移提示并跳过邮件清理。
- 管理端脚本使用 `/api/admin/messages` 及其子路由。列表支持 `to`、`from`、`q`、`unread`、`tag_id`、`recipient_domain`、`sort` 和 `cursor`，分页信息从 `page_info` 读取。

<details>
<summary>展开补齐索引和治理表的 SQL（适用于已有 emails 表的实例）</summary>

先确认 `emails` 已有 `original_sender` 和 `original_recipient` 列。以下脚本只补充列出的索引、治理表和默认设置，无法给已存在的表补齐缺失列。

```sql
CREATE INDEX IF NOT EXISTS idx_received_at ON emails (received_at);
CREATE INDEX IF NOT EXISTS idx_recipient_received_at
ON emails (recipient, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_original_sender_received_at
ON emails (original_sender, received_at DESC, id DESC) WHERE original_sender IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_original_recipient_received_at
ON emails (original_recipient, received_at DESC, id DESC) WHERE original_recipient IS NOT NULL;

CREATE TABLE IF NOT EXISTS mail_governance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_enabled INTEGER NOT NULL DEFAULT 1,
  retention_days INTEGER NOT NULL DEFAULT 3,
  retention_last_run_at TEXT NOT NULL DEFAULT '',
  retention_last_deleted_count INTEGER NOT NULL DEFAULT 0,
  retention_last_error TEXT NOT NULL DEFAULT '',
  rules_last_run_at TEXT NOT NULL DEFAULT '',
  rules_last_deleted_count INTEGER NOT NULL DEFAULT 0,
  rules_last_rule_count INTEGER NOT NULL DEFAULT 0,
  rules_last_error TEXT NOT NULL DEFAULT '',
  scheduled_last_run_at TEXT NOT NULL DEFAULT '',
  scheduled_last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO mail_governance_settings (
  id,
  retention_enabled,
  retention_days,
  created_at,
  updated_at
) VALUES (1, 1, 3, datetime('now'), datetime('now'));

CREATE TABLE IF NOT EXISTS mail_cleanup_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  recipient TEXT NOT NULL DEFAULT '',
  sender_contains TEXT NOT NULL DEFAULT '',
  subject_contains TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  last_run_at TEXT NOT NULL DEFAULT '',
  last_match_count INTEGER NOT NULL DEFAULT 0,
  last_deleted_count INTEGER NOT NULL DEFAULT 0,
  total_deleted_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

</details>

## 本地开发

用 `.dev.vars` 或 `.env` 保存独立的开发密钥。在干净的工作目录中依次执行以下命令。测试会导入构建生成的内部 OpenAPI 文件，因此需要先构建。

```bash
npm ci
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
| [worker.js](./worker.js) 和 [worker/](./worker/) | HTTP、收信、定时任务、实时推送、域名管理和统计 |
| [client/](./client/) | React、TypeScript 和 Vite 管理台 |
| [manage-src/](./manage-src/) | 独立的公开 API 文档页 |
| [specs/openapi.json](./specs/openapi.json) | 完整接口定义，构建时区分公开和管理端文档 |
| [scripts/build-manage-assets.mjs](./scripts/build-manage-assets.mjs) | 整合前端产物，生成文档、指纹资源和响应头 |

修改源文件后运行 `npm run build:manage`。`public/` 只存放生成的公开资源，`.generated/` 中的管理端 OpenAPI 由 Worker 打包并在鉴权后返回。HTML 内容安全策略在 [worker/shared/constants.js](./worker/shared/constants.js) 中统一定义。

### Duck 邮箱

打开「Duck 邮箱」，选择自动或指定账号生成别名。点击别名按收件人查信。「账号管理」可编辑每日额度（默认 30，UTC 日）和校验令牌。需先编辑停用才能移除。「管理别名」可停用和启用单个别名。「账号管理 → 生成日志」仅记录通过 Kemail 生成别名的请求，不涉及账号注册。未收到地址时避免重复提交。详细请求与响应见 `/api-docs` 和管理员文档中心。

发号仅使用个人 Duck 地址和发号令牌。管理员在 Duck 账号列表新增账号，校验令牌后按需启用并设置每日上限。消费或管理员密钥可向 `POST /api/mailboxes` 提交 `{"domain":"duck.com"}`，再用返回地址作为 `POST /api/messages/next` 的 `to` 参数。

使用 `Idempotency-Key` 发号时，每笔新申请使用新键。同一申请重试沿用原键。收到 `RESULT_UNKNOWN` 时，保留操作编号并在生成日志核实。未知结果占用申请当天额度，确认未生成后释放。自动发号优先选当天占用最少的可用账号，配额按 UTC 日计算。

发布前运行 `npm test` 和 `npm run build:manage`。在隔离环境使用专用账号复验真实发号、多别名投递、收件箱刷新以及邮件消费。

首次启用 Duck 时，在目标 D1 执行下方 SQL，并配置 Worker Secret `DUCK_ENCRYPTION_KEY`（32 字节随机值的十六进制编码），并核对目标环境和生成资源。已安装旧版 Duck 的环境也需复核并补齐跨账号历史、待核对和账号统计索引，脚本使用 `IF NOT EXISTS`，可重复执行。部署命令只负责构建与部署。先在隔离环境验证发号及真实投递。

已有 Duck 库需在部署新版 Worker 前执行一次 `ALTER TABLE duck_issue_accounts ADD COLUMN rate_limited_until TEXT;`。先用 `PRAGMA table_info(duck_issue_accounts);` 检查，已有该列时跳过。

自动发号遇到 Duck 明确拒绝时由服务端改选账号，沿用原申请编号，每笔最多尝试 8 个账号，自预占起有 40 秒可发送并等待上游结果。明确达到 Duck 上限的账号暂停到下一个 UTC 日，普通上游 429 暂停 60 秒。指定账号时只使用该账号。结果不明时停止换号。Duck 发号客户端建议等待 60 秒，传输失败后沿用原幂等键。显示的 Kemail 剩余额度仍按本地成功和预占计算。

<details>
<summary>Duck D1 建表与索引 SQL</summary>

```sql
CREATE TABLE IF NOT EXISTS duck_issue_accounts (
  address TEXT PRIMARY KEY,
  credential TEXT,
  token_status TEXT NOT NULL CHECK (token_status IN ('missing','unchecked','valid','invalid')),
  checked_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  daily_limit INTEGER NOT NULL DEFAULT 30 CHECK (daily_limit >= 0),
  revision INTEGER NOT NULL DEFAULT 1,
  removed_at TEXT,
  rate_limited_until TEXT
);

CREATE TABLE IF NOT EXISTS duck_issuances (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES duck_issue_accounts(address),
  selection TEXT,
  request_id TEXT UNIQUE,
  day TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','unknown','unrecoverable','imported')),
  address TEXT UNIQUE,
  code TEXT,
  evidence_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS duck_issuances_quota ON duck_issuances(owner,day,status);
CREATE INDEX IF NOT EXISTS duck_issuances_history ON duck_issuances(owner,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS duck_issuances_recent ON duck_issuances(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS duck_issuances_review ON duck_issuances(created_at DESC,id DESC) WHERE status IN ('pending','unknown');
CREATE INDEX IF NOT EXISTS duck_issuances_owner_status ON duck_issuances(owner,status);
```

</details>
