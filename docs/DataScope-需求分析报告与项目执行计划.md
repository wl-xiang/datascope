# DataScope（暂定名）需求分析报告与项目执行计划

| 项目 | 内容 |
|---|---|
| 文档版本 | v1.4 |
| 编制日期 | 2026-12-31 |
| 文档状态 | 需求已对齐，待评审冻结 |
| 产品代号 | DataScope（暂定，可替换） |
| 目标读者 | 项目负责人、后端/前端开发、测试、后续接手的开发 Agent |

**变更记录**

| 版本 | 日期 | 变更内容 |
|---|---|---|
| v1.0 | 2026-12-31 | 初版：需求对齐、架构、功能规格、WBS 与排期 |
| v1.1 | 2026-12-31 | 追加：多连接侧边栏切换、三段式条件构建器与中文错误提示、用户级表默认排序（持久化 SQLite）；同步更新数据模型、API、WBS 与验收标准 |
| v1.2 | 2026-12-31 | 深度评审修订：修正编号重复、风险编号重复、build.yml 矩阵过滤缺陷、验收标准写用例遗漏；统一时区/权限返回码口径；补充系统表隐藏、大数值精度、并发查询限制、优雅关闭、Oracle SID/服务名、导出列范围、Chrome 84 测试可行性等条目 |
| v1.3 | 2026-12-31 | 评审决策落地：表/字段注释自动显示与管理员别名；数据源级敏感列规则（隐藏/掩码，服务端生效）；独立导出权限；筛选条件"记住但不自动应用"；同步更新数据模型、权限模型、API、WBS 与验收标准 |
| v1.4 | 2026-12-31 | Makefile 需求细化：10.1 扩展为设计原则、变量约定、目标清单、`check-dist` 规格与实现注意，新增附录 D 参考实现；补充 AC-18 Makefile 验收；修正 CSP 规则以支持单文件内联脚本（sha256 白名单）；Go 版本改为随驱动锁定 |

---

## 0. 文档说明

### 0.1 目的

本文档把口述需求转化为可开发、可测试、可验收的规格，并给出分工与排期。文档会尽量把边界情况、方言差异和待实测项写清楚，让实际开发的同事和 Agent 少踩坑。

### 0.2 需求对齐记录

以下 11 项在编制过程中已与需求方确认，作为范围基线：

| 编号 | 问题 | 结论 | 对范围的影响 |
|---|---|---|---|
| Q1 | 写权限范围 | 支持编辑行/单元格、删除行；**不支持新增行** | 编辑模块只做 UPDATE + DELETE；无主键表自动降级为只读 |
| Q2 | SQL 查询控制台 | **不需要**，目标用户无 SQL 背景，只会看表格和用筛选 | 不做任意 SQL 执行；查询全部由服务端按元数据白名单拼接 |
| Q3 | 结果导出 | 支持 **CSV 导出** | 不引入 xlsx 依赖；导出走服务端流式生成 |
| Q4 | 交付形态 | **仅单二进制** | build.yml 只产出 linux-amd64 / linux-arm64 二进制包，不做 Docker 镜像 |
| Q5 | 多连接切换 | 左侧侧边栏列出当前用户全部已授权连接，可直接切换 | 工作台采用"侧边栏 + 主区"布局；侧边栏显示连接名称、读写标识与表树，并记忆用户的展开与选择状态 |
| Q6 | 筛选能力 | 支持单条件与多条件；条件采用"字段名 + 条件下拉 + 查询值"三段式输入；查询报错需中文友好提示 | 工具栏提供条件构建器；错误在固定提示区展示，严重错误用模态框；驱动错误映射为中文说明 |
| Q7 | 默认排序 | 用户可对某张表设置默认排序字段与升/降序，每次打开按该规则呈现，配置持久化到 SQLite | 新增 `table_preferences` 表与偏好 API；打开表时优先应用用户默认排序 |
| Q8 | 表/字段中文显示名 | 自动读取数据库中的表/列注释作为次要标签；管理员可为表与字段配置中文别名 | 新增 `labels` 表与显示名管理页签；列头显示优先级：别名 > 注释 > 原始名 |
| Q9 | 敏感列保护 | 管理员按数据源配置敏感列规则（隐藏 / 掩码），对普通用户生效，管理员可见原值 | 新增 `column_rules` 表；脱敏在服务端完成，隐藏/掩码列不可筛选、排序、编辑，导出按规则处理 |
| Q10 | 导出权限 | 导出作为独立权限，权限矩阵在"无 / 只读 / 读写"之外增加"可导出"勾选 | `datasource_perms` 增加 `can_export`；管理员隐含可导出 |
| Q11 | 筛选条件记忆 | 记住每张表上次生效的筛选条件，但打开时不自动应用，提供"恢复上次筛选"按钮 | `table_preferences` 增加 `last_filters`；避免用户误以为数据变少 |

### 0.3 默认假设

以下事项未逐项确认，按行业惯例默认采纳；评审时如有异议可直接修改对应条目，不影响整体结构。

| 编号 | 假设 | 说明 |
|---|---|---|
| A1 | 不开放用户自注册 | 账号只能由管理员创建；管理员可重置密码、启用/禁用用户 |
| A2 | 内置管理员 `admin / admin@1234`，首次登录提示修改密码但不强制 | 避免客户现场忘记改密导致"进不去"的争议；二期可改为强制 |
| A3 | 写权限粒度到"数据源"级，不下沉到表级 | 表级权限作为二期候选 |
| A4 | 无主键的表一律只读 | 无法安全定位行，UPDATE/DELETE 均不开放 |
| A5 | 删除行需二次确认，支持多选批量删除，单批上限 200 行 | 防误操作；上限可在 config 中调整 |
| A6 | 连接密码使用 AES-256-GCM 加密后存入 SQLite，密钥由 config.json 的 `secret_key` 派生 | 防 SQLite 文件泄露；不防主机整体泄露，属于折中方案 |
| A7 | 普通用户只能看到连接名称，看不到主机、端口、账号 | 这是产品的核心安全承诺，API 层必须脱敏 |
| A8 | 单实例部署，不做高可用、不做多租户 | 内网工具定位 |
| A9 | 界面语言中文；i18n 字典预留 | 前端按 key 组织文案，但不做英文版 |
| A10 | 同一编辑批次在"单个数据源"内使用单事务，任一语句失败则整批回滚 | 语义清晰：要么全部成功，要么全部不变；失败项保留在前端供修正重提 |
| A11 | ClickHouse 首期只读 | 其 UPDATE/DELETE 为异步 mutation，语义与关系库差异过大 |
| A12 | 导出默认上限 100,000 行 | 可在 config 中调整 |
| A13 | 条件构建器多行之间默认 AND 组合；OR 分组与嵌套条件放二期 | 若首期必须支持 OR，WBS 需增加约 1.5 人日 |
| A14 | 默认排序为单字段 + 升/降序；多字段默认排序放二期 | 字段失效时回退自然顺序并提示 |
| A15 | 侧边栏状态（当前连接、展开状态、折叠状态）按用户记忆，存 SQLite | 换浏览器或重新登录后恢复 |
| A16 | 敏感列规则是数据源级配置，不按用户区分：管理员始终可见原值，其他用户按规则隐藏或掩码 | 掩码规则：保留前 3 位与后 4 位，中间以 `*` 填充；长度不足 8 位时全部以 `*` 显示；按用户精细到列的可见性放二期 |
| A17 | 别名与注释只是显示层替换，不改变查询中的真实标识符；同一别名在表内可重复但界面会同时显示原始名以便区分 | 避免别名冲突导致歧义 |

---

## 1. 项目概述

### 1.1 背景与问题

需求方持有若干样例数据库，希望客户能读到其中的数据，但不方便把数据库地址、账号等连接信息暴露给客户；同时客户大多没有 SQL 背景，只能通过"看表格、点筛选"的方式使用数据。

现有方式（直连数据库、导出 Excel、截图）存在三个问题：

1. 连接信息一旦给出就不可控，存在误操作和泄露风险；
2. 客户缺少数据库客户端工具和 SQL 能力，无法自助取数；
3. 无法按人控制"能看哪些库、能不能改"。

### 1.2 产品定位

一个**面向非技术用户、单二进制离线部署的数据库数据预览与轻量编辑平台**：管理员配置连接并分配权限，普通用户登录后以表格方式浏览、筛选、排序、分页查看授权数据，具备写权限的用户可以编辑单元格和删除行，所有变更统一提交并留痕。

### 1.3 项目目标

| 目标 | 衡量方式 |
|---|---|
| 连接信息零暴露 | 普通用户侧任何 API 响应和页面均不含主机、端口、账号、密码 |
| 多数据库开箱即用 | 必选 7 种数据库全部内置纯 Go 驱动，无需安装任何客户端库 |
| 非技术用户可用 | 不输入任何 SQL 即可完成浏览、筛选、排序、分页、导出 |
| 离线部署 | 运行期零外网请求，前端资源全部内联在单个 HTML 内并嵌入二进制 |
| 低版本浏览器兼容 | Chrome 84 及以上完整渲染所有样式与组件 |
| 变更可控可追溯 | 编辑与删除均经权限校验、事务提交、审计留痕 |

### 1.4 范围

**范围内（首期）**

- 账号密码登录、服务端会话、登录失败限流
- 用户管理（管理员）：创建、编辑、禁用、重置密码
- 数据源管理（管理员）：结构化配置、测试连接、启用/禁用
- 权限管理（管理员）：用户 × 数据源的可见范围与读/写权限
- 数据浏览：侧边栏切换授权连接 → 模式/表 → 表数据；分页、单列/多列排序、限制条数、单条件/多条件（三段式）筛选、列显隐、用户级默认排序、"恢复上次筛选"
- 表与字段显示名：自动读取数据库注释；管理员可配置中文别名
- 敏感列保护：按数据源配置隐藏 / 掩码规则，服务端生效
- 数据编辑：单元格编辑、删除行、批量提交、结果反馈
- CSV 导出（按当前筛选条件；需单独授予"可导出"权限）
- 审计日志
- 系统配置：`config.json`、`init` 子命令、默认监听 `0.0.0.0:9100`
- 构建发布：Makefile、GitHub Actions `build.yml`
- 文档：部署说明、用户使用说明

**范围外（首期不做，见第 14 章）**

- 新增行、SQL 控制台、Excel 导出、Docker 镜像、表级/行级权限、OR 条件组合、多租户、高可用、用户自注册、图表与看板

### 1.5 硬约束

| 类别 | 约束 |
|---|---|
| 后端 | Go，`CGO_ENABLED=0`，所有数据库驱动必须为纯 Go 实现，全部编译进单一可执行文件 |
| 元数据存储 | SQLite，文件位于工作目录下；纯 Go 驱动（`modernc.org/sqlite`），不得依赖 CGO |
| 前端 | TypeScript + React + shadcn/ui 组件化开发；构建产物为单个 `index.html`（JS/CSS/图标全部内联），通过 `go:embed` 嵌入并由 Go 转发 |
| 浏览器 | Chrome 84 及以上：不得使用 Chrome 84 之后才支持的 CSS/JS 特性，构建 target 必须显式指定为 `chrome84` |
| 网络 | 运行期零外网请求：不加载 CDN、不引用在线字体、不请求外部图标 |
| 视觉 | 简洁、高级、现代；深色模式；毛玻璃半透明；统一嵌套圆角与间距体系 |
| 部署 | 单二进制；首次运行自动生成 `config.json`，或通过 `init` 子命令显式生成；默认监听 `0.0.0.0:9100` |
| 构建 | GitHub Actions `build.yml`，输入参数 `target`，可选值 `linux-amd64 \| linux-arm64 \| all`，默认 `linux-arm64` |

---

## 2. 术语与角色

| 术语 | 定义 |
|---|---|
| 数据源（Connection） | 管理员配置的一条数据库连接，包含驱动类型、主机、端口、库名、账号、密码及驱动参数 |
| 可见范围 | 某用户能看到哪些数据源；由权限矩阵中是否存在该用户与该数据源的授权记录决定 |
| 读权限（read） | 可浏览该数据源下所有模式/表的数据，可筛选、排序、分页；导出需额外授予"可导出" |
| 写权限（write） | 在读权限基础上，可编辑单元格、删除行；导出仍需单独授予 |
| 可导出（can_export） | 独立于读/写的附加授权，允许把当前筛选结果导出为 CSV；管理员隐含拥有 |
| 别名（Label） | 管理员为表或字段配置的中文显示名，只影响显示，不改变查询中的真实标识符 |
| 敏感列规则（Column Rule） | 按数据源配置的列级保护规则：隐藏（不出现在普通用户的任何数据中）或掩码（部分遮盖显示）；管理员可见原值 |
| 模式（Schema） | 数据库内的命名空间：MySQL/Doris 的 database、PostgreSQL/Vastbase 的 schema、Oracle/达梦 的 user/schema、SQL Server 的 schema、ClickHouse 的 database |
| 编辑批次 | 用户在前端累积的若干单元格修改与行删除，点击"提交"后一次性发送到后端 |
| 方言（Dialect） | 针对不同数据库的分页、标识符引用、占位符、元数据查询差异的封装 |

| 角色 | 能做什么 | 不能做什么 |
|---|---|---|
| 管理员（admin） | 管理用户、数据源、权限；查看审计日志；隐含拥有所有数据源的读写权限 | 不能查看明文连接密码（编辑时留空表示不修改） |
| 普通用户（user） | 查看被授权的数据源并按权限浏览/编辑 | 看不到未授权的数据源；看不到任何连接信息；无法访问管理接口 |

---

## 3. 总体架构与技术选型

### 3.1 架构总览

```
┌────────────────────────────────────────────────────────────────────┐
│  浏览器（Chrome 84+）                                                │
│  React 18 + TypeScript + shadcn/ui  →  单文件 index.html            │
│  登录页 │ 工作台（连接/表列表、数据表格、编辑队列） │ 管理后台        │
└─────────────────────────────────┬──────────────────────────────────┘
                                  │ HTTP，Cookie 会话（HttpOnly / SameSite）
┌─────────────────────────────────▼──────────────────────────────────┐
│  Go 单二进制（CGO_ENABLED=0，go:embed 前端）                         │
│  ┌───────────────┐  ┌────────────────────┐  ┌────────────────────┐  │
│  │ HTTP 路由      │  │ 认证 / 权限中间件    │  │ 审计日志 / 结构化日志│  │
│  └───────┬───────┘  └─────────┬──────────┘  └────────────────────┘  │
│  ┌───────▼──────────────────▼──────────────────────────────────┐   │
│  │ 业务服务层：用户 / 数据源 / 权限 / 浏览查询 / 编辑提交 / 导出  │   │
│  └───────┬───────────────────────────────────────┬────────────┘   │
│  ┌───────▼──────────────┐          ┌─────────────▼─────────────┐   │
│  │ 元数据存储             │          │ 数据访问层                 │   │
│  │ SQLite（纯 Go 驱动）   │          │ 方言接口 + 8 种纯 Go 驱动   │   │
│  │ users / datasources / │          │ mysql pgx go-ora dm       │   │
│  │ perms / audit / session│          │ openGauss-pq mssql clickhouse│  │
│  └──────────────────────┘          └─────────────┬─────────────┘   │
└─────────────────────────────────────────────────┼───────────────────┘
                                                  │ 各数据库原生协议
        ┌──────────┬──────────┬──────────┬────────┼────────┬──────────┐
     MySQL/Doris  PostgreSQL  Vastbase  Oracle 11g/12c+   DM8   SQL Server  ClickHouse
```

### 3.2 技术栈清单

| 层 | 选型 | 版本约束 / 说明 |
|---|---|---|
| 语言 | Go | `go.mod` 的 `go` / `toolchain` 指令在 WP-B1 锁定驱动版本时确定（go-mssqldb 当前版本要求 Go 1.25+），开发机通过 `GOTOOLCHAIN=auto` 自动获取工具链；`CGO_ENABLED=0` |
| 元数据存储 | `modernc.org/sqlite` | 纯 Go，无 CGO；迁移脚本嵌入二进制，启动时自动执行 |
| Web 框架 | 标准库 `net/http`（Go 1.22+ 方法路由模式，如 `GET /api/me`） | 不引入第三方路由框架，减少依赖与 vendor 体积；中间件用函数式包装 |
| 会话 | 服务端会话表 + HttpOnly Cookie | 可主动失效；不用 JWT（无需跨服务） |
| 密码哈希 | `golang.org/x/crypto/bcrypt` | cost 12 |
| 连接密码加密 | `crypto/aes` + `crypto/cipher`（AES-256-GCM） | 密钥 = SHA-256(`secret_key`) |
| 数据库驱动 | 见 3.4 | 全部纯 Go |
| 前端框架 | React 18.3 + TypeScript 5.x | 不用 React 19，避免 Radix 旧版本兼容风险 |
| 构建工具 | Vite 5 + `vite-plugin-singlefile` | `build.target: ['chrome84']`；关闭代码分割，全部内联 |
| UI 组件 | shadcn/ui + Radix primitives + lucide-react | 锁定版本；图标随 bundle 内联 |
| 样式 | **Tailwind CSS 3.4.x**（禁止 v4） | v4 默认 `oklch()` 与 `@property`，Chrome 84 不支持 |
| 表格 | 自研轻量表格组件（分页 ≤ 500 行/页，不做虚拟滚动） | 避免重型网格库带来的兼容与体积问题 |
| 日期组件 | shadcn `DatePicker`（react-day-picker v8） | 锁定版本 |
| 状态管理 | TanStack Query + Zustand（仅编辑队列与 UI 状态） | 服务端状态与本地状态分离 |
| 测试（后端） | `go test` + `testcontainers-go`（可选，本地有 Docker 时） | 方言单测用 SQL 构建断言，不依赖真实库 |
| 测试（前端） | Vitest + Playwright（Chromium 84 兼容模式） | Playwright 本机 chromium 版本固定 |
| CI | GitHub Actions：`build.yml`、`ci.yml`（lint + test + 构建自检） | 见第 10 章 |

### 3.3 关键技术决策与依据

| 决策 | 依据 | 代价 / 注意 |
|---|---|---|
| 全部使用纯 Go 驱动，`CGO_ENABLED=0` | 需要交叉编译 linux-arm64 / linux-amd64，且客户机器不能安装 Oracle 客户端、ODBC 等 | 达梦、Oracle 纯 Go 驱动需实测（见第 12 章） |
| 元数据用 `modernc.org/sqlite` 而非 `mattn/go-sqlite3` | 后者依赖 CGO，会破坏交叉编译 | 前者性能略低，但本项目写入量极小，可忽略 |
| 前端单文件内联 + `go:embed` | 离线部署、零外链、单一二进制 | 必须关闭动态 import 与代码分割；任何 `import()` 动态加载都会破坏单文件 |
| 服务端会话而非 JWT | 单实例部署，会话可撤销更安全；避免 JWT 无法主动失效 | 每个请求查一次 SQLite，可加内存缓存 |
| 查询全部由服务端按元数据白名单拼接，不执行用户 SQL | 目标用户不会 SQL；同时从根上消除 SQL 注入面 | 筛选能力受限于预定义组件 |
| PostgreSQL 用 `pgx`，Vastbase 用 `openGauss-connector-go-pq` | 两者注册的驱动名不同（`pgx` vs `postgres`），不会冲突；若引入 `lib/pq` 会与 openGauss 驱动重名 panic | 代码中禁止直接 `import _ "github.com/lib/pq"` |
| Tailwind 3.4 而非 v4 | v4 默认使用 `oklch()` 色彩空间与 `@property`，Chrome 84 不支持；shadcn 新模板默认 v4，需手动降级到 v3 版模板 | 颜色变量统一使用 HSL/RGB |
| 自研轻量表格 | 每页最多 500 行，不需要虚拟滚动；重型表格库（AG Grid 等）体积大且兼容风险高 | 列宽拖动、冻结列等能力需自行实现（列为 P1） |
| ClickHouse 首期只读 | 其 UPDATE/DELETE 是异步 mutation，与关系库同步事务语义不同，非技术用户难以理解"提交成功但没变" | 写能力留待二期 |

### 3.4 数据库驱动矩阵

| 数据库 | 优先级 | Go 驱动（纯 Go） | 驱动注册名 | 关键说明 |
|---|---|---|---|---|
| MySQL 5.7 / 8.x | P0 必选 | `github.com/go-sql-driver/mysql` | `mysql` | DSN 需 `parseTime=true&charset=utf8mb4&loc=Local`；8.x 认证插件 `caching_sha2_password` 已支持 |
| Apache Doris | P0 必选 | 同上（MySQL 协议） | `mysql` | 读取与 MySQL 一致；**UPDATE 仅 Unique Key 模型表支持，DELETE 性能差**，写能力需实测并按表模型提示 |
| PostgreSQL 10+ | P0 必选 | `github.com/jackc/pgx/v5/stdlib` | `pgx` | 建议开启简单协议避免预编译缓存问题；schema 用 `information_schema` |
| Vastbase G100 | P0 必选 | `gitee.com/opengauss/openGauss-connector-go-pq` | `postgres` | lib/pq 分支，支持 SHA256 认证；备选 `github.com/HuaweiCloudDeveloper/gaussdb-go`（pgx 分支） |
| Oracle 11g | P0 必选 | `github.com/sijms/go-ora/v2` | `oracle` | 官方声明支持 Oracle 10.2+；11g 认证协商与 `ZHS16GBK` 字符集需实测 |
| Oracle 12c / 18c / 19c / 21c / 23ai | P0 必选 | 同上 | `oracle` | 12c+ 可用 `OFFSET … FETCH` 分页；避免 v2.8.8 / v2.8.9（社区反馈存在缺陷） |
| 达梦 DM8 | P0 必选 | `gitee.com/chunanyong/dm`（官方驱动同步镜像） | `dm` | 需 DM ≥ 8.1.1.126；注意 `CASE_SENSITIVE` 参数与含特殊字符密码的 URL 编码 |
| SQL Server 2012+ | P1 加分 | `github.com/microsoft/go-mssqldb` | `sqlserver` | 2012+ 用 `OFFSET/FETCH`；`encrypt=false` 作为默认可选项 |
| SQL Server 2005–2008 R2（Legacy） | P1 加分 | 同上 | `sqlserver` | 2008 需 SP2/SP3+CU3 并关闭加密登录规避 TLS 问题；分页改用 `ROW_NUMBER()` 子查询 |
| ClickHouse | P1 加分 | `github.com/ClickHouse/clickhouse-go/v2` | `clickhouse` | 优先 HTTP 接口（纯 Go，便于离线与代理）；首期只读 |

驱动统一通过 `sql.OpenDB(connector)` 或 `sql.Open(注册名, dsn)` 创建连接池；每个数据源独立连接池（`MaxOpenConns` 默认 4，可配置），空闲 10 分钟自动回收。

### 3.5 方言抽象层

所有数据库差异收敛在一个接口后面，业务层不感知具体数据库：

```go
type Dialect interface {
    // SQL 构造
    Placeholder(idx int) string                 // ?, $1, :1, @p1
    QuoteIdentifier(id string) string           // `x`, "x", [x]
    BuildPageQuery(q PageQuery) (string, []any)  // 分页 + 排序 + 筛选
    BuildUpdate(tbl TableRef, pk map[string]any, changes map[string]Value, original map[string]Value) (string, []any)
    BuildDelete(tbl TableRef, pk map[string]any) (string, []any)

    // 元数据
    ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error)
    ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error)
    ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error)
    PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error)

    // 能力
    Capabilities() Caps                           // 分页方式、精确 COUNT 是否可用、写能力、大小写敏感性
}
```

`Column` 至少包含：名称、数据库类型、可映射的通用类型（string / number / bool / date / datetime / binary / json / unknown）、是否可空、精度、是否主键、主键序号、是否自增/计算列（可识别则标注）、数据库注释。服务端在返回列元数据前叠加显示层信息：别名（来自 `labels`）、脱敏标记（来自 `column_rules`，`hidden` 列直接从列表移除，`masked` 列打标）。

---

## 4. 功能需求

优先级说明：P0 首期必须；P1 首期尽量，允许延后到 1.1；P2 二期候选。每条需求带编号，便于测试用例与提交信息引用。

### 4.1 系统初始化与配置（FR-INIT）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-INIT-01 | 首次运行时，若工作目录（PWD）不存在 `config.json`，自动生成默认配置并打印日志提示路径 | P0 |
| FR-INIT-02 | 提供 `init` 子命令显式生成 `config.json`；文件已存在时拒绝覆盖并提示，除非传入 `--force` | P0 |
| FR-INIT-03 | 支持通过 `--config <path>` 指定配置文件；未指定时读取 `./config.json` | P0 |
| FR-INIT-04 | 默认监听 `0.0.0.0:9100`，由 `host`、`port` 配置 | P0 |
| FR-INIT-05 | 首次启动自动创建 SQLite 数据库并执行内嵌迁移；若库中无用户，则写入内置管理员 `admin / admin@1234`（role=admin） | P0 |
| FR-INIT-06 | `secret_key` 首次生成时随机产生（32 字节 hex），用于连接密码加密派生；缺失时拒绝启动并提示重新 `init` 或手动补齐 | P0 |
| FR-INIT-07 | 启动日志打印监听地址、配置路径、数据库路径、版本号；不打印任何密码或密钥 | P0 |
| FR-INIT-08 | 支持子命令：`init`、`serve`（默认）、`version`、`migrate`（预留） | P1 |

`config.json` 示例见附录 A。

### 4.2 认证与会话（FR-AUTH）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-AUTH-01 | 登录接口接受用户名与密码，校验 bcrypt 哈希；成功后创建服务端会话并下发 HttpOnly Cookie | P0 |
| FR-AUTH-02 | Cookie 属性：`HttpOnly`、`SameSite=Strict`、`Path=/`；若配置 `tls=true` 或经反向代理 HTTPS 访问则加 `Secure` | P0 |
| FR-AUTH-03 | 会话有效期默认 12 小时（可配置），滑动续期；退出登录时服务端删除会话 | P0 |
| FR-AUTH-04 | 同一用户同一时刻允许多会话；管理员"禁用用户"或"重置密码"时，撤销该用户全部会话 | P0 |
| FR-AUTH-05 | 登录失败限流：同一来源 IP + 用户名连续失败 5 次后锁定 5 分钟；返回统一错误文案，不区分"用户不存在"与"密码错误" | P0 |
| FR-AUTH-06 | 所有 `/api/*` 接口（除登录、健康检查）必须携带有效会话，否则返回 401；前端收到 401 跳转登录页 | P0 |
| FR-AUTH-07 | 所有非 GET 的 API 请求要求携带自定义请求头 `X-Requested-With: datascope`，配合 `SameSite=Strict` 防 CSRF | P0 |
| FR-AUTH-08 | 用户可修改自己的密码；修改成功后撤销其他会话 | P0 |
| FR-AUTH-09 | 管理员首次登录时弹出不强制修改密码的提示 | P1 |

### 4.3 用户管理（FR-USER，管理员）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-USER-01 | 用户列表：用户名、显示名、角色、状态、最近登录时间；支持按用户名/显示名搜索 | P0 |
| FR-USER-02 | 创建用户：用户名（唯一，3–32 位字母数字下划线）、显示名、初始密码、角色（admin/user） | P0 |
| FR-USER-03 | 编辑用户：显示名、角色；用户名不可修改 | P0 |
| FR-USER-04 | 重置密码：管理员设置新密码；成功后撤销该用户全部会话 | P0 |
| FR-USER-05 | 禁用/启用用户；禁用后立即撤销会话 | P0 |
| FR-USER-06 | 不允许禁用最后一个启用的管理员；用户不提供物理删除，只做禁用（保留审计关联） | P0 |
| FR-USER-07 | 密码强度：最少 8 位，至少包含字母与数字 | P0 |
| FR-USER-08 | 用户批量导入：支持下载 CSV 上传模板（UTF-8 BOM + `#` 注释说明，兼容中文/英文表头），上传后先预览逐行参数校验结果（用户名为空/非法/与系统现有用户重复/与文件内其他行重复、显示名长度、密码强度、角色合法、非 UTF-8 或 .xlsx 文件拦截）；单行失败则整批禁用导入；确认时服务端二次校验并在单事务中原子写入（全成功才入库，否则整批回滚）；单次上限 200 人，写入审计 `user.batch_import` | P0 |

### 4.4 数据源管理（FR-DS，管理员）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-DS-01 | 数据源列表：名称、类型、库名、状态（启用/禁用）、授权用户数、最近测试结果 | P0 |
| FR-DS-02 | 新建/编辑表单按类型动态展示字段与引导：类型下拉标签不重复（ClickHouse 只显示一次“只读”）；类型下方展示横向铺满弹窗的黄色引导提示框（说明各类型端口、库名与 Schema 关系、分页兼容与过滤要点）；库名标签按类型动态显示（Oracle 随连接方式显示“服务名/SID”，DM 显示“默认模式名（Schema）”）；提供结构化常用驱动参数（SSL 模式、Oracle `SID / Service Name` 与 `12c/11g`、SQL Server `2012/2008` 与 `encrypt`、ClickHouse `secure`）并与高级选项 JSON 双向同步（默认值不写入 JSON），支持 `include_schemas/exclude_schemas` 示例一键填入；SQL Server 支持 `主机\实例名` 写法并在引导中说明需填实际 TCP 端口 | P0 |
| FR-DS-03 | "测试连接"按钮：保存前即可测试，返回成功/失败与耗时（ms）和脱敏后的错误信息 | P0 |
| FR-DS-04 | 密码以密文存储；编辑时密码框留空表示不修改；任何接口不返回明文或密文 | P0 |
| FR-DS-05 | 数据源可禁用；禁用后普通用户不可见、不可查询，管理员仍可编辑 | P0 |
| FR-DS-06 | 删除数据源需二次确认，并级联删除其权限记录；审计日志保留 | P0 |
| FR-DS-07 | 名称在系统内唯一 | P0 |
| FR-DS-08 | 允许配置"只读数据源"开关，即使分配了写权限也禁止编辑（用于生产库保护） | P1 |
| FR-DS-09 | 显示名管理：数据源详情提供"显示名"页签，按模式 → 表 → 字段树形展示原始名与数据库注释；管理员可为表或字段填写中文别名，支持批量粘贴（每行 `表名.字段名=别名`）与清空；别名存 SQLite，不写回业务库 | P0 |
| FR-DS-10 | 敏感列规则：数据源详情提供"敏感列"页签，管理员添加规则（模式 / 表 / 字段，支持 `*` 通配）并选择处理方式：隐藏 或 掩码；规则按顺序匹配，命中即生效；规则存 SQLite | P0 |
| FR-DS-11 | 表与字段注释：服务端从各方言元数据视图读取表注释与列注释，随表列表与列元数据返回；无法读取注释的数据库（如部分 ClickHouse 配置）不报错，返回空 | P0 |
| FR-DS-12 | 删除数据源时级联删除其别名、敏感列规则与偏好记录 | P0 |

### 4.5 权限管理（FR-PERM，管理员）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-PERM-01 | 权限矩阵视图：行 = 用户，列 = 数据源，单元格三态：无权限 / 只读 / 读写 | P0 |
| FR-PERM-02 | 支持按用户批量设置、按数据源批量设置 | P0 |
| FR-PERM-03 | 管理员角色隐含所有数据源读写权限，不出现在矩阵中 | P0 |
| FR-PERM-04 | 权限变更即时生效：撤销权限后该用户对相应数据源的后续请求立即返回 404（不暴露数据源存在性）；只读用户发起写请求返回 403 | P0 |
| FR-PERM-05 | 写权限必须以读权限为前提；不允许只写不读 | P0 |

### 4.6 数据浏览（FR-BROWSE）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-BROWSE-01 | 工作台采用"左侧侧边栏 + 主区"布局。侧边栏顶部为连接切换区，列出当前用户全部已授权的数据源（名称、读写标识、表数量），不显示任何连接信息；点击即切换，主区显示该连接上次访问的表或表列表；首次登录默认选中第一个连接 | P0 |
| FR-BROWSE-02 | 侧边栏按模式分组列出当前连接的表/视图；默认隐藏系统模式与系统表（各方言内置排除列表，如 `information_schema`、`pg_catalog`、`SYS`、`SYSTEM`），管理员可在数据源选项中配置包含/排除模式；支持按表名搜索（表数量超过 200 时走服务端搜索）；侧边栏可折叠为图标态；连接展开状态、当前连接与当前表按用户记忆（存 SQLite） | P0 |
| FR-BROWSE-03 | 选中表后展示列头（列名、类型图标、主键标识）与数据；默认每页 50 行 | P0 |
| FR-BROWSE-04 | 分页：上一页/下一页/跳转到指定页/切换每页条数（20/50/100/200/500） | P0 |
| FR-BROWSE-05 | 排序：点击列头切换升序/降序；支持多列排序（Shift 点击），服务端拼接 `ORDER BY` | P0 |
| FR-BROWSE-06 | 限制条数：工具栏提供"最多显示 N 行"（可选 100 / 1,000 / 10,000 / 不限），服务端用总上限包裹分页 | P0 |
| FR-BROWSE-07 | 行数统计：默认"快速模式"不执行 `COUNT(*)`，仅显示"第 x–y 行"；用户点击"统计总数"时才精确计数并缓存 60 秒 | P0 |
| FR-BROWSE-08 | 筛选支持单条件快捷筛选与多条件三段式构建器（字段 → 条件 → 值，见 4.6.1）；多个条件默认 AND 组合；条件以标签形式展示在工具栏，可单独移除或清空；查询错误按 4.6.2 规范中文提示 | P0 |
| FR-BROWSE-09 | 筛选条件、排序、分页状态写入 URL 查询参数，刷新与分享链接可恢复视图 | P1 |
| FR-BROWSE-10 | 列显隐：侧边面板勾选要显示的列；状态按用户 + 表持久化在服务端 | P1 |
| FR-BROWSE-11 | 列宽可拖动调整，双击列边界自适应；状态按用户 + 表持久化 | P1 |
| FR-BROWSE-12 | 冻结首列（主键或第一列）横向滚动时保持可见 | P1 |
| FR-BROWSE-13 | 单元格内容格式化：NULL 显示为斜体"空"；二进制显示为 `<binary, N bytes>` 只读；长文本超过 200 字符截断，点击弹出全文查看；布尔显示为"是/否"；数字按千分位显示（编辑态显示原值）；日期时间按 NFR-DATA-02 规则显示 | P0 |
| FR-BROWSE-14 | 单行详情：点击行首展开按钮，以键值对形式查看该行所有字段全文 | P1 |
| FR-BROWSE-15 | 刷新按钮重新查询当前页；查询中显示加载态并允许取消 | P0 |
| FR-BROWSE-16 | 用户可对某张表设置默认排序：在列头菜单或"排序设置"弹窗中选择一个字段与升/降序，保存后每次打开该表默认按此排序查询；默认排序持久化在 SQLite，按用户 + 数据源 + 模式 + 表隔离 | P0 |
| FR-BROWSE-17 | 默认排序字段在服务端按列白名单校验；字段被删除或类型变更导致不可用时，回退为自然顺序并在提示区告知"默认排序字段已失效" | P0 |
| FR-BROWSE-18 | 用户手动改变排序后，"设为默认排序"入口可一键把当前排序保存为该表的默认排序 | P1 |
| FR-BROWSE-19 | 列头与表名显示优先级：别名 > 数据库注释 > 原始名；有别名或注释时原始名以次要文字并列显示；筛选器字段下拉同样使用该显示名 | P0 |
| FR-BROWSE-20 | 敏感列对普通用户按规则处理：隐藏列不出现在列元数据、行数据、筛选字段、排序选项与导出中；掩码列显示掩码值，不可筛选、排序、编辑，导出时输出掩码值；管理员始终可见原值并可正常操作 | P0 |
| FR-BROWSE-21 | 筛选条件记忆：每次成功查询后把当前筛选条件保存到该用户的表偏好；再次打开该表时不自动应用，工具栏显示"恢复上次筛选"按钮，点击后应用；筛选为空时不覆盖已保存的条件 | P0 |

#### 4.6.1 筛选组件规格

筛选分三种入口，共用同一套服务端查询参数：

| 入口 | 交互 | 适用场景 |
|---|---|---|
| 单条件快捷筛选 | 点击列头筛选图标，直接对该列设置一个条件 | 快速定位 |
| 多条件构建器 | 工具栏"筛选"按钮打开条件面板，每行按三段式输入：**字段名（下拉）→ 条件（下拉：开头是、结尾是、包含、不包含、等于、不等于、大于、大于等于、小于、小于等于、区间、为空、不为空）→ 查询值（按字段类型渲染）**；可增删行，行间默认 AND | 组合查询 |
| 条件标签 | 已生效的条件以标签显示在工具栏，可单独移除或清空 | 查看与撤销 |

三段式中"条件"下拉的选项随字段类型变化：

| 列类型 | 查询值控件 | 可选条件 |
|---|---|---|
| 文本（string / json） | 文本输入框 | 开头是、结尾是、包含、不包含、等于、不等于、为空、不为空 |
| 整数 / 小数 | 数字输入框（区间为两个输入框） | 等于、不等于、大于、大于等于、小于、小于等于、区间、为空、不为空 |
| 日期 / 日期时间 | 日期选择器 + 快捷区间（今天、昨天、近 7 天、近 30 天、本月、上月） | 等于、早于、晚于、区间、为空、不为空 |
| 布尔 | 三态下拉（是 / 否） | 等于、为空、不为空 |
| 低基数列（P1） | 多选下拉，自动取样 distinct 前 50 个值 | 任一匹配、全部不匹配 |

规则：

- 选中"为空 / 不为空"后隐藏查询值控件；
- 所有值全部走参数绑定；字段名、表名只能来自元数据白名单并经 `QuoteIdentifier` 处理；
- 日期值按 NFR-DATA-02 规则绑定（DATE 按字面值；带时区类型按展示时区转换）；
- 值输入在发送前做本地校验（数值框只允许数字，日期框必须为合法日期），校验失败在该行下方红字提示，不发请求。

#### 4.6.2 查询错误提示规范

| 错误类别 | 展示方式 | 文案要求 |
|---|---|---|
| 条件输入错误（类型不匹配、必填为空） | 条件行下方行内提示 | 直接指出哪一行、哪个字段、应填什么，例如"第 2 行：'金额' 需要填写数字" |
| 查询执行失败（驱动报错、超时、字段不存在） | 表格上方固定提示区（Alert，可关闭），表格显示空态 | 中文说明 + 原因 + 建议，例如"查询超时（30 秒），请缩小数据范围或联系管理员调整超时时间"；不直接展示原始 SQL 或驱动堆栈 |
| 权限或会话问题（401 / 403 / 404） | 模态弹窗，用户确认后跳转登录或返回连接列表 | "登录已过期，请重新登录" / "您已没有该连接的访问权限" / "该连接不存在或已停用" |
| 数据源连接失败 | 固定提示区 + 重试按钮 | "无法连接数据库，请联系管理员检查数据源配置"，附脱敏后的错误摘要 |

错误映射表维护在后端 `errmap` 包：按驱动错误码 / 消息关键字映射为中文；未命中的错误统一归为"查询失败，请稍后重试或联系管理员"，原始错误写入服务端日志供排查。

### 4.7 数据编辑（FR-EDIT，写权限用户）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-EDIT-01 | 有写权限且表存在主键时，双击单元格进入编辑态；按列类型渲染输入控件（文本框、数字框、日期选择器、布尔下拉）；NULL 字段提供"设为空"开关 | P0 |
| FR-EDIT-02 | 无主键的表、视图、只读数据源、计算列、二进制列、受敏感列规则保护的列不可编辑，并在表头给出提示 | P0 |
| FR-EDIT-03 | 修改进入"待提交队列"，单元格显示未保存标记；工具栏显示待提交数量；可撤销单条、清空全部 | P0 |
| FR-EDIT-04 | 行尾提供"删除"操作，点击后需二次确认，确认后进入待提交队列（行显示删除态，可撤销） | P0 |
| FR-EDIT-05 | 多选行后可"批量删除"，单批上限 200 行 | P0 |
| FR-EDIT-06 | 点击"提交"后将当前表的所有修改与删除一次性发送到后端；提交期间锁定编辑操作 | P0 |
| FR-EDIT-07 | 后端先做全量预校验（权限、表/列存在、主键匹配、类型转换、长度），一次性返回全部错误；预校验通过后在一个事务内执行 | P0 |
| FR-EDIT-08 | 事务内任一语句失败则整批回滚，返回失败行的行号与原因；成功项与失败项在前端分别标记，失败项保留在队列中供修正后重提 | P0 |
| FR-EDIT-09 | 乐观锁：UPDATE 语句附加原值比对（`AND col IS ?` / `AND col = ?`），若受影响行数为 0 则提示"该行已被他人修改，请刷新后重试" | P0 |
| FR-EDIT-10 | 提交成功后自动刷新当前页并清空队列；审计日志逐字段记录前后值 | P0 |
| FR-EDIT-11 | 编辑中的页面切换表或离开页面时提示"有未提交的修改" | P0 |
| FR-EDIT-12 | 单批编辑上限 500 个单元格（可配置） | P1 |

### 4.8 CSV 导出（FR-EXPORT）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-EXPORT-01 | 导出当前表的当前筛选与排序结果（不含分页），服务端流式输出 `text/csv` | P0 |
| FR-EXPORT-02 | 默认上限 100,000 行（`export_max_rows` 可配），达到上限时在文件末尾注释说明 | P0 |
| FR-EXPORT-03 | UTF-8 带 BOM，便于 Excel 直接打开；换行统一 CRLF | P0 |
| FR-EXPORT-04 | 公式注入防护：以 `=`、`+`、`-`、`@`、制表符开头的文本值前置单引号 | P0 |
| FR-EXPORT-05 | 文件名格式：`{数据源名}_{表名}_{yyyyMMdd_HHmmss}.csv` | P0 |
| FR-EXPORT-06 | 导出操作写入审计日志（记录行数与筛选条件摘要） | P0 |
| FR-EXPORT-07 | 默认导出当前可见列（与列显隐设置一致），弹窗中可勾选"导出全部列"；列顺序与表格一致 | P1 |
| FR-EXPORT-08 | 导出需用户对该数据源拥有 `can_export`（管理员隐含）；仅有读/写权限时导出按钮置灰并提示"未授予导出权限"，接口返回 403 | P0 |
| FR-EXPORT-09 | 导出列头使用显示名（别名 > 注释 > 原始名）；隐藏列不导出，掩码列导出掩码值 | P0 |

### 4.9 审计日志（FR-AUDIT）

| 编号 | 需求 | 优先级 |
|---|---|---|
| FR-AUDIT-01 | 记录：登录成功/失败、用户管理操作、数据源管理操作、权限变更（含导出权限）、别名变更、敏感列规则变更、数据修改/删除（逐字段前后值；敏感列的值只记录"已修改"不记录内容）、导出 | P0 |
| FR-AUDIT-02 | 管理员可按用户、数据源、操作类型、时间范围筛选查看；不支持删除 | P0 |
| FR-AUDIT-03 | 日志中的值超过 2,000 字符时截断并标记 | P0 |
| FR-AUDIT-04 | 应用运行日志输出为结构化 JSON（时间、级别、模块、请求 ID、耗时），不输出密码、密钥、连接串 | P0 |

---

## 5. 数据模型（SQLite）

```sql
users (
  id            TEXT PRIMARY KEY,          -- ULID
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,             -- bcrypt
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL,             -- admin | user
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,             -- RFC3339 UTC
  updated_at    TEXT NOT NULL,
  last_login_at TEXT
)

datasources (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  driver        TEXT NOT NULL,             -- mysql | doris | postgres | vastbase | oracle | dm | sqlserver | clickhouse
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL,
  database      TEXT NOT NULL,             -- 库名 / Oracle service_name / DM schema
  username      TEXT NOT NULL,
  password_enc  BLOB NOT NULL,             -- AES-256-GCM(nonce|ciphertext)
  options_json  TEXT NOT NULL DEFAULT '{}', -- sslmode、charset、timeout、oracle 版本等
  read_only     INTEGER NOT NULL DEFAULT 0,
  enabled       INTEGER NOT NULL DEFAULT 1,
  last_test_at  TEXT,
  last_test_ok  INTEGER,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
)

datasource_perms (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  datasource_id TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  permission    TEXT NOT NULL,             -- read | write
  can_export    INTEGER NOT NULL DEFAULT 0, -- 独立导出授权
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, datasource_id)
)

labels (                                        -- 表 / 字段显示名（管理员配置）
  datasource_id TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  schema_name   TEXT NOT NULL,
  table_name    TEXT NOT NULL,
  column_name   TEXT NOT NULL DEFAULT '',     -- 空字符串表示表级别名
  label         TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (datasource_id, schema_name, table_name, column_name)
)

column_rules (                                  -- 敏感列规则（数据源级）
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  datasource_id  TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  schema_pattern TEXT NOT NULL DEFAULT '*',     -- 支持 * 通配，按数据库实际大小写匹配
  table_pattern  TEXT NOT NULL,
  column_pattern TEXT NOT NULL,
  mode           TEXT NOT NULL,                 -- hidden | masked
  created_at     TEXT NOT NULL
)
CREATE INDEX idx_rules_ds ON column_rules(datasource_id);

sessions (
  id         TEXT PRIMARY KEY,             -- 随机 32 字节
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip         TEXT,
  user_agent TEXT
)

audit_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT,
  username      TEXT,
  action        TEXT NOT NULL,             -- login | user.* | datasource.* | perm.* | data.update | data.delete | export
  datasource_id TEXT,
  datasource    TEXT,
  schema_name   TEXT,
  table_name    TEXT,
  row_key       TEXT,                      -- 主键 JSON
  column_name   TEXT,
  old_value     TEXT,
  new_value     TEXT,
  status        TEXT NOT NULL,              -- ok | fail
  message       TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL
)
CREATE INDEX idx_audit_created ON audit_logs(created_at);
CREATE INDEX idx_audit_user ON audit_logs(user_id, created_at);

table_preferences (
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  datasource_id       TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  schema_name         TEXT NOT NULL,
  table_name          TEXT NOT NULL,
  default_sort_column TEXT,                -- 列名；为空表示无默认排序
  default_sort_dir    TEXT,                -- asc | desc
  columns_visible     TEXT,                -- JSON 数组：可见列
  column_widths       TEXT,                -- JSON 对象：列宽
  last_filters        TEXT,                -- JSON：上次成功查询的筛选条件（不自动应用）
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (user_id, datasource_id, schema_name, table_name)
)

settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL )
-- 其它用户级轻量状态存放于 settings，key 形如 ui:{user_id}:sidebar（当前连接、展开与折叠状态）
```

迁移采用版本号顺序执行（`schema_migrations` 表记录版本），迁移 SQL 嵌入二进制。

---

## 6. 权限模型

| 操作 | 管理员 | 有读权限用户 | 有写权限用户 | 无权限用户 |
|---|---|---|---|---|
| 查看数据源列表（脱敏） | 全部 | 仅授权的 | 仅授权的 | 无 |
| 列出模式 / 表 / 列 | 是 | 是（隐藏列不出现） | 是（隐藏列不出现） | 否 |
| 查询数据、筛选、排序、分页 | 是 | 是 | 是 | 否 |
| 查看敏感列原值 | 是 | 否（隐藏 / 掩码） | 否（隐藏 / 掩码） | 否 |
| CSV 导出 | 是 | 需额外授予"可导出" | 需额外授予"可导出" | 否 |
| 编辑单元格 / 删除行 | 是（受 `read_only` 限制） | 否 | 是（敏感列除外） | 否 |
| 用户 / 数据源 / 权限 / 别名 / 敏感列规则管理 | 是 | 否 | 否 | 否 |
| 审计日志 | 是 | 否 | 否 | 否 |

鉴权流程（每个数据访问请求）：

1. 会话中间件解析 Cookie，加载用户；用户被禁用则 401；
2. 管理接口要求 `role = admin`；
3. 数据接口解析 `datasource_id`，管理员放行，否则查询 `datasource_perms`：无记录 → 404（不暴露数据源存在性）、`read` → 仅读接口、`write` → 读写接口；导出接口额外要求 `can_export = 1`，否则 403；
4. 写接口额外检查数据源 `read_only = 0`、表有主键、列在白名单且未命中敏感列规则；
5. 非管理员请求在服务端叠加敏感列规则：`hidden` 列从列元数据与行数据中移除，`masked` 列对行数据做掩码；筛选/排序/导出参数若引用受保护列直接拒绝（400）；
6. 所有结果 DTO 只包含业务字段，不含主机、端口、账号；受保护列的原始值不出服务端。

---

## 7. 非功能需求

### 7.1 安全

| 编号 | 要求 |
|---|---|
| NFR-SEC-01 | 用户密码 bcrypt（cost 12）；连接密码 AES-256-GCM，密钥由 `secret_key` 派生，nonce 随机生成并随密文存储 |
| NFR-SEC-02 | 所有查询使用参数绑定；标识符（schema / table / column）必须命中元数据白名单，再经方言引用函数处理 |
| NFR-SEC-03 | 普通用户接口不返回 `host`、`port`、`username`、`password_enc`、`options_json`；错误信息中不得包含连接串 |
| NFR-SEC-04 | 响应头：`Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-…'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`。单文件前端的脚本是内联的，`script-src` 不能只写 `'self'`（会拦截自身脚本），也不应使用 `'unsafe-inline'`；服务启动时读取嵌入的 `index.html`，对每个 `<script>` 内容计算 sha256 并加入白名单；`style-src 'unsafe-inline'` 用于组件库运行时注入的行内样式 |
| NFR-SEC-05 | 登录限流、会话过期、CSRF 防护（见 4.2） |
| NFR-SEC-06 | 不提供任意 SQL 执行能力；不提供文件上传 |
| NFR-SEC-07 | 依赖锁定版本；CI 中运行 `govulncheck` 与 `npm audit`（仅报告，不阻塞可按情况调整） |
| NFR-SEC-08 | 敏感列脱敏只在服务端完成，原始值不得出现在非管理员的任何响应、日志或导出文件中；掩码列禁止筛选与排序，防止通过条件枚举反推原值；规则匹配需按各方言实际大小写（Oracle/达梦默认大写）归一化处理 |

### 7.2 兼容性

| 编号 | 要求 |
|---|---|
| NFR-COMPAT-01 | Chrome 84 及以上完整渲染所有样式和组件；不得使用附录 B 列出的"禁止特性" |
| NFR-COMPAT-02 | Vite `build.target` 显式设为 `chrome84`；`browserslist` 固定为 `chrome 84`；ESLint 启用 `eslint-plugin-compat` |
| NFR-COMPAT-03 | 不依赖 `backdrop-filter` 之外的新 CSS；`backdrop-filter` 不可用时退化为实色半透明背景 |
| NFR-COMPAT-04 | 构建产物中不得出现外链 `http(s)://` 资源引用（CI 用脚本检查 `index.html`） |

### 7.3 性能

| 编号 | 要求 |
|---|---|
| NFR-PERF-01 | 10 万行表、有索引排序列：首屏（50 行）P95 < 2 秒（局域网） |
| NFR-PERF-02 | 翻页 P95 < 1 秒；筛选请求 P95 < 2 秒 |
| NFR-PERF-03 | 精确 `COUNT(*)` 为用户主动触发，并有 60 秒缓存；快速模式不发 COUNT |
| NFR-PERF-04 | 导出 10 万行 CSV 内存占用不超过 200 MB（流式） |
| NFR-PERF-05 | 单数据源连接池上限默认 4，空闲 10 分钟回收；所有查询带超时（默认 30 秒，可配置） |

### 7.4 可维护性与离线

| 编号 | 要求 |
|---|---|
| NFR-OPS-01 | 运行期零外网请求；字体使用系统字体栈，图标内联 |
| NFR-OPS-02 | 新增数据库类型只需：实现 `Dialect`、注册驱动、补充驱动矩阵与测试用例 |
| NFR-OPS-03 | 二进制包含全部驱动；建议仓库提交 `vendor/` 目录，保证内网机器 `go build` 不需要访问模块代理 |
| NFR-OPS-04 | 提供 `version` 子命令输出版本、构建时间、Go 版本 |
| NFR-OPS-05 | 收到 SIGTERM/SIGINT 后在 30 秒内优雅关闭：停止接收新请求，等待或取消在途查询，关闭各数据源连接池 |
| NFR-OPS-06 | 同一用户对同一数据源同时只允许 1 个在途查询；重复提交返回"请等待当前查询完成"，前端同时做防抖，避免误触压垮业务库 |

### 7.5 数据正确性

| 编号 | 要求 |
|---|---|
| NFR-DATA-01 | 超过 2^53 的整数、高精度 DECIMAL、UUID 等值在 API 中以字符串传输与显示，编辑时按字符串校验，避免 JavaScript 数值精度丢失 |
| NFR-DATA-02 | 时间显示规则：DATE 与无时区 TIMESTAMP 按数据库字面值显示与写回（不做时区换算）；带时区类型按配置的展示时区（`display_timezone`，默认 Asia/Shanghai）转换显示；筛选值按同一规则绑定 |
| NFR-DATA-03 | 字符集以驱动默认 UTF-8 为准；Oracle `ZHS16GBK`、达梦 GB18030 等非 UTF-8 库的读写需实测（见 T1、T3） |
| NFR-DATA-04 | 编辑提交前按列精度（长度、小数位）与可空约束在服务端再次校验；超长或超精度直接报错，不静默截断 |

---

## 8. UI/UX 规范

### 8.1 视觉风格

- 关键词：简洁、高级、现代；留白充分，信息密度适中，层级靠字重与颜色而非边框堆叠。
- 深色模式：`class="dark"` 策略挂在 `<html>`；默认跟随系统，用户可手动切换并持久化到 `localStorage`。
- 毛玻璃：卡片、侧栏、弹层使用 `backdrop-filter: blur(14px) saturate(140%)` + 半透明底色（浅色 `rgba(255,255,255,0.65)`，深色 `rgba(20,22,28,0.65)`）+ 1px 半透明边框；不支持时退化为 92% 不透明实色。
- 配色：一个主色（默认靛蓝系）+ 中性灰阶 + 语义色（成功 / 警告 / 危险 / 信息）；深色模式按钮文字为白色系，避免低对比。
- 间距体系：4px 基准（4 / 8 / 12 / 16 / 24 / 32）；页面外边距 24px，卡片内边距 16px，组件间距 12px。
- 圆角体系（同心圆规则）：外层容器圆角 R，内边距 P，边框 B，则内层元素圆角 = R − P − B，最小为 0；按钮、胶囊等短元素圆角不超过其短边的一半。全局基础圆角默认 12px，可在主题设置中调整。
- 动效：150–250ms `ease-out`；尊重 `prefers-reduced-motion`。

### 8.2 页面清单

| 页面 | 布局要点 |
|---|---|
| 登录页 | 居中毛玻璃卡片：产品名、账号、密码、登录按钮、错误提示；背景为淡渐变 |
| 工作台 | 左侧侧边栏：顶部连接切换区（当前用户全部授权连接，含读写与可导出标识，可折叠为图标态），下方为当前连接的模式/表树（显示别名/注释）与表名搜索，记忆展开状态；顶栏（面包屑、主题切换、用户菜单）；主区自上而下：固定提示区（查询错误、默认排序失效等，可关闭）→ 表格工具栏（筛选按钮打开三段式条件面板、条件标签、"恢复上次筛选"、排序状态、列设置、默认排序、统计总数、刷新、导出、每页条数）→ 表格（列头为别名/注释，原始名并列；掩码列显示掩码值）→ 分页器；右下角浮动"待提交"抽屉（数量徽标、列表、撤销、提交） |
| 表格单元格 | 文本左对齐、数字右对齐（千分位显示）、日期等宽字体、布尔显示"是/否"、NULL 斜体灰、主键列加标识；编辑态显示输入控件与"设为空"开关 |
| 管理后台 | 顶部 Tab：用户 / 数据源 / 权限 / 审计日志；均为"表格 + 右侧抽屉表单"模式；权限矩阵单元格为三态分段控件 + "可导出"勾选；数据源详情为抽屉内多页签：基本信息 / 显示名（模式 → 表 → 字段树，可批量粘贴）/ 敏感列（规则列表 + 新建规则表单） |
| 弹窗 | 删除确认、连接测试结果、长文本查看、修改密码 |

### 8.3 shadcn/ui 组件映射

| 场景 | 组件 |
|---|---|
| 表单 | Input、Textarea、Select、Checkbox、Switch、DatePicker |
| 反馈 | Alert、Toast、Dialog、AlertDialog、Progress |
| 导航 | Tabs、DropdownMenu、Sheet（抽屉）、Tooltip、Breadcrumb |
| 数据展示 | Table（基于自研表格封装）、Badge、Separator |

所有组件从 shadcn v3 模板生成后纳入源码管理，按设计令牌覆盖默认样式；禁止直接依赖 Tailwind v4 的默认主题。

---

## 9. API 设计概要

统一前缀 `/api`，JSON 传输；响应结构：成功 `{ "data": ... }`，失败 `{ "error": { "code": "...", "message": "..." } }`；HTTP 状态码按语义使用。

| 方法 | 路径 | 说明 | 权限 |
|---|---|---|---|
| POST | `/api/auth/login` | 登录 | 公开 |
| POST | `/api/auth/logout` | 退出 | 已登录 |
| GET | `/api/me` | 当前用户信息 | 已登录 |
| POST | `/api/me/password` | 修改自己密码 | 已登录 |
| GET | `/api/health` | 健康检查（含版本） | 公开 |
| GET / POST | `/api/admin/users` | 用户列表 / 创建 | admin |
| GET | `/api/admin/users/import-template` | 下载用户批量导入 CSV 模板（UTF-8 BOM） | admin |
| POST | `/api/admin/users/import/preview` | 批量导入预览校验（逐行返回校验错误，不写库） | admin |
| POST | `/api/admin/users/import` | 批量导入确认（服务端二次校验 + 单事务原子写入） | admin |
| PATCH | `/api/admin/users/{id}` | 编辑显示名 / 角色 / 启用状态（无物理删除） | admin |
| POST | `/api/admin/users/{id}/reset-password` | 重置密码 | admin |
| GET / POST | `/api/admin/datasources` | 数据源列表（脱敏）/ 创建 | admin |
| GET / PATCH / DELETE | `/api/admin/datasources/{id}` | 详情 / 编辑 / 删除 | admin |
| POST | `/api/admin/datasources/test` | 测试连接（可未保存） | admin |
| GET / PUT | `/api/admin/permissions` | 权限矩阵读取 / 批量更新（含 `can_export`） | admin |
| GET / PUT | `/api/admin/datasources/{id}/labels` | 显示名整包读取 / 保存（表与字段别名） | admin |
| GET / POST / DELETE | `/api/admin/datasources/{id}/column-rules` | 敏感列规则列表 / 新增 / 删除 | admin |
| GET | `/api/audit-logs` | 审计日志查询 | admin |
| GET | `/api/datasources` | 当前用户可见数据源（名称、读写权限、是否可导出、表数量） | 已登录 |
| GET | `/api/datasources/{id}/schemas` | 模式列表 | read+ |
| GET | `/api/datasources/{id}/tables?schema=` | 表列表（含主键、列数、注释、别名） | read+ |
| GET | `/api/datasources/{id}/tables/{schema}/{table}/columns` | 列元数据（含注释、别名、掩码标记；隐藏列不返回） | read+ |
| POST | `/api/datasources/{id}/tables/{schema}/{table}/query` | 分页查询（body 传筛选/排序/分页；成功后保存 `last_filters`） | read+ |
| POST | `/api/datasources/{id}/tables/{schema}/{table}/count` | 精确计数（缓存） | read+ |
| GET | `/api/datasources/{id}/tables/{schema}/{table}/export` | CSV 导出（筛选走 query 参数） | read+ 且 `can_export` |
| PUT | `/api/datasources/{id}/tables/{schema}/{table}/rows` | 批量更新与删除 | write |
| GET / PUT | `/api/ui/preferences/{datasourceId}/{schema}/{table}` | 表偏好整包读写：默认排序字段/方向、列显隐、列宽；`last_filters` 由查询接口写入，此处只读返回 | read+ |
| GET / PUT | `/api/ui/sidebar` | 侧边栏状态：当前连接、展开与折叠状态（仅能保存自己可见的连接） | 已登录 |

路径中的 `schema`、`table` 需 URL 编码；服务端仍按元数据白名单校验。

---

## 10. 构建与发布

### 10.1 Makefile（开发与构建入口）

Makefile 是开发机上 Agent 与开发者共同使用的唯一入口，必须做到：不依赖任何写死的平台表，前端产物与二进制不会悄悄不一致，缺失的可选工具不阻塞开发。完整参考实现见附录 D，实现时按以下规格执行。

#### 10.1.1 设计原则

| 原则 | 说明 |
|---|---|
| 动态探测目标平台 | `GOOS ?= $(shell go env GOOS)`、`GOARCH ?= $(shell go env GOARCH)`；外部传入（如 CI 的 `GOOS=linux GOARCH=arm64 make build`）优先，文件内不写平台矩阵 |
| 纯 Go 编译 | Makefile 内 `export CGO_ENABLED := 0`，所有目标默认继承 |
| 产物一致性 | `make build` 发现 `web/dist/index.html` 缺失时自动先执行 `make web`；存在时执行 `check-dist` 校验并对"源码比产物新"给出告警；发布流程固定为 `make web && make build` |
| 自文档 | 默认目标 `help`，通过 `## 注释` 自动列出所有目标；`make` 不带参数即可看到用法 |
| 工具缺失可降级 | `golangci-lint`、ESLint 未安装时打印安装提示并跳过，不中断；`go vet` 与 `tsc --noEmit` 为必选项 |
| 可嵌入的前端产物 | 仓库保留 `web/dist/.gitkeep`（`.gitignore` 忽略 `web/dist/*` 但排除 `.gitkeep`），保证未构建前端时 `go:embed all:web/dist` 仍可编译；`make clean` 清理后必须重新创建该占位文件 |

#### 10.1.2 变量约定

| 变量 | 默认 | 说明 |
|---|---|---|
| `GO` / `NPM` / `MAKE` | `go` / `npm` / `make` | 可被环境变量覆盖 |
| `GOOS` / `GOARCH` | `go env` 探测结果 | 允许命令行覆盖 |
| `BIN_EXT` | `GOOS` 为 windows 时 `.exe`，否则为空 | 按探测结果决定 |
| `BINARY` | `bin/datascope-<GOOS>-<GOARCH><BIN_EXT>` | 产物命名含目标平台 |
| `VERSION` | `git describe --tags --always --dirty`，失败时为 `dev` | 通过 ldflags 注入 `main.version` |
| `BUILD_DATE` | UTC RFC3339 | 注入 `main.buildDate` |
| `LDFLAGS` | `-s -w -X main.version=… -X main.buildDate=…` | 配合 `version` 子命令输出 |
| `CHECK_DIST_FLAGS` | 空 | `release` 传入 `--strict` |
| `SHELL` / `.SHELLFLAGS` | `/bin/bash` / `-eu -o pipefail -c` | 任一命令失败立即停止 |

#### 10.1.3 目标清单

| 目标 | 作用 | 行为要点 |
|---|---|---|
| `help`（默认） | 列出全部目标 | 解析 `## ` 注释，打印当前探测到的 `GOOS/GOARCH` |
| `dev` | 并行启动 Go 服务与 Vite 开发服务器 | `go run . serve`（`:9100`）与 `npm run dev`（`:5173`，`/api` 代理到 Go）后台运行，`trap` 捕获 Ctrl-C 同时结束两个进程 |
| `web` | 构建前端单文件 | `node_modules` 缺失时先 `npm install`；执行 `npm run build`（`tsc --noEmit && vite build`）；构建后自动执行 `check-dist` |
| `build` | 编译当前机器目标 | 依赖 `web/dist/index.html`（缺失时自动调用 `web`）；执行 `check-dist` 仅告警不阻断；`go build -trimpath -ldflags` 输出到 `BINARY` |
| `release` | 发布前完整自检 | 依次执行 `web`、`build`，再以 `--strict` 执行 `check-dist` |
| `build-all` | 交叉编译 linux-amd64 与 linux-arm64 | 递归调用 `make build` 并显式传入 `GOOS/GOARCH`；日常开发自检不需要 |
| `check-dist` | 校验前端产物 | 规格见 10.1.4 |
| `test` | 后端与前端测试 | `go test ./...` + `npm run test`（Vitest，`passWithNoTests: true`） |
| `lint` | 静态检查 | `go vet` → `golangci-lint run`（可跳过）→ `npm run lint`（`tsc --noEmit`，引入 ESLint 后追加） |
| `format` | 格式化 | `go fmt ./...` |
| `tidy` | 安装依赖 | `go mod tidy` + `npm install` |
| `vendor` | 生成 vendor | `go mod tidy && go mod vendor`，供内网离线构建 |
| `init` | 生成配置 | `go run . init`，生成 `config.json`（含随机 `secret_key`） |
| `run` | 编译并运行 | 依赖 `build`，执行 `./bin/datascope-… serve` |
| `clean` | 清理产物 | 删除 `bin/` 与 `web/dist/`，随后重建 `web/dist/.gitkeep`；保留 `node_modules` |

#### 10.1.4 `check-dist` 校验规格

建议实现为 `web/scripts/check-dist.mjs`（Node ≥ 18，零依赖），由 `make check-dist` 调用；`--strict` 时所有告警升级为失败（CI 与 `release` 使用）。

| 检查项 | 判定 | 失败时处理 |
|---|---|---|
| 产物存在 | `web/dist/index.html` 存在且非空 | 失败 |
| 颜色函数 | 不含 `oklch(`（Chrome 84 不支持） | 失败 |
| 外链资源 | 不匹配 `<(script\|link\|img\|source\|video\|audio\|iframe) … src\|href="http(s)://…"`、CSS `url(http(s)://…)`、`@import url(http(s)://…)`；允许 SVG 命名空间 `xmlns` | 失败 |
| 产物过期 | 遍历 `web/src`、`web/index.html`、`web/vite.config.ts`、`web/package.json`，任一文件修改时间晚于产物 | 默认告警并提示 `make web && make build`；`--strict` 失败 |

#### 10.1.5 实现注意

- **前端产物过期是最容易误判的问题**：`index.html` 编译进二进制后，只执行 `make web` 不执行 `make build`，运行的仍是旧页面；只执行 `make build` 则可能把旧产物编进去。开发验收以 `make web && make build` 为准，`check-dist` 负责提醒。
- Vite 的 `emptyOutDir` 会在构建时删除 `web/dist/.gitkeep`，这是预期行为（构建后已有 `index.html`）；只有 `make clean` 之后需要重建占位文件。
- `dev` 目标依赖 bash 的 `trap 'kill 0'`，Windows 下需在 Git Bash 中运行 make；`.exe` 后缀由 `BIN_EXT` 处理。
- `make test` 在前端没有测试文件时必须通过（Vitest `passWithNoTests: true`），避免骨架阶段测试失败。
- Makefile 配方必须使用制表符缩进；`help` 用 `grep` + `awk` 解析 `## ` 注释，目标名仅允许字母、数字、`-`、`_`。
- 服务端 CSP 不能对单文件内联脚本只写 `script-src 'self'`（会拦截自身脚本），也不要用 `'unsafe-inline'`；启动时读取嵌入的 `index.html`，对每个 `<script>` 内容计算 sha256 加入白名单（见 NFR-SEC-04）。

### 10.2 GitHub Actions `build.yml`

```yaml
name: build

on:
  workflow_dispatch:
    inputs:
      target:
        description: "构建目标"
        type: choice
        options: [linux-amd64, linux-arm64, all]
        default: linux-arm64
  push:
    tags: ["v*"]            # 打 tag 时默认构建 all 并附到 Release（可选）

permissions:
  contents: read

jobs:
  prepare:
    runs-on: ubuntu-latest
    outputs:
      targets: ${{ steps.set.outputs.targets }}   # JSON 数组，驱动 build 矩阵
    steps:
      - name: Resolve targets
        id: set
        run: |
          t="${{ inputs.target || 'all' }}"      # push 事件无 inputs，默认 all
          if [ "$t" = "all" ]; then
            echo 'targets=["linux-amd64","linux-arm64"]' >> "$GITHUB_OUTPUT"
          else
            echo "targets=[\"$t\"]" >> "$GITHUB_OUTPUT"
          fi
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm, cache-dependency-path: web/package-lock.json }
      - run: npm ci && npm run build     # 产出 web/dist/index.html（单文件）
      - run: make check-dist              # 校验产物存在且无外链 / oklch
      - uses: actions/upload-artifact@v4
        with: { name: web-dist, path: web/dist/index.html }

  build:
    needs: prepare
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        target: ${{ fromJSON(needs.prepare.outputs.targets) }}
        include:
          - { target: linux-amd64, goarch: amd64 }
          - { target: linux-arm64, goarch: arm64 }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-go@v5
        with: { go-version-file: go.mod, cache: true }
      - uses: actions/download-artifact@v4
        with: { name: web-dist, path: web/dist }
      - name: Build
        env: { CGO_ENABLED: "0", GOOS: "linux", GOARCH: "${{ matrix.goarch }}" }
        run: make build
      - name: Package
        run: |
          mkdir -p dist
          cp bin/* dist/
          cp README.md docs/deploy.md dist/ 2>/dev/null || true
          tar -czf datascope-${{ matrix.target }}.tar.gz -C dist .
          sha256sum datascope-*.tar.gz > datascope-${{ matrix.target }}.sha256
      - uses: actions/upload-artifact@v4
        with: { name: datascope-${{ matrix.target }}, path: "datascope-${{ matrix.target }}.*" }
```

实现时注意：

- 矩阵由 `prepare` job 的输出动态生成（`fromJSON`），选择 `linux-arm64` 时只跑一个目标，避免用 grep 退出码控制流程；
- 构建前执行 `make check-dist`，防止把旧 bundle 编进二进制（前端改动必须 `make web && make build` 才算验证）；
- 产物命名含目标平台，附 `sha256`；
- `push` 到远端仓库需要人工审核，CI 构建产物先以 Artifact 形式交付。

---

## 11. 项目执行计划

### 11.1 团队与分工

按"1 名技术负责人 + AI Agent 并行工作包"组织。Agent 产出代码初稿与测试，技术负责人负责架构决策、代码评审、真实数据库实测与验收。

| 角色 | 承担者 | 职责 | 主要工作包 |
|---|---|---|---|
| 技术负责人 / 全栈 | 威廉 | 架构与接口定义、方案评审、驱动实测、Chrome 84 验收、发布 | WP-00、WP-B1、WP-D3、WP-D5 |
| 后端开发 | Agent-后端 | 配置/认证/用户/数据源/权限 API，别名与敏感列规则 API，表偏好 API，数据访问层，编辑提交，导出 | WP-A1~A6、WP-B2~B6 |
| 前端开发 | Agent-前端 | 设计系统、登录、工作台、管理后台、编辑器 | WP-C1~C6 |
| 工程与质量 | Agent-QA/CI | 单测、E2E、CI、兼容性检查、文档 | WP-D1、D2、D4、D6 |

### 11.2 工作分解（WBS）

| 工作包 | 内容 | 产出 | 估时（人日） | 依赖 |
|---|---|---|---|---|
| WP-00 | 仓库初始化、目录结构、Makefile（按 10.1 规格与附录 D 实现）及 `check-dist` 脚本、`web/dist/.gitkeep` 占位、CI 骨架、Tailwind 3.4 + shadcn 设计令牌（颜色/圆角/间距/深色） | 可运行空壳 | 2 | — |
| WP-A1 | 配置加载、`init` 子命令、SQLite 迁移、内置管理员 | FR-INIT 全部 | 1.5 | WP-00 |
| WP-A2 | 登录/登出/会话/限流/修改密码、用户管理 API | FR-AUTH、FR-USER | 2 | WP-A1 |
| WP-A3 | 数据源 CRUD、加密存储、测试连接、连接池管理 | FR-DS | 1.5 | WP-A1 |
| WP-A4 | 权限矩阵、鉴权中间件、审计写入 | FR-PERM、FR-AUDIT | 1.5 | WP-A2、A3 |
| WP-A5 | 表偏好 API（默认排序、列显隐、列宽、筛选记忆）与侧边栏状态记忆 | FR-BROWSE-16/17/21、偏好 API | 1 | WP-A4 |
| WP-A6 | 显示名 API（表/字段别名、批量粘贴）、敏感列规则 API、权限矩阵 `can_export` | FR-DS-09/10、FR-PERM、FR-BROWSE-19/20 | 1.5 | WP-A3、A4 |
| WP-B1 | 驱动 PoC：8 种数据库各跑通 `SELECT 1` 与一次元数据查询，输出实测报告 | 驱动 PoC 报告 | 2 | — |
| WP-B2 | 元数据查询（模式/表/列/主键）覆盖全部方言 | `Dialect` 元数据实现 | 3 | WP-B1 |
| WP-B3 | 分页/排序/筛选查询构建，快速模式与精确计数，受保护列的筛选/排序拒绝 | 查询 API | 3.5 | WP-B2 |
| WP-B4 | 类型映射与格式化（NULL、二进制、LOB、时区）、参数绑定转换、服务端列裁剪与掩码 | 值转换层 | 2.5 | WP-B2 |
| WP-B5 | 批量 UPDATE/DELETE、事务、乐观锁、审计 | 编辑提交 API | 3 | WP-B3 |
| WP-B6 | CSV 流式导出、注入防护、导出权限校验、隐藏/掩码列处理 | 导出 API | 1.5 | WP-B3 |
| WP-C1 | 前端工程、主题与设计系统、布局骨架、Chrome 84 构建配置 | 设计系统 + 布局 | 3 | WP-00 |
| WP-C2 | 登录页、会话处理、401 跳转 | 登录闭环 | 1 | WP-C1、A2 |
| WP-C3 | 管理后台：用户、数据源（含显示名与敏感列页签）、权限矩阵（含可导出）、审计日志 | 管理端页面 | 4.5 | WP-C1、A3、A4、A6 |
| WP-C4 | 工作台：侧边栏（多连接切换、表树、折叠、状态记忆）、表格（别名/注释/掩码显示）、分页、排序、三段式条件构建器与条件标签、恢复上次筛选、固定提示区、列设置、默认排序设置、行详情 | 浏览闭环 | 7.5 | WP-C1、B2、B3、A5 |
| WP-C5 | 编辑器：单元格编辑、删除、待提交队列、提交结果面板、未保存提示 | 编辑闭环 | 4 | WP-C4、B5 |
| WP-C6 | 导出入口与进度反馈 | 导出 UI | 0.5 | WP-C4、B6 |
| WP-D1 | 后端单测：方言 SQL 断言、权限矩阵（含导出）、加密、分页边界、敏感列规则匹配与掩码 | 单测集 | 2.5 | 并行 |
| WP-D2 | E2E：登录、权限、浏览、编辑、导出；Chromium 84 模拟 | E2E 集 | 2 | WP-C2~C6 |
| WP-D3 | 多数据库实测（两轮） | 实测矩阵报告 | 3 | WP-B* |
| WP-D4 | `build.yml`、产物打包、`check-dist` | CI 可产出 | 1 | WP-00 |
| WP-D5 | 安全评审（CSP、脱敏、注入、CSRF）、性能基线 | 评审记录 | 1.5 | 全部 |
| WP-D6 | 部署文档、用户使用说明、数据库配置示例 | 文档 | 1 | 全部 |
| WP-D7 | 缺陷修复缓冲 | — | 3 | — |
| **合计** | | | **61.5** | |

### 11.3 里程碑与排期（基线：单人全职 + Agent 并行，6 周）

| 周次 | 后端（Agent-后端） | 前端（Agent-前端） | 工程/质量（Agent-QA） | 技术负责人 | 周末验收点 |
|---|---|---|---|---|---|
| W1 | WP-A1；WP-B2 起步（MySQL/PG） | WP-C1 | WP-00、WP-D4 骨架 | 需求评审、接口定义、WP-B1 驱动 PoC | **M0**：骨架可运行、登录页可见、驱动 PoC 报告 |
| W2 | WP-A2、WP-A3；WP-B2 全方言 | WP-C1 收尾、WP-C2 | WP-D1 起步 | 接口评审、评审 B2 方言 SQL | 登录/用户/数据源 API 联调通过 |
| W3 | WP-A4、WP-B3 | WP-C2 收尾、WP-C3（用户/数据源/权限） | WP-D1 | 权限矩阵评审、准备实测环境 | **M1**：管理端闭环（用户/数据源/权限/审计） |
| W4 | WP-A5、WP-A6、WP-B4、WP-B5 | WP-C3 收尾（显示名/敏感列页签）、WP-C4 | WP-D2 起步、WP-D3 第一轮（MySQL/Doris/PG/Oracle） | Oracle 11g / DM / Vastbase 环境准备与实测 | **M2**：只读浏览闭环（侧边栏切换、分页/排序/三段式筛选/默认排序/恢复筛选/别名注释/敏感列/导出权限） |
| W5 | WP-B6、缺陷修复、WP-B5 联调 | WP-C5、WP-C6 | WP-D3 第二轮（DM/Vastbase/SQL Server/ClickHouse）、WP-D5 | 全库实测、Chrome 84 兼容验收 | **M3**：编辑闭环 + 全数据库实测通过 |
| W6 | 缺陷修复 | 缺陷修复 | WP-D2 收尾、WP-D6 | 验收测试、发布评审 | **M4**：验收通过、产出发布包 |

排期假设与弹性：

- 基线按 6 周（30 个工作日）计，总工作量约 61.5 人日，差额由 Agent 并行承担；若希望保留更多缓冲，可把 W5 的 WP-D5 安全评审部分前移到 W4 并行；
- 若有第二名开发人员（前端或后端）全职加入，可压缩至 4 周：W1–W2 完成骨架与管理端，W3–W4 完成浏览与编辑，W5 实测与验收；
- 若首期放弃 P1 数据库（SQL Server、ClickHouse），可减少约 4 人日；
- 真实数据库环境（Oracle 11g、达梦、Vastbase）的获取时间是最大外部依赖，需在 W1 内落实。

### 11.4 迭代节奏

- 每周一次演示 + 一次缺陷分类；P0 缺陷当周修复，P1 缺陷进入下周；
- 每个工作包完成标准：代码合并、单测通过、`make web && make build` 本机编译通过、对应验收条目勾选；
- 接口定义（第 9 章）在 W1 末冻结，后续变更需同步更新本文档。

### 11.5 测试计划

| 层级 | 范围 | 工具 |
|---|---|---|
| 单元测试 | 方言 SQL 生成（8 种数据库 × 分页/排序/筛选/更新/删除）、权限矩阵、加解密、类型转换、CSV 注入防护 | `go test` |
| 集成测试 | API 鉴权链路、编辑事务回滚、乐观锁冲突 | `go test` + SQLite |
| E2E | 登录 → 权限可见性 → 浏览/筛选/排序/分页 → 编辑/删除/提交 → 导出 → 审计 | Playwright，`executablePath` 指向自托管的 Chrome 84 可执行文件（Playwright 自带 Chromium 版本过新，不能用于兼容性验证） |
| 兼容性 | Chrome 84 下逐页截图对比、`getComputedStyle` 抽检、控制台零报错 | Playwright + 人工 |
| 多数据库实测 | 见 11.6 | 真实环境 |

### 11.6 多数据库实测矩阵

每个数据库执行同一套用例并记录结果（通过 / 失败 / 不适用）：

| 用例 | MySQL | Doris | PostgreSQL | Vastbase | Oracle 11g | Oracle 12c+ | DM8 | SQL Server 2012+ | SQL Server 2008 | ClickHouse |
|---|---|---|---|---|---|---|---|---|---|---|
| 测试连接 | | | | | | | | | | |
| 列出模式与表 | | | | | | | | | | |
| 列元数据与主键 | | | | | | | | | | |
| 表/列注释读取 | | | | | | | | | | |
| 敏感列规则匹配（含大小写） | | | | | | | | | | |
| 分页 + 排序 | | | | | | | | | | |
| 文本/数值/日期筛选 | | | | | | | | | | |
| NULL 与二进制展示 | | | | | | | | | | |
| 中文与特殊字符 | | | | | | | | | | |
| 更新单元格 | | | | | | | | | | | |
| 删除行 | | | | | | | | | | | |
| CSV 导出 10 万行 | | | | | | | | | | |

环境来源建议：MySQL / PostgreSQL / Doris / SQL Server / ClickHouse 使用本地 Docker（镜像走内网镜像源）；Oracle 11g 复用现有测试环境；Oracle 12c+、达梦、Vastbase 需提前申请安装介质或虚拟机。

### 11.7 交付物清单

| 类别 | 交付物 |
|---|---|
| 代码 | Go 后端、React 前端、迁移脚本、`vendor/` |
| 构建 | `Makefile`、`.github/workflows/build.yml`、`ci.yml` |
| 产物 | `datascope-linux-amd64.tar.gz`、`datascope-linux-arm64.tar.gz` 及 sha256 |
| 配置 | `config.example.json`、各数据库连接参数说明 |
| 文档 | 部署说明、用户使用说明、管理员手册、数据库实测报告、Chrome 84 兼容性报告 |
| 测试 | 单测与 E2E 用例集、实测矩阵 |

---

## 12. 风险与待实测项

### 12.1 风险清单

| 编号 | 风险 | 影响 | 应对 |
|---|---|---|---|
| R1 | Oracle 11g 认证协商或 `ZHS16GBK` 字符集在纯 Go 驱动下异常 | 必选数据库不可用 | W1 完成驱动 PoC；必要时为 Oracle 增加 `options`（如 `charset`、`trace`）并准备降级方案 |
| R2 | 达梦驱动镜像仓库不可达或版本与服务器不匹配 | 无法构建或连接 | 使用 `vendor/` 固化；记录驱动版本与 DM 最低版本；准备官方 `dm-go-driver.zip` 手动引入路径 |
| R3 | Vastbase 驱动与 PostgreSQL 驱动注册名冲突 | 启动 panic | 使用 `pgx` + openGauss 驱动；代码中禁止引入 `lib/pq`；用 `sql.OpenDB` 显式管理 |
| R4 | Doris 写能力受表模型限制 | 写权限在 Doris 上部分不可用 | 实测并在 UI 按表模型提示"该表不支持编辑" |
| R5 | SQL Server 2008 TLS 兼容问题 | Legacy 环境连不上 | 默认 `encrypt=false`；文档说明补丁要求 |
| R6 | shadcn / Radix 新版本使用了 Chrome 84 不支持的 API | 组件运行时报错 | 锁定版本；E2E 在 Chromium 84 模拟下跑；必要时降级组件版本 |
| R7 | Tailwind v4 / shadcn 新模板默认 oklch | 颜色错乱 | 固定 Tailwind 3.4 与 v3 模板；CI 检查产物不含 `oklch(` |
| R8 | 大表精确 COUNT 慢 | 页面卡顿 | 默认快速模式；计数为用户主动触发并缓存 |
| R9 | 单文件前端体积偏大 | 首屏加载慢 | 预算 ≤ 1.5 MB gzip；按需引入组件与图标 |
| R10 | 客户在共享主机上运行，`config.json` 含密钥 | 密钥泄露 | 文档建议文件权限 600；二期支持环境变量注入或启动时输入主密码 |
| R11 | 真实数据库环境获取滞后 | W4–W5 实测受阻 | W1 内确认环境清单与责任人；先用 Docker 可模拟的库完成主流程 |
| R12 | Chrome 84 可执行文件获取困难 | 兼容性 E2E 无法自动化 | 自托管 Chrome 84 浏览器包供 Playwright `executablePath` 使用；无法获取时降级为人工验收 |

### 12.2 待实测项

| 编号 | 事项 | 验证方法 |
|---|---|---|
| T1 | go-ora v2 连接 Oracle 11g：登录、中文、DATE/TIMESTAMP 精度、CLOB 读取 | PoC 脚本 |
| T2 | go-ora 对 12c+ 的 `OFFSET/FETCH` 与 ROWNUM 两种分页结果一致性 | PoC 脚本 |
| T3 | 达梦驱动：`LIMIT/OFFSET` 支持、元数据视图、大小写敏感参数、含特殊字符密码 | PoC 脚本 |
| T4 | Vastbase：SHA256 认证、元数据查询、与 `pgx` 共存无冲突 | PoC 脚本 |
| T5 | Doris：Unique Key 模型表的 UPDATE/DELETE 行为与限制 | 实测 |
| T6 | SQL Server 2008：`encrypt=false` 连接、`ROW_NUMBER()` 分页 | 实测 |
| T7 | ClickHouse HTTP 接口在离线环境的可用性与分页性能 | 实测 |
| T8 | Radix / shadcn 当前版本在 Chrome 84 的运行情况；CI 中获取并缓存可用的 Chrome 84 可执行文件 | E2E |
| T9 | `vite-plugin-singlefile` 产物在 Chrome 84 的加载与 CSP 兼容 | E2E |
| T10 | 10 万行表翻页与导出性能基线 | 压测脚本 |
| T11 | 获取可在 Playwright 中使用的 Chrome 84 可执行文件并缓存到 CI | 环境准备 |
| T12 | 敏感列规则在不同大小写约定（Oracle/达梦大写、PG 小写、MySQL 随建表）下的匹配与掩码正确性；掩码列不可筛选的拦截 | PoC 脚本 + 单测 |

---

## 13. 验收标准（Definition of Done）

| 编号 | 标准 |
|---|---|
| AC-01 | 7 种必选数据库全部通过 11.6 实测矩阵中的只读用例；MySQL、PostgreSQL、Vastbase、Oracle 11g、Oracle 12c+、达梦的更新与删除用例通过；Doris 的写用例按表模型记录结果并在界面提示 |
| AC-02 | 普通用户在任意接口响应与页面中看不到主机、端口、账号、密码 |
| AC-03 | 权限矩阵三态生效；撤销权限后立即 403/404 |
| AC-04 | 编辑批次：预校验错误一次性返回；事务失败整批回滚；乐观锁冲突有明确提示 |
| AC-05 | CSV 导出 10 万行成功，Excel 打开中文无乱码，公式注入已防护 |
| AC-06 | Chrome 84 下全部页面渲染正确、控制台零报错；产物无外链资源、无 `oklch(` |
| AC-07 | 首次运行自动生成 `config.json` 与 SQLite，内置管理员可登录；`init` 子命令可用 |
| AC-08 | `build.yml` 可分别产出 linux-amd64 / linux-arm64 / all 三种产物，默认 linux-arm64，产物含 sha256 |
| AC-09 | 运行期网络抓包无外网请求 |
| AC-10 | 文档齐全，按文档可在空白 Linux 机器上 10 分钟内完成部署 |
| AC-11 | 用户为某表设置默认排序后，重新登录或更换浏览器仍按该排序打开；另一用户打开同一表不受影响；默认字段被删除后回退自然顺序并有中文提示 |
| AC-12 | 同一用户被授权多个连接时，侧边栏可列出并切换全部连接，且不出现任何连接信息；侧边栏折叠与展开状态在重新登录后恢复 |
| AC-13 | 三段式条件构建器可完成单条件与多条件查询；输入错误有行内中文提示；查询失败在固定提示区显示中文原因与建议，不暴露原始 SQL 或驱动堆栈 |
| AC-14 | 列头与表名按"别名 > 注释 > 原始名"显示，原始名并列可见；别名修改后刷新即生效且不影响查询结果 |
| AC-15 | 普通用户对隐藏列在任何接口、筛选、排序、导出中都不可见；掩码列只返回掩码值、不可筛选排序；管理员可见原值；抓包验证原始值未出服务端 |
| AC-16 | 未授予"可导出"的读/写用户导出按钮置灰且接口 403；授予后可导出；管理员无需额外授权 |
| AC-17 | 查询后重新打开该表不自动应用上次筛选，点击"恢复上次筛选"可还原；清空条件查询后不覆盖已保存的条件 |
| AC-18 | Makefile 验收（按 10.1）：`make` 显示帮助；`make web && make build` 产出本机二进制且 `/api/health` 可访问；`make clean && make build` 自动重建前端；`check-dist` 能拦截 `oklch(` 与外链资源；只改前端源码后执行 `make build` 会提示产物过期 |

---

## 14. 二期候选

| 候选 | 说明 |
|---|---|
| 新增行（INSERT） | 需处理自增主键、默认值、必填校验 |
| 表级 / 行级权限 | 更细的授权粒度 |
| 按用户精细到列的可见性 | 在现有数据源级敏感列规则之上，增加按用户的列可见/掩码策略 |
| 表级只读名单 | 管理员对数据源内某些表强制只读（如字典表、日志表） |
| 只读 SQL 控制台 | 面向有能力的用户，需语句白名单与超时 |
| Excel 导出 | xlsx 多 Sheet |
| OR 条件与条件组 | 复杂筛选（条件分组、嵌套 AND/OR） |
| 管理员级表默认排序 | 对所有用户生效的表级默认排序，用户级设置优先覆盖 |
| 多字段默认排序 | 默认排序支持多个字段与各自方向 |
| Docker 镜像与离线镜像包 | 内网交付 |
| 连接密码主密码保护 | 启动时输入主密码解锁 |
| 收藏表、最近访问 | 工作台效率 |
| 列宽 / 列序 / 冻结列持久化增强 | 已有基础能力可继续扩展 |

---

## 附录 A：config.json 示例

```json
{
  "host": "0.0.0.0",
  "port": 9100,
  "data_dir": "data",
  "db_file": "data/datascope.db",
  "secret_key": "<64 位 hex，init 时自动生成>",
  "log_level": "info",
  "session_ttl_hours": 12,
  "query_timeout_seconds": 30,
  "max_page_size": 500,
  "export_max_rows": 100000,
  "batch_edit_max_cells": 500,
  "batch_delete_max_rows": 200,
  "datasource_pool_size": 4,
  "display_timezone": "Asia/Shanghai",
  "login_max_failures": 5,
  "login_lock_minutes": 5,
  "mask_keep_prefix": 3,
  "mask_keep_suffix": 4
}
```

字段说明：`host`/`port` 监听地址；`data_dir` 运行数据目录；`db_file` 元数据库路径；`secret_key` 连接密码加密密钥来源；`display_timezone` 带时区类型与快捷日期区间的展示时区；`login_*` 登录限流参数；`mask_keep_*` 掩码列保留的首尾字符数；其余为可调上限。

## 附录 B：Chrome 84 兼容性检查清单

**禁止使用的 CSS 特性（Chrome 84 不支持）**：`oklch()` / `lab()` / `color-mix()`、`:has()`、`:is()` / `:where()`、容器查询 `@container`、CSS 嵌套、`@layer`、`aspect-ratio`、`inset` 简写、`:focus-visible`、`accent-color`、`scrollbar-gutter`、`overflow: clip`。注意：`gap` 在 flex 布局中自 Chrome 84 起才支持，可用但需回归确认。

**禁止使用的 JS 特性（Chrome 84 不支持）**：逻辑赋值运算符（`??=`、`||=`、`&&=`）、`Array.prototype.at`、`Object.hasOwn`、`structuredClone`、`findLast` / `findLastIndex`、`replaceAll`（需 polyfill 或避免）、`Promise.any`、顶层 `await`、`crypto.randomUUID`、`Error.cause`、正则 `d` 标志、`Intl.Segmenter`。

**允许使用**：CSS 变量、Grid、`position: sticky`、`backdrop-filter`、`clamp()` / `min()` / `max()`、`color-scheme`、逻辑属性（`margin-inline` 等）、可选链与空值合并（Chrome 80+）、动态 `import()`（但本项目为单文件不使用）、`ResizeObserver`、`IntersectionObserver`。

**工程约束**：Vite `build.target: ['chrome84']`；`browserslist: ["chrome 84"]`；ESLint 启用 `eslint-plugin-compat`；CI 脚本检查产物不含 `oklch(` 与外链 `http(s)://`。

## 附录 C：数据库方言差异速查

| 数据库 | 占位符 | 标识符引用 | 分页语法 | 元数据来源 |
|---|---|---|---|---|
| MySQL / Doris | `?` | `` ` `` | `LIMIT n OFFSET m` | `information_schema` |
| PostgreSQL | `$1` | `"` | `LIMIT n OFFSET m` | `information_schema` / `pg_catalog` |
| Vastbase | `$1` | `"` | `LIMIT n OFFSET m` | `information_schema` |
| Oracle 12c+ | `:1` | `"` | `OFFSET m ROWS FETCH NEXT n ROWS ONLY` | `ALL_TAB_COLUMNS` / `ALL_CONSTRAINTS` |
| Oracle 11g | `:1` | `"` | `ROWNUM` 子查询 | 同上 |
| 达梦 DM8 | `?` 或 `:1` | `"` | `LIMIT n OFFSET m`（需实测） | 系统视图（需实测） |
| SQL Server 2012+ | `@p1` | `[]` | `OFFSET m ROWS FETCH NEXT n ROWS ONLY` | `INFORMATION_SCHEMA` |
| SQL Server 2005–2008 | `@p1` | `[]` | `ROW_NUMBER()` 子查询 | `INFORMATION_SCHEMA` |
| ClickHouse | `$1` 或 `?`（按接口） | `` ` `` 或 `"` | `LIMIT n OFFSET m` | `system.tables` / `system.columns` |

排序与筛选中的列名一律来自元数据白名单；值一律参数绑定；无参数绑定能力的接口（如部分 ClickHouse HTTP 模式）必须使用驱动提供的转义函数。

## 附录 D：Makefile 参考实现

与 10.1 规格配套，可直接作为 `Makefile` 放在仓库根目录；配方行必须使用制表符缩进。

```make
# DataScope Makefile —— 开发与构建入口（规格见需求文档 10.1）
SHELL          := /bin/bash
.SHELLFLAGS    := -eu -o pipefail -c

GO             ?= go
NPM            ?= npm
MAKE           ?= make

MODULE         := datascope
BIN_DIR        := bin
WEB_DIR        := web
WEB_DIST       := $(WEB_DIR)/dist
WEB_INDEX      := $(WEB_DIST)/index.html
CHECK_DIST_FLAGS ?=

# 动态探测本机目标；外部传入 GOOS/GOARCH 时尊重外部值（CI 用法）
GOOS           ?= $(shell $(GO) env GOOS)
GOARCH         ?= $(shell $(GO) env GOARCH)
export CGO_ENABLED := 0

BIN_EXT        := $(if $(filter windows,$(GOOS)),.exe,)
BINARY         := $(BIN_DIR)/$(MODULE)-$(GOOS)-$(GOARCH)$(BIN_EXT)

VERSION        ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
BUILD_DATE     := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
LDFLAGS        := -s -w -X main.version=$(VERSION) -X main.buildDate=$(BUILD_DATE)

.DEFAULT_GOAL  := help
.PHONY: help dev web build release build-all check-dist test lint format tidy vendor init run clean

help: ## 显示所有可用目标
	@echo "DataScope（目标：$(GOOS)/$(GOARCH)，CGO_ENABLED=0）"
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

dev: ## 并行启动 Go 服务(:9100)与 Vite 开发服务器(:5173，/api 代理到 Go)
	@trap 'kill 0' INT TERM EXIT; \
	$(GO) run . serve & \
	(cd $(WEB_DIR) && $(NPM) run dev) & \
	wait || true

web: ## 构建前端单文件到 web/dist/index.html（首次自动 npm install）
	@if [ ! -d $(WEB_DIR)/node_modules ]; then (cd $(WEB_DIR) && $(NPM) install); fi
	cd $(WEB_DIR) && $(NPM) run build
	@$(MAKE) --no-print-directory check-dist

build: $(WEB_INDEX) ## 编译当前机器目标（自动探测 GOOS/GOARCH）
	@$(MAKE) --no-print-directory check-dist || echo "[build] ⚠ 前端产物检查未通过，继续编译（见上方提示）"
	@mkdir -p $(BIN_DIR)
	$(GO) build -trimpath -ldflags "$(LDFLAGS)" -o $(BINARY) .
	@echo "[build] -> $(BINARY) (version=$(VERSION))"

$(WEB_INDEX):
	@echo "[build] 未找到前端产物，先执行 make web"
	@$(MAKE) --no-print-directory web

release: web build ## 发布前完整自检：前端构建 + 编译 + 严格产物检查
	@$(MAKE) --no-print-directory check-dist CHECK_DIST_FLAGS=--strict

build-all: ## 交叉编译 linux-amd64 与 linux-arm64（发布用）
	$(MAKE) build GOOS=linux GOARCH=amd64
	$(MAKE) build GOOS=linux GOARCH=arm64

check-dist: ## 检查前端产物：存在、无外链、无 oklch()、是否过期
	@node $(WEB_DIR)/scripts/check-dist.mjs $(CHECK_DIST_FLAGS)

test: ## go test + vitest
	$(GO) test ./...
	cd $(WEB_DIR) && $(NPM) run test

lint: ## go vet + golangci-lint（未安装则跳过）+ 前端类型检查
	$(GO) vet ./...
	@if command -v golangci-lint >/dev/null 2>&1; then golangci-lint run; \
	else echo "[lint] golangci-lint 未安装，跳过。安装：go install github.com/golangci/golangci-lint/cmd/golangci-lint@latest"; fi
	cd $(WEB_DIR) && $(NPM) run lint

format: ## gofmt
	$(GO) fmt ./...

tidy: ## go mod tidy + npm install
	$(GO) mod tidy
	cd $(WEB_DIR) && $(NPM) install

vendor: ## 生成 vendor 目录，供内网离线构建
	$(GO) mod tidy
	$(GO) mod vendor

init: ## 生成 config.json（默认监听 0.0.0.0:9100，自动生成 secret_key）
	$(GO) run . init

run: build ## 编译并运行本机二进制
	./$(BINARY) serve

clean: ## 清理构建产物（保留 node_modules）
	rm -rf $(BIN_DIR) $(WEB_DIST)
	@mkdir -p $(WEB_DIST) && touch $(WEB_DIST)/.gitkeep
```

配套的仓库约定：

```gitignore
/bin/
/config.json
/data/
*.log
/web/dist/*
!/web/dist/.gitkeep
/web/node_modules/
```

前端 `package.json` 需提供以下脚本供 Makefile 调用：`dev`（`vite`）、`build`（`tsc --noEmit && vite build`）、`test`（`vitest run`）、`lint`（`tsc --noEmit`，引入 ESLint 后追加）；`vite.config.ts` 中设置 `test.passWithNoTests: true`、`build.target: ['chrome84']`、`server.proxy['/api']` 指向 `http://localhost:9100`。

---

*文档结束。评审通过后冻结当前版本，后续变更以变更记录形式追加。*

> （注：部分内容由豆包 AI 生成）