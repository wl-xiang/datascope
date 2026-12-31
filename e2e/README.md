# DataScope E2E 测试（Playwright）

端到端测试覆盖认证与登录锁定、管理后台、数据浏览/排序/筛选/导出、数据编辑/冲突/删除、权限与敏感列、验收项（控制台无报错/无外链、导出权限、默认排序失效回退、多连接与侧边栏状态），以及用户批量导入、数据源参数表单引导与表格交互增强（单元格复制、字段搜索、日期比较符、分页显示、列显示批量应用）。

## 前置条件

1. **PostgreSQL 测试库**：默认连接 `127.0.0.1:55432`，库 `dsdb`，用户 `ds`，密码 `dspass123`。可用 Docker 启动：

   ```bash
   docker run -d --name ds-postgres -p 55432:5432 \
     -e POSTGRES_USER=ds -e POSTGRES_PASSWORD=dspass123 -e POSTGRES_DB=dsdb \
     postgres:15-alpine
   ```

2. **灌入种子数据**（会重建测试表；每次重置 E2E 环境都需执行）：

   ```bash
   docker exec -i ds-postgres psql -v ON_ERROR_STOP=1 -U ds -d dsdb < e2e/seed.sql
   ```

3. **编译并启动被测服务端**：

   ```bash
   make web && make build
   # 准备一个独立数据目录与配置（示例）
   mkdir -p /tmp/ds-e2e/data
   cat > /tmp/ds-e2e/config.json <<'JSON'
   {
     "host": "127.0.0.1",
     "port": 9199,
     "data_dir": "/tmp/ds-e2e/data",
     "db_file": "/tmp/ds-e2e/data/datascope.db",
     "secret_key": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
   }
   JSON
   ./bin/datascope-linux-amd64 serve --config /tmp/ds-e2e/config.json > /tmp/ds-e2e/server.log 2>&1 &
   ```

   服务首次启动会初始化管理员 `admin` / `admin@1234`。

4. **安装 E2E 依赖**：

   ```bash
   cd e2e && npm ci
   ```

   测试默认使用 Playwright Chromium；若本机缓存的 Chromium 版本与 Playwright 不匹配，可通过环境变量 `DS_CHROMIUM_PATH=/path/to/chrome` 指定可执行文件（`playwright.config.ts` 也内置了常见缓存路径探测）。

## 运行

```bash
cd e2e
DS_BASE_URL=http://127.0.0.1:9199 npx playwright test
```

- `global-setup.ts` 会自动登录管理员、删除并重建主测试数据源 `E2E订单库`（连接上面的 PostgreSQL），并验证连通性。由于会重建数据源（清空其权限/别名/规则/偏好），请**整套按 01→06 顺序运行**，不要单独依赖前序用例写入的数据（`06-ac.spec.ts` 已尽量自包含）。
- 数据源名可通过 `DS_E2E_DS_NAME` 覆盖；PostgreSQL 配置可通过环境变量 `DS_PG_HOST` / `DS_PG_PORT` / `DS_PG_DATABASE` / `DS_PG_USER` / `DS_PG_PASSWORD` 覆盖（见 `global-setup.ts`）；管理员账号可通过 `DS_ADMIN_USER` / `DS_ADMIN_PASSWORD` 覆盖。
- `06-ac.spec.ts` 的“默认排序失效回退”用例会在元数据库中直接模拟失效偏好，需能访问服务端的 SQLite 文件，默认路径 `/tmp/ds-e2e/data/datascope.db`，可用 `DS_DB_PATH` 覆盖。

查看 HTML 报告：

```bash
npx playwright show-report
```

## 用例文件

| 文件 | 覆盖内容 |
| --- | --- |
| `tests/01-auth.spec.ts` | 登录校验、初始密码提示、登出、改密、连续失败锁定 |
| `tests/02-admin.spec.ts` | 用户管理、数据源 UI 新建/测试/改名/删除、显示名、敏感列规则、权限矩阵、审计日志 |
| `tests/03-browse.spec.ts` | 侧栏与别名、长文本全文、单列/Shift 多列排序、分页/页码跳转/页大小、列显隐与默认排序、多条件筛选与校验、恢复上次筛选、CSV 导出（BOM/公式防护/CRLF） |
| `tests/04-edit.spec.ts` | 编辑暂存/提交/校验/置 NULL/撤销、乐观锁冲突、离开保护、单删与批量删除 |
| `tests/05-perms.spec.ts` | 管理员原值可见、只读用户掩码/隐藏列/导出掩码/接口 403、无授权用户 404 不泄露存在性 |
| `tests/06-ac.spec.ts` | 控制台与网络无外链（AC-06/09）、导出权限（AC-16）、默认排序失效与用户隔离（AC-11）、多连接切换与侧边栏状态/普通用户接口不泄露连接信息（AC-02/12） |
| `tests/07-import-and-ds-guide.spec.ts` | 用户批量导入（模板下载、逐行参数与重名校验、原子拒绝/成功导入、审计日志）；数据源下拉标签不重复、黄色全宽提示框、8 类数据库专属标签/参数控件联动与深浅色模式（可独立重复运行） |
| `tests/08-ux-and-scopes.spec.ts` | 八项新需求：favicon 与数据库密码显隐、弹窗动画无漂移掉帧、顶栏/侧栏圆角与主题色、侧边栏按钮位置稳定、连接/Schema/表三级细粒度授权、筛选单行排布与悬停全文、浮层 Escape 分层关闭 |
| `tests/09-table-interactions.spec.ts` | 表格交互增强：单元格悬停复制（剪贴板内容=原始值）、筛选字段下拉搜索框、日期条件含大于等于/小于等于、分页页码不截断、列显示勾选后一键应用（勾选阶段零请求） |

## 常见问题

- **Chromium 启动失败**：确认已执行 `cd e2e && npx playwright install chromium`，或设置 `DS_CHROMIUM_PATH` 指向本机 Chrome/Chromium 可执行文件。
- **端口占用**：修改配置中的 `port`，运行时同步设置 `DS_BASE_URL`。
- **PostgreSQL 未就绪**：等待容器启动后重试灌入 `seed.sql` 并确认 `docker exec ds-postgres pg_isready -U ds`。
- **数据库状态污染**：清空服务端数据目录并重新灌入 `seed.sql` 后重启服务，再运行整套测试。
