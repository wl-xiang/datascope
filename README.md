# DataScope

DataScope 是一个面向内网的**数据库数据预览与轻量编辑平台**：单个 Go 二进制（前端单文件内嵌 + SQLite 元数据库），部署零外部依赖；浏览器端提供多数据源浏览、分页/多列排序、三段式条件筛选、敏感列动态掩码/隐藏、批量编辑与删除、CSV 导出、用户与权限管理、审计日志等能力，并针对 **Chrome 84+** 做了构建与产物级兼容约束。

## 功能特性

- **多数据源**：MySQL 5.7/8.x、Apache Doris（MySQL 协议）、PostgreSQL 10+、Vastbase G100 / openGauss、Oracle 11g/12c+、达梦 DM8、SQL Server 2008/2012+、ClickHouse（只读）。
- **数据浏览**：连接/模式/表树（记忆展开与当前表）、侧边栏顶部唯一搜索框（跨连接搜表）、表别名与列别名（原始名并列展示）、分页与页码跳转、单列/Shift 多列排序、每页 20/50/100/200/500 条、列显隐与列宽记忆、用户级表默认排序、长文本截断点击查看全文。
- **三段式条件构建器**：按字段类型提供操作符（文本包含/前缀/后缀、数值 `>` `>=` `<` `<=` 与区间、日期/日期时间区间、布尔、为空/不为空，选项同时展示数学符号），本地校验与中文错误提示；支持多条件组合、条件标签、“恢复上次筛选”（不自动应用）。
- **敏感列保护**：通配符规则（schema/表/列，大小写不敏感）按顺序匹配，支持 `masked`（保留首尾字符的掩码）与 `hidden`（隐藏列），管理员始终可见原值；前端筛选与导出遵循同一规则。
- **数据编辑**：单单元格暂存、批量修改/删除、类型/长度/精度校验、设置 NULL、撤销、待提交抽屉、提交确认、基于原值的乐观锁冲突检测与回滚、未提交离开保护；写操作在事务中提交并记录审计。
- **CSV 导出**：UTF-8 BOM、CRLF、显示名列头、公式注入防护（`=` `+` `-` `@` Tab CR 前缀单引号）、掩码列导出掩码值、隐藏列不导出；可导出权限单独控制；支持保留当前筛选条件导出（筛选条件写入文件末尾注释行）。
- **管理与安全**：用户 CRUD/启用禁用/显示名/重置密码、登录失败锁定、会话 Cookie（HttpOnly/SameSite=Strict，HTTPS 下 Secure）、数据源密码 AES-256-GCM 加密存储、数据源连通性测试、按用户+数据源授权（四级粒度：连接 / Schema / 数据表 / 数据表的指定字段，只读/读写 + 可导出）、审计日志查询。
- **单文件前端**：Vite + React + TypeScript + Tailwind CSS 3.4，产物内联为单个 `web/dist/index.html`（无任何外链资源、无 `oklch()`），由 Go 二进制 `//go:embed` 内嵌。

## 快速开始

### 环境要求

- Go 1.26+（构建时 `CGO_ENABLED=0`，纯 Go SQLite 驱动，无需 C 编译器）
- Node.js 20+（仅构建前端时需要）

### 构建

```bash
make web      # 安装前端依赖并构建 web/dist/index.html，然后执行产物检查
make build    # 编译当前机器目标到 bin/datascope-<os>-<arch>
make release  # 前端构建 + 编译 + 严格产物检查（CI/发布使用）
make test     # go test ./... + 前端 vitest
make lint     # go vet + 前端 tsc 类型检查（如安装 golangci-lint 也会运行）
```

> 前端源码改动后必须先 `make web` 再 `make build`：`web/dist/index.html` 通过 `go:embed` 编译进二进制，只执行 `make build` 可能把旧 bundle 编进可执行文件。`make check-dist` 会检查产物是否过期、是否含外链或 `oklch()`。

### 运行

```bash
./bin/datascope-linux-amd64 init                 # 生成 config.json（自动生成 64 位 hex secret_key）
./bin/datascope-linux-amd64 serve                # 默认监听 0.0.0.0:9100，首次启动自动初始化管理员
```

首次启动（空元数据库）会创建内置管理员：**用户名 `admin`，初始密码 `admin@1234`**。登录后请立即修改密码。浏览器访问 `http://<主机>:9100/`。

也可以不执行 `init` 直接 `serve`：若 `./config.json` 不存在会自动生成默认配置。**`secret_key` 用于加密数据源连接密码，部署后请妥善备份；丢失或更换后已保存的连接密码将无法解密。**

### 命令行

```
datascope [serve] [--config <path>]       启动服务（默认 ./config.json）
datascope init [--config <path>] [--force] 生成配置文件
datascope migrate [--config <path>]       执行元数据库迁移
datascope version                         输出版本信息
```

## 构建矩阵与 CI

- `.github/workflows/ci.yml`：push main / PR 时执行 `go vet`、`go test ./...`、前端类型检查与 vitest、前端构建、`check-dist --strict`、amd64 编译。
- `.github/workflows/build.yml`：`workflow_dispatch` 选择 `linux-amd64` / `linux-arm64` / `all`（默认 `linux-arm64`），或推送 `v*` tag 时构建 `all`。`prepare` job 生成单文件前端并校验，`build` job 通过矩阵动态构建并打包 `datascope-<target>.tar.gz` 与 `.sha256` 上传 Artifact。
- 本机自检请只编译当前机器目标：`make web && make build`（Makefile 自动探测 `go env GOOS/GOARCH`）。

## 配置

参考 `config.example.json`（`secret_key` 留空仅作示例，生产请用 `datascope init` 生成）。关键字段：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `host` / `port` | `0.0.0.0` / `9100` | 监听地址与端口 |
| `data_dir` / `db_file` | `data` / `data/datascope.db` | 运行数据目录与 SQLite 元数据库路径 |
| `secret_key` | init 自动生成 | 数据源密码 AES-256-GCM 加密密钥（64 位 hex） |
| `display_timezone` | `Asia/Shanghai` | 带时区字段与快捷日期区间的展示时区 |
| `session_ttl_hours` | `12` | 登录会话有效期 |
| `query_timeout_seconds` | `30` | 元数据/数据查询/导出超时 |
| `max_page_size` | `500` | 单页最大行数 |
| `export_max_rows` | `100000` | 单次导出行数上限 |
| `batch_edit_max_cells` / `batch_delete_max_rows` | `500` / `200` | 单次提交修改单元格数 / 删除行数上限 |
| `datasource_pool_size` | `4` | 每个数据源连接池最大连接数 |
| `login_max_failures` / `login_lock_minutes` | `5` / `5` | 连续登录失败锁定阈值与锁定时长 |
| `mask_keep_prefix` / `mask_keep_suffix` | `3` / `4` | 掩码列保留的首/尾字符数（省略或 ≤0 时取默认值） |
| `tls` | `false` | 置 `true` 时会话 Cookie 强制 `Secure`（配合 HTTPS 反向代理） |

## 文档

- [部署指南](docs/deploy.md)：空白 Linux 10 分钟部署、systemd、Nginx TLS 反向代理、备份恢复
- [用户使用说明](docs/user-guide.md)
- [管理员手册](docs/admin-guide.md)
- [需求分析报告与项目执行计划](docs/DataScope-需求分析报告与项目执行计划.md)
- [E2E 测试说明](e2e/README.md)

## 目录结构

```
.
├── main.go                     # CLI 入口、配置加载、管理员初始化、HTTP 服务
├── internal/
│   ├── config/                 # 配置结构、默认值、读写与校验
│   ├── cryptox/                # bcrypt 密码、AES-256-GCM 加解密、随机令牌
│   ├── dbx/                    # 8 种数据库方言、连接池、元数据、值格式化、掩码/规则、CSV 防护
│   ├── errmap/                 # 数据库原始错误到中文提示的映射与脱敏
│   ├── store/                  # SQLite 元数据库访问与内嵌迁移
│   └── server/                 # HTTP 路由、认证、管理 API、浏览/编辑/导出/偏好 API
├── web/                        # 前端源码（Vite + React + TS + Tailwind），产物 web/dist/index.html
├── e2e/                        # Playwright 端到端测试与 PostgreSQL 种子脚本
├── docs/                       # 部署、用户、管理员文档与需求执行计划
│   └── DataScope-需求分析报告与项目执行计划.md  # 需求与验收基线
├── .github/workflows/          # CI 与跨平台构建工作流
├── Makefile                    # 开发、构建、检查、测试入口
└── config.example.json         # 配置示例
```

## 测试与验收

- **Go 单元测试**：`go test ./...`，覆盖 8 种方言 SQL 生成（分页/筛选/更新乐观锁/删除）、值类型映射与格式化、掩码与规则集、CSV 公式注入防护、AES-GCM 加解密、密码规则、配置加载/默认值、错误映射、SQLite 存储与级联/偏好/审计。
- **前端单元测试**：`cd web && npm run test`（vitest），覆盖单元格/数字格式化、日期校验与快捷区间、筛选校验/转换/条件标签等。
- **E2E 测试**：Playwright 共 9 个 spec（认证与锁定、管理后台、数据浏览/排序/筛选/导出、编辑/冲突/删除、权限/敏感列/只读、验收项 AC-02/06/09/11/12/16、用户批量导入与数据源参数引导、UI 体验与细粒度权限、表格交互增强），已在 PostgreSQL 15 + Chromium 1255 上全量通过（35 条用例）；步骤见 [e2e/README.md](e2e/README.md)。
- **Chrome 84 兼容性**：Vite `build.target` 为 `chrome84`；`check-dist` 静态扫描禁止 `oklch()`、外链资源、CSS `:is()/:where()/:has()`、`color-mix()`、JS 逻辑赋值、`replaceAll`、`Array.at`、`Object.hasOwn`、`structuredClone` 等。E2E 在 Chromium 1255 上验证了无外链请求与无控制台报错；未在真实 Chrome 84 浏览器上人工回归，上线前建议在目标内网终端进行一次冒烟验收。

### 数据库驱动验证范围

本次交付在真实环境完成了 PostgreSQL 15 的连接、元数据、查询、编辑与导出全链路 E2E；MySQL、Doris、Vastbase、Oracle、DM、SQL Server、ClickHouse 的方言 SQL 生成与类型/分页规则已由单元测试覆盖并实现连接逻辑，但未逐一在真实数据库实例上实测。上线前请在目标数据库版本上按“测试连接 → 浏览 → 筛选/排序 → 编辑（只读驱动除外）→ 导出”做一次回归。

## 已知边界

- ClickHouse 为只读数据源（不支持编辑/删除）。
- 无主键/唯一键的表以只读方式浏览，不支持编辑与删除。
- 默认排序为单字段（升/降序），多字段默认排序为后续规划。
- 仅支持单实例部署（SQLite 元数据库），不支持多副本共享元数据。
