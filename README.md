# kemail

`kemail` 是一个基于 Cloudflare Workers + D1 + KV 的临时邮箱 API，围绕 canonical-content-first 邮件契约提供收信存储、公开主链、管理后台、域名池管理，以及公开 OpenAPI / API 文档页。

仓库采用 [MIT](./LICENSE) 许可证。

## 功能特性

- 入站邮件接收与结构化存储
- 公开主链：发号 + 消费下一封邮件
- 内部消息列表、详情、原始 MIME 与收件地址标签及已读管理
- 管理后台与数据看板
- 邮件治理设置与广告邮件清理规则
- 域名池同步、启停和发号
- 公开 API 文档、OpenAPI 契约和运行时版本入口

## 技术栈

- Cloudflare Workers
- Cloudflare D1
- Cloudflare KV
- 原生 ESM JavaScript
- `mail-parser-wasm-worker` + `postal-mime`

## 项目结构

- `worker.js`：Cloudflare Worker 入口
- `worker/`：HTTP、收信、邮件查询、域名、治理与统计功能模块
- `worker/shared/` 与 `worker/mail/`：文本规范化、链接提取、URL 解包和日志脱敏
- `manage-src/app/`：管理台原生 ES 模块，按功能组织。模板和独立文档页仍位于 `manage-src/`
- `scripts/build-manage-assets.mjs`：构建本地 `public/` 静态产物
- [`specs/openapi.json`](./specs/openapi.json)：完整接口契约源
- [`wrangler.demo.toml`](./wrangler.demo.toml)：Wrangler 配置模板

说明：

- `public/` 是构建产物目录，使用 `npm run build:manage` 本地生成
- `wrangler.toml` 请基于 [`wrangler.demo.toml`](./wrangler.demo.toml) 在本地创建

## 环境要求

- Node.js 22+
- npm
- Wrangler CLI
- 一个已接入 Cloudflare 的域名

## 快速开始

### 1. 安装依赖

```bash
npm ci
```

### 2. 准备 Wrangler 配置

```bash
cp wrangler.demo.toml wrangler.toml
```

然后在本地 `wrangler.toml` 中替换以下配置：

- Worker 名称
- D1 数据库 ID
- KV Namespace ID
- 自定义域名或 Route 配置

推荐绑定名称：

- D1 binding：`DB`
- KV binding：`CACHE`
- Assets binding：`ASSETS`

### 3. 初始化 D1

全新安装可执行以下 SQL：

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
  artifacts_json TEXT NOT NULL DEFAULT '{"codes":[],"links":[]}',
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

如果当前实例需要补齐索引或治理表，可补跑以下 SQL：

```sql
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

#### 按收发件地址筛选

`from` 按阅读器显示的发件地址做字面包含匹配，`to` 精确匹配阅读器显示的收件地址。
API 用 `original_sender`、`original_recipient` 精确筛选邮件头中的原始地址。
`address` 仍匹配实际投递地址，`sender_contains` 仍在记录的发件地址中查找。

### 4. 配置 Secrets

```bash
npx wrangler secret put READ_API_KEY
npx wrangler secret put CONSUME_API_KEY  # 仅需要自动化消费时配置
npx wrangler secret put ADMIN_API_KEY
npx wrangler secret put CLOUDFLARE_API_TOKEN
```

变量说明：

- `READ_API_KEY`：查域名、发号、只读取信和后台只读
- `CONSUME_API_KEY`：可选，自动化发号和消费邮件
- `ADMIN_API_KEY`：管理、消费与原始 MIME
- `CLOUDFLARE_API_TOKEN`：域名池同步使用的 Cloudflare Token

如果暂时不用域名池同步，可以不配置 `CLOUDFLARE_API_TOKEN`。

## 常用命令

```bash
npm run dev
npm run dev:scheduled
npm run build:manage
npm run verify:predeploy
npm run deploy
npx wrangler login
npm install -g wrangler@latest
```

- `npm run dev`：本地开发
- `npm run dev:scheduled`：本地开发，并通过 `wrangler dev --test-scheduled` 测试 scheduled handler
- `npm run build:manage`：先检查 Alpine CSP 模板绑定，再生成本地 `public/` 静态产物
- 管理端 OpenAPI JSON 生成到 `.generated/`，由 Worker 打包并在管理员鉴权后返回；`public/` 只存放公开资源。直接使用 Wrangler 前也须先执行资源构建。
- HTML CSP 统一定义于 `worker/shared/constants.js`，构建出的 `_headers` 与 Worker 响应共用该策略。
- 邮件正文支持 HTTPS 外链图片和 `data:` 图片；外链由浏览器直接加载，不经 Worker 代理。`cid:` 内嵌附件图片尚未提供内容映射，仅放行协议不能使其显示。
- `npm run verify:predeploy`：构建 + `wrangler deploy --dry-run`
- `npm run deploy`：构建 + 正式部署

## 部署流程

建议按以下顺序部署：

1. 在本地创建并填写 `wrangler.toml`
2. 执行 D1 建表 SQL
3. 配置 `READ_API_KEY`、`ADMIN_API_KEY`、`CLOUDFLARE_API_TOKEN`，按需配置 `CONSUME_API_KEY`
4. 在 `wrangler.toml` 中配置 `[triggers] crons = [...]`
5. 运行 `npm run verify:predeploy`
6. 运行 `npm run deploy`
7. 在 Cloudflare Email Routing 中将目标地址或 catch-all 转发到该 Worker
8. 如需正式对外使用，再绑定自定义域名

说明：

- Cron Triggers 使用 UTC
- 建议继续把“多久触发一次 scheduled”留在 Wrangler 配置里管理
- “保留天数 / 广告清理规则 / 是否启用”等治理策略则由管理页和 D1 配置管理

## 文档与接口入口

- 公开 API 文档：`/api-docs`
- 公开 OpenAPI：`/openapi.json`
- 运行时版本检查：`/api/version`
- 管理员内部 OpenAPI：`/api/admin/openapi`

说明：

- 公开 `/api-docs` / `/openapi.json` 提供 `POST /api/mailboxes` 发号、`POST /api/messages/next` 取信，以及 `GET /api/domains` 域名查询
- 管理页现在内置“文档中心”视图；只读密钥可查看公开接口，管理员密钥可在公开/内部接口之间切换；这是当前后台查看文档的主入口
- 管理员登录后还可进入 `管理 -> 邮件治理`，配置旧邮件保留策略、广告邮件清理规则和手工执行治理任务
- 管理控制台与内部脚本改走 `/api/admin/messages*`、分析、域名池与治理接口；公开契约不再暴露旧的 latest/detail/source 链路
- `GET /api/version` 仍保留为运行时发布校验入口，但不再放入公开 OpenAPI 契约
- 更完整的请求与响应结构以 [`specs/openapi.json`](./specs/openapi.json) 和运行中的文档页为准

## 权限说明

- `READ_API_KEY` 可以查询域名、发号、以 `effect=none` 取信，以及在管理页查看列表、详情和分析。详情不含原始 MIME。
- `CONSUME_API_KEY` 可以查询域名、发号并通过 `next` 执行 `none`、`mark_read` 或 `delete`。仅用于公开自动化 API。
- `ADMIN_API_KEY` 可以使用所有操作，包括管理台写入、治理和访问原始 MIME。
- 三种密钥必须不同。升级前，将用旧 READ 密钥调用 `next` 标已读或删除的脚本切换到 CONSUME。后台写操作和原始 MIME 切换到管理员流程。
- 管理页支持只读密钥登录；默认会在当前标签页内保持登录状态，勾选“记住密钥”后可在当前浏览器本地自动恢复；只读会话不会展示域名池和治理入口

## 运行时行为

- `GET /api/domains` 返回当前可发放的域名，无可用域名时返回空数组
- `POST /api/mailboxes` 可无请求体随机发号，也可提交 JSON 指定 `local_part` 或 `domain`。地址不保留，自选地址可能重复并匹配已有邮件
- `POST /api/messages/next` 是公开消费入口；请求体可使用 `from`、`to`、`address`、`sender_contains`、`original_sender`、`original_recipient` 筛选下一封邮件，至少提供一个条件，多个条件取交集，使用 `effect = none | mark_read | delete` 控制消费动作，管理员可通过 `include_source=true` 返回原始 MIME
- 公开主链返回统一的 canonical message envelope：`preview + content{text,html,source} + artifacts{codes,links}`
- 管理控制台与内部脚本统一走 `/api/admin/messages*`，不再依赖 `/api/latest`、`/api/emails/{id}`、`?rich=1` 或 `/source` 这类隐藏升级链路
- 管理收件箱列表 `GET /api/admin/messages` 现使用 cursor 分页，响应分页元信息统一放在 `page_info`，不再保留旧的 `result_info` 兼容字段
- 管理收件箱的地址、关键词、仅未读、标签、收件域名与排序现统一走 `/api/admin/messages` 服务端查询参数：`to / from / q / unread / tag_id / recipient_domain / sort / cursor`
- `GET /api/version` 仅用于手工确认线上实例当前跑的是哪一版，不属于公开主链契约
- Workers KV 只承担未鉴权 API 的防刷限流
- 已鉴权请求按 admin-read / read / write / analysis 四类走 Worker 进程内限流，不再持续写入 Workers KV
- 地址命中查询和“下一封”选择依赖 `(recipient, received_at DESC, id DESC)` 索引，避免同时间戳邮件选择不稳定
- `scheduled()` 现在可同时承载两类治理动作：
  - 活表保留清理：按治理设置中的 `retention_enabled / retention_days` 执行，治理表缺失时回退到代码默认值
  - 广告邮件规则清理：按启用的 `mail_cleanup_rules` 批量删除命中邮件

### 现有生产库升级收件地址标签

同一收件地址共享标签，转发邮件使用阅读器显示的解析后地址。标签从空白开始。新 Worker 接管流量后，定时规则即可删除符合条件的原星标邮件，即使旧列仍存在。

1. 通过 D1 控制台逐条运行 `scripts/sql/recipient-tags-precheck.sql` 的只读语句，核对库结构、星标数和各启用规则新增可命中的邮件数。记录 Worker 版本和 D1 Time Travel 书签。
2. 执行 `npx wrangler d1 execute DB --remote --file scripts/sql/recipient-tags-add.sql`，确认新列、索引和空标签表。该脚本只用于旧库。
3. 在同一发布窗口部署新 Worker，核对正常收信、取信、管理列表和标签。确认旧版本已退出流量后，执行 `npx wrangler d1 execute DB --remote --file scripts/sql/recipient-tags-drop-star.sql` 删除旧列。两份脚本分别执行。
4. 检查旧列与索引已移除。若删列后考虑按书签恢复，先确认是否会覆盖切换后写入的数据。

### 收件箱实时推送

本地或测试环境可参考 `wrangler.demo.toml` 启用 `INBOX_PUSH`。实际发布配置也需启用该绑定和迁移，并保留三个管理页入口的 `run_worker_first` 配置，以便 Worker 为页面生成同源 WebSocket CSP。已有环境应将 `inbox-push-v1` 追加到已有 Wrangler 迁移记录。邮件表无需迁移。

可见收件箱在收到新邮件通知后静默刷新。长连接在线时每 15 分钟补查，断开或未配置绑定时每 60 秒检查一次。生产发布前在账户控制台查看 Workers、Durable Objects 和 D1 的免费额度剩余情况。
