export interface DriverOptionChoice {
  value: string
  label: string
}

export type DriverOptionField =
  | {
      kind: 'select'
      key: string
      label: string
      defaultValue: string
      choices: DriverOptionChoice[]
    }
  | {
      kind: 'bool'
      key: string
      label: string
      description?: string
      defaultValue: boolean
    }

export interface DriverGuide {
  title: string
  summary: string
  tips: string[]
  dbLabel: string
  dbPlaceholder: string
  dbHint?: string
  hostPlaceholder: string
  jsonExample: string
  options: DriverOptionField[]
  forceReadOnly?: boolean
}

const SSL_MODE_MYSQL: DriverOptionField = {
  kind: 'select',
  key: 'sslmode',
  label: 'SSL 模式（sslmode）',
  defaultValue: 'default',
  choices: [
    { value: 'default', label: '默认（不启用 TLS）' },
    { value: 'require', label: 'require（启用 SSL/TLS）' },
    { value: 'skip-verify', label: 'skip-verify（启用 TLS 并跳过证书校验）' },
  ],
}

/**
 * 返回指定数据库类型的表单引导与常用参数定义。
 * opts 传当前解析后的高级选项对象（用于根据连接方式动态调整标签与提示）。
 */
export function getDriverGuide(driver: string, opts?: Record<string, any>): DriverGuide {
  const o = opts || {}
  switch (driver) {
    case 'mysql':
      return {
        title: 'MySQL 接入要点',
        summary: '默认端口 3306，使用 MySQL 原生协议连接，字符集固定为 utf8mb4。',
        dbLabel: '数据库名',
        dbPlaceholder: '例如 dsdb',
        dbHint: '默认连接库名；左侧仍会列出该账号可见的其他业务库',
        hostPlaceholder: '127.0.0.1 或域名',
        jsonExample: '{"include_schemas":["dsdb"]}',
        options: [SSL_MODE_MYSQL],
        tips: [
          '库名与模式：左侧按“模式（Schema）= 数据库名”分组展示非系统库（information_schema、mysql、sys 等自动隐藏）。',
          '只开放部分库：在下方高级选项中配置 include_schemas（只显示这些库）或 exclude_schemas（排除指定库），支持数组或英文逗号分隔字符串。',
          'SSL 与超时：默认不启用 TLS，可在下方选择 SSL 模式；连接超时固定 10 秒，查询超时由服务端全局配置 query_timeout_seconds 控制。',
        ],
      }
    case 'doris':
      return {
        title: 'Apache Doris 接入要点',
        summary: '默认端口 9030（FE 的 MySQL 查询端口，注意不是 8030 Web 管理端口）。',
        dbLabel: '数据库名',
        dbPlaceholder: '例如 doris_db',
        dbHint: '填写默认连接的 Doris 数据库名',
        hostPlaceholder: 'FE 节点 IP 或域名',
        jsonExample: '{"include_schemas":["doris_db"]}',
        options: [SSL_MODE_MYSQL],
        tips: [
          '连接端口：请填写 FE 的 query_port（默认 9030），不是 FE Web UI 的 8030。',
          '编辑能力：仅 Unique Key 模型表支持在线更新（按 Key 列识别），Duplicate / Aggregate Key 模型表仅支持只读浏览。',
          '生产保护：用于报表查询建议在下方开启“只读数据源”；库过滤可用 include_schemas / exclude_schemas。',
        ],
      }
    case 'postgres':
      return {
        title: 'PostgreSQL 接入要点',
        summary: '默认端口 5432；先连接到指定数据库（Database），再加载该库内的模式（Schema）。',
        dbLabel: '数据库名（Database）',
        dbPlaceholder: '例如 postgres 或业务库名',
        dbHint: '左侧“模式”将展示这个数据库里的 Schema',
        hostPlaceholder: '127.0.0.1 或域名',
        jsonExample: '{"include_schemas":["public"]}',
        options: [
          {
            kind: 'select',
            key: 'sslmode',
            label: 'SSL 模式（sslmode）',
            defaultValue: 'prefer',
            choices: [
              { value: 'prefer', label: 'prefer（优先 SSL，不支持则回退，默认）' },
              { value: 'disable', label: 'disable（不使用 SSL，内网常用）' },
              { value: 'require', label: 'require（强制使用 SSL）' },
            ],
          },
        ],
        tips: [
          '库与 Schema 关系：PostgreSQL 连接建立在单个 Database 上，左侧展示该库中的 Schema（pg_catalog、information_schema 等自动隐藏）。',
          '多库接入：如需访问同一实例上的另一个数据库，请为该数据库单独新建一个数据源。',
          'Schema 过滤：可用 include_schemas（只开放指定 Schema）或 exclude_schemas（排除指定 Schema）控制用户可见范围。',
        ],
      }
    case 'vastbase':
      return {
        title: 'Vastbase G100 接入要点',
        summary: '默认端口 5432，使用 openGauss 兼容协议连接 Vastbase G100。',
        dbLabel: '数据库名（Database）',
        dbPlaceholder: '例如 vastbase 或业务库名',
        dbHint: '先连接该数据库，再展示其中的业务 Schema',
        hostPlaceholder: '127.0.0.1 或域名',
        jsonExample: '{"include_schemas":["public"]}',
        options: [
          {
            kind: 'select',
            key: 'sslmode',
            label: 'SSL 模式（sslmode）',
            defaultValue: 'disable',
            choices: [
              { value: 'disable', label: 'disable（不使用 SSL，默认）' },
              { value: 'prefer', label: 'prefer（优先 SSL）' },
              { value: 'require', label: 'require（强制 SSL）' },
            ],
          },
        ],
        tips: [
          '库与 Schema：连接指定数据库后，左侧列出其中的 Schema（自动隐藏 pg_catalog、dbe_perf 等系统 Schema）。',
          'SSL 默认值：Vastbase 驱动默认 sslmode=disable；若服务端强制开启 SSL，请改为 prefer 或 require。',
          'Schema 过滤：可用 include_schemas / exclude_schemas 精确控制用户可浏览的模式范围。',
        ],
      }
    case 'oracle': {
      const conn = String(o.oracle_conn || 'service').toLowerCase() === 'sid' ? 'sid' : 'service'
      return {
        title: 'Oracle 11g / 12c+ 接入要点',
        summary: '默认端口 1521，纯 Go 驱动直连（无需在服务器安装 Oracle 客户端或 Instant Client）。',
        dbLabel: conn === 'sid' ? 'SID' : '服务名（Service Name）',
        dbPlaceholder: conn === 'sid' ? '例如 XE 或 ORCL' : '例如 XE、ORCL 或 orclpdb1',
        dbHint: conn === 'sid' ? '当前按 SID 连接（填实例 SID，不是用户名/Schema 名）' : '当前按 Service Name 连接（填实例服务名，如 XE，不是用户名/Schema 名）',
        hostPlaceholder: '127.0.0.1 或数据库主机域名',
        jsonExample: '{"include_schemas":["APPUSER"]}',
        options: [
          {
            kind: 'select',
            key: 'oracle_conn',
            label: '连接方式',
            defaultValue: 'service',
            choices: [
              { value: 'service', label: 'Service Name（服务名，默认）' },
              { value: 'sid', label: 'SID（实例标识）' },
            ],
          },
          {
            kind: 'select',
            key: 'oracle_compat',
            label: '版本兼容（分页方式）',
            defaultValue: '11g',
            choices: [
              { value: '11g', label: '11g 及以上通用（ROWNUM，默认）' },
              { value: '12c', label: '仅 12c 及以上（OFFSET/FETCH）' },
            ],
          },
          {
            kind: 'bool',
            key: 'ssl',
            label: '启用 SSL 连接（ssl）',
            description: '需要服务端配置 TCPS/SSL 监听',
            defaultValue: false,
          },
        ],
        tips: [
          `当前连接方式：按 ${conn === 'sid' ? 'SID' : 'Service Name'} 连接，请在下方“${conn === 'sid' ? 'SID' : '服务名（Service Name）'}”栏填写${conn === 'sid' ? '实例 SID（如 XE、ORCL）' : '实例服务名（如 XE、ORCL 或 PDB 服务名 orclpdb1）'}；注意它不是用户名或 Schema 名（例如 Oracle XE 常填 XE，连接后左侧模式才显示 DEV）。`,
          '分页兼容默认通用：默认使用 ROWNUM 分页，Oracle 11g、12c、19c 均可直接使用；只有明确要 OFFSET/FETCH 且目标为 12c 及以上时才切换。',
          'Schema 范围：左侧列出该账号可访问的用户（Schema），SYS、SYSTEM 等系统用户默认隐藏；可用 include_schemas 只开放指定业务用户（如 ["APPUSER"]）。',
        ],
      }
    }
    case 'dm':
      return {
        title: '达梦 DM8 接入要点',
        summary: '默认端口 5236；达梦的连接串中此“库名”位置填写的是默认模式（Schema）名。',
        dbLabel: '默认模式名（Schema）',
        dbPlaceholder: '例如 SYSDBA 或业务 Schema 名',
        dbHint: '通常填写业务 Schema 名，或与登录用户名一致',
        hostPlaceholder: '127.0.0.1 或数据库主机域名',
        jsonExample: '{"include_schemas":["APPUSER"]}',
        options: [],
        tips: [
          '模式名怎么填：达梦通常一个用户对应一个同名 Schema，建议填写业务 Schema 名（如 APPUSER）或登录账号的默认模式。',
          '系统模式隐藏：SYS、SYSAUDITOR、SYSJOB 等系统模式会自动隐藏，不在左侧展示。',
          '只开放指定模式：推荐在高级选项中配置 {"include_schemas":["APPUSER"]}，客户登录后只看到指定业务 Schema。',
        ],
      }
    case 'sqlserver':
      return {
        title: 'SQL Server 接入要点',
        summary: '默认端口 1433；主机地址支持 IP/主机名 或 主机名\\实例名 两种写法。',
        dbLabel: '数据库名',
        dbPlaceholder: '例如 master 或业务库名',
        dbHint: '数据库名（非 Schema 名；dbo 等 Schema 会自动加载）',
        hostPlaceholder: '127.0.0.1 或 主机名\\实例名',
        jsonExample: '{"include_schemas":["dbo"]}',
        options: [
          {
            kind: 'select',
            key: 'sqlserver_compat',
            label: '版本兼容（分页方式）',
            defaultValue: '2012',
            choices: [
              { value: '2012', label: '2012 及以上（OFFSET/FETCH，默认）' },
              { value: '2008', label: '2008（ROW_NUMBER 分页）' },
            ],
          },
          {
            kind: 'select',
            key: 'encrypt',
            label: '连接加密（encrypt）',
            defaultValue: 'false',
            choices: [
              { value: 'false', label: 'false（不强制加密，默认）' },
              { value: 'true', label: 'true（强制加密连接）' },
            ],
          },
        ],
        tips: [
          '实例与端口：主机可写 192.168.1.10\\SQLEXPRESS（反斜杠分隔实例名）；因需指定端口，请填写该实例实际的 TCP 端口（可在 SQL Server 配置管理器中查看），否则填了实例名也会因端口不对连不上。',
          'SQL Server 2008 必读：2008 不支持 OFFSET/FETCH，请将下方“版本兼容”选为 2008（自动使用 ROW_NUMBER() 分页）。',
          '证书与 Schema：驱动默认开启 TrustServerCertificate（内网自签证书可直接连接）；dbo 等业务 Schema 正常显示，sys 与 db_* 系统账户已隐藏。',
        ],
      }
    case 'clickhouse':
      return {
        title: 'ClickHouse 接入要点（只读）',
        summary: '通过 HTTP 接口连接，默认端口 8123；ClickHouse 驱动固定只读。',
        dbLabel: '数据库名',
        dbPlaceholder: '例如 default',
        dbHint: '默认连接库；左侧仍会列出该账号可见的其他非系统库',
        hostPlaceholder: '127.0.0.1 或 ClickHouse 节点域名',
        jsonExample: '{"include_schemas":["default"]}',
        forceReadOnly: true,
        options: [
          {
            kind: 'bool',
            key: 'secure',
            label: '启用 HTTPS（secure）',
            description: '开启后通常需将端口改为 8443',
            defaultValue: false,
          },
        ],
        tips: [
          '端口区分：HTTP 默认 8123（非 native TCP 的 9000 端口）；开启下方“HTTPS（secure）”后通常改为 8443。',
          '固定只读：所有用户（含管理员）都不能在界面上编辑或删除 ClickHouse 数据，适合预览与分析。',
          '库过滤：默认隐藏 system、INFORMATION_SCHEMA 等系统库，可用 include_schemas 只展示指定业务库。',
        ],
      }
    default:
      return {
        title: `${driver || '数据库'} 接入要点`,
        summary: '请填写连接地址、端口、库名与账号密码，保存前建议先点击“测试连接”。',
        dbLabel: '库名 / 服务名',
        dbPlaceholder: '例如 dsdb',
        hostPlaceholder: '127.0.0.1 或域名',
        jsonExample: '{"include_schemas":["public"]}',
        options: [],
        tips: [
          '高级选项（可选）：支持 include_schemas / exclude_schemas 控制模式显示范围。',
          '提示：可先点击底部“测试连接”验证网络、账号与权限，通过后再创建数据源。',
        ],
      }
  }
}

export function parseOptionsText(text: string): { ok: boolean; value: Record<string, any> } {
  const t = (text || '').trim()
  if (!t) return { ok: true, value: {} }
  try {
    const v = JSON.parse(t)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, value: {} }
    return { ok: true, value: v }
  } catch {
    return { ok: false, value: {} }
  }
}

export function getOptionString(opts: Record<string, any>, key: string, def: string): string {
  const v = opts[key]
  if (typeof v === 'string' && v.trim() !== '') return v.trim()
  if (typeof v === 'boolean' || typeof v === 'number') return String(v)
  return def
}

export function getOptionBool(opts: Record<string, any>, key: string): boolean {
  const v = opts[key]
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1'
  return false
}

/** 获取 select 类型参数的当前选项（若 JSON 中是不在候选里的自定义值则回退到默认选项展示） */
export function getSelectOptionValue(opts: Record<string, any>, field: Extract<DriverOptionField, { kind: 'select' }>): string {
  const raw = getOptionString(opts, field.key, field.defaultValue)
  return field.choices.some((c) => c.value === raw) ? raw : field.defaultValue
}

/**
 * 更新某个结构化参数：等于默认值时从 JSON 中移除该键，否则写入。
 * 当前 JSON 非法时返回 null（不覆盖用户正在编辑的内容）。
 */
export function applyOptionChange(
  text: string,
  key: string,
  value: any,
  defaultValue: any,
): string | null {
  const parsed = parseOptionsText(text)
  if (!parsed.ok) return null
  const next: Record<string, any> = { ...parsed.value }
  if (value === undefined || value === '' || value === defaultValue) {
    delete next[key]
  } else {
    next[key] = value
  }
  return Object.keys(next).length > 0 ? JSON.stringify(next, null, 2) : ''
}

/**
 * 将示例 JSON 合入高级选项文本（不覆盖已存在的同名键）。
 * 当前文本非法时返回 null。
 */
export function mergeJsonExample(text: string, example: string): string | null {
  const cur = parseOptionsText(text)
  const ex = parseOptionsText(example)
  if (!cur.ok || !ex.ok) return null
  const next: Record<string, any> = { ...cur.value }
  Object.keys(ex.value).forEach((k) => {
    if (!(k in next)) next[k] = ex.value[k]
  })
  return JSON.stringify(next, null, 2)
}

/** 供列表/详情显示的干净驱动名称（只追加一次“（只读）”） */
export function driverDisplayLabel(d: { label: string; read_only?: boolean }): string {
  const base = d.label || ''
  if (d.read_only && base.indexOf('只读') < 0) return `${base}（只读）`
  return base
}
