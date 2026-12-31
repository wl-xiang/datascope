import type {
  AuditLog, Column, ColumnRule, Connection, DatasourceAdmin, DriverInfo, EditIssue, EditResultItem,
  Filter, LabelItem, Me, PermEntry, PermScope, PermGrantGroup, QueryResult, SchemaInfo, SidebarState, Sort, TableInfo, TablePref,
  UserImportReport, UserItem,
} from './types'

export class ApiError extends Error {
  status: number
  code: string
  details: any
  constructor(status: number, code: string, message: string, details?: any) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

interface RequestOpts {
  signal?: AbortSignal
}

async function request<T>(method: string, path: string, body?: any, opts?: RequestOpts): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'datascope' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: opts?.signal,
    })
  } catch (e: any) {
    if (e && e.name === 'AbortError') throw e
    throw new ApiError(0, 'network_error', '网络连接失败，请检查网络或服务是否正常运行')
  }
  const ct = res.headers.get('content-type') || ''
  let payload: any = null
  if (ct.indexOf('application/json') >= 0) {
    try {
      payload = await res.json()
    } catch {
      payload = null
    }
  }
  if (!res.ok) {
    const err = payload && payload.error
    const code = (err && err.code) || 'error'
    const message = (err && err.message) || `请求失败（${res.status}）`
    if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/me') {
      window.dispatchEvent(new CustomEvent('ds:unauthorized'))
    }
    throw new ApiError(res.status, code, message, err && err.details)
  }
  return (payload && payload.data) as T
}

const enc = encodeURIComponent

function tablePath(dsId: string, schema: string, table: string) {
  return `/api/datasources/${enc(dsId)}/tables/${enc(schema)}/${enc(table)}`
}

export const api = {
  // auth
  login: (username: string, password: string) => request<Me>('POST', '/api/auth/login', { username, password }),
  logout: () => request<{ ok: boolean }>('POST', '/api/auth/logout', {}),
  me: () => request<Me>('GET', '/api/me'),
  changePassword: (old_password: string, new_password: string) =>
    request<{ ok: boolean }>('POST', '/api/me/password', { old_password, new_password }),
  drivers: () => request<{ drivers: DriverInfo[] }>('GET', '/api/meta/drivers'),

  // users
  listUsers: (q?: string) => request<{ items: UserItem[] }>('GET', `/api/admin/users${q ? '?q=' + enc(q) : ''}`),
  createUser: (payload: { username: string; display_name: string; password: string; role: string }) =>
    request<UserItem>('POST', '/api/admin/users', payload),
  previewUserImport: (csv: string) =>
    request<UserImportReport>('POST', '/api/admin/users/import/preview', { csv }),
  importUsers: (csv: string) =>
    request<{ count: number; items: UserItem[] }>('POST', '/api/admin/users/import', { csv }),
  updateUser: (id: string, payload: { display_name?: string; role?: string; enabled?: boolean }) =>
    request<UserItem>('PATCH', `/api/admin/users/${enc(id)}`, payload),
  resetPassword: (id: string, password: string) =>
    request<{ ok: boolean }>('POST', `/api/admin/users/${enc(id)}/reset-password`, { password }),

  // datasources admin
  adminListDS: () => request<{ items: DatasourceAdmin[] }>('GET', '/api/admin/datasources'),
  adminGetDS: (id: string) => request<DatasourceAdmin>('GET', `/api/admin/datasources/${enc(id)}`),
  createDS: (payload: any) => request<DatasourceAdmin>('POST', '/api/admin/datasources', payload),
  updateDS: (id: string, payload: any) => request<DatasourceAdmin>('PATCH', `/api/admin/datasources/${enc(id)}`, payload),
  deleteDS: (id: string) => request<{ ok: boolean }>('DELETE', `/api/admin/datasources/${enc(id)}`),
  testDS: (payload: any) => request<{ ok: boolean; elapsed_ms: number; error?: string }>('POST', '/api/admin/datasources/test', payload),

  // labels & rules
  getLabels: (dsId: string) => request<{ items: LabelItem[] }>('GET', `/api/admin/datasources/${enc(dsId)}/labels`),
  putLabels: (dsId: string, labels: LabelItem[]) =>
    request<{ count: number }>('PUT', `/api/admin/datasources/${enc(dsId)}/labels`, { labels }),
  listRules: (dsId: string) => request<{ items: ColumnRule[] }>('GET', `/api/admin/datasources/${enc(dsId)}/column-rules`),
  addRule: (dsId: string, payload: { schema_pattern: string; table_pattern: string; column_pattern: string; mode: string }) =>
    request<ColumnRule>('POST', `/api/admin/datasources/${enc(dsId)}/column-rules`, payload),
  deleteRule: (dsId: string, ruleId: number) =>
    request<{ ok: boolean }>('DELETE', `/api/admin/datasources/${enc(dsId)}/column-rules/${ruleId}`),

  // permissions & audit
  getPerms: () =>
    request<{
      users: { id: string; username: string; display_name: string; enabled: boolean }[]
      datasources: { id: string; name: string; driver: string; enabled: boolean; read_only: boolean }[]
      entries: PermEntry[]
      scopes?: PermScope[]
    }>('GET', '/api/admin/permissions'),
  putPerms: (payload: PermEntry[] | { grants: PermGrantGroup[] }) =>
    request<{ ok: boolean; updated: number; scopes: number }>('PUT', '/api/admin/permissions', Array.isArray(payload) ? { entries: payload } : payload),
  auditLogs: (params: Record<string, string>) => {
    const q = Object.keys(params)
      .filter((k) => params[k] !== '' && params[k] !== undefined)
      .map((k) => `${enc(k)}=${enc(params[k])}`)
      .join('&')
    return request<{ items: AuditLog[]; total: number; page: number; page_size: number }>('GET', `/api/audit-logs${q ? '?' + q : ''}`)
  },

  // browse
  listDatasources: () => request<{ items: Connection[] }>('GET', '/api/datasources'),
  schemas: (dsId: string) => request<{ items: SchemaInfo[] }>('GET', `/api/datasources/${enc(dsId)}/schemas`),
  tables: (dsId: string, schema: string, q?: string) =>
    request<{ items: TableInfo[] }>('GET', `/api/datasources/${enc(dsId)}/tables?schema=${enc(schema)}${q ? '&q=' + enc(q) : ''}`),
  searchTables: (q: string) =>
    request<{
      items: {
        ds_id: string
        ds_name: string
        schema: string
        schema_display_name: string
        name: string
        display_name: string
      }[]
    }>('GET', `/api/datasources/search?q=${enc(q)}`),
  columns: (dsId: string, schema: string, table: string) =>
    request<{ items: Column[]; primary_key: string[]; editable: boolean; can_export?: boolean; table_display_name: string }>('GET', `${tablePath(dsId, schema, table)}/columns`),
  query: (dsId: string, schema: string, table: string, body: any, signal?: AbortSignal) =>
    request<QueryResult>('POST', `${tablePath(dsId, schema, table)}/query`, body, { signal }),
  count: (dsId: string, schema: string, table: string, filters: Filter[]) =>
    request<{ count: number; cached: boolean }>('POST', `${tablePath(dsId, schema, table)}/count`, { filters }),
  submitEdits: (dsId: string, schema: string, table: string, body: any) =>
    request<{ applied_updates: number; applied_deletes: number; results: EditResultItem[] }>('PUT', `${tablePath(dsId, schema, table)}/rows`, body),
  exportCsv: async (
    dsId: string, schema: string, table: string,
    params: { filters: Filter[]; sorts: Sort[]; all_columns: boolean },
  ): Promise<{ blob: Blob; filename: string }> => {
    const q = `filters=${enc(JSON.stringify(params.filters))}&sorts=${enc(JSON.stringify(params.sorts))}&all_columns=${params.all_columns ? '1' : '0'}`
    let res: Response
    try {
      res = await fetch(`${tablePath(dsId, schema, table)}/export?${q}`, {
        method: 'GET',
        headers: { 'X-Requested-With': 'datascope' },
        credentials: 'same-origin',
      })
    } catch {
      throw new ApiError(0, 'network_error', '网络连接失败，导出未能开始')
    }
    if (!res.ok) {
      let message = `导出失败（${res.status}）`
      let code = 'error'
      let details: any = null
      try {
        const payload = await res.json()
        if (payload && payload.error) {
          message = payload.error.message || message
          code = payload.error.code || code
          details = payload.error.details
        }
      } catch {
        // ignore
      }
      if (res.status === 401) window.dispatchEvent(new CustomEvent('ds:unauthorized'))
      throw new ApiError(res.status, code, message, details)
    }
    const blob = await res.blob()
    let filename = `${table}.csv`
    const cd = res.headers.get('Content-Disposition') || ''
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="?([^";]+)"?/i.exec(cd)
    if (m) {
      try {
        filename = decodeURIComponent(m[1])
      } catch {
        filename = m[1]
      }
    }
    return { blob, filename }
  },

  // prefs & sidebar
  getPref: (dsId: string, schema: string, table: string) =>
    request<TablePref>('GET', `/api/ui/preferences/${enc(dsId)}/${enc(schema)}/${enc(table)}`),
  putPref: (dsId: string, schema: string, table: string, payload: Partial<TablePref>) =>
    request<{ ok: boolean }>('PUT', `/api/ui/preferences/${enc(dsId)}/${enc(schema)}/${enc(table)}`, payload),
  getSidebar: () => request<SidebarState>('GET', '/api/ui/sidebar'),
  putSidebar: (payload: SidebarState) => request<SidebarState>('PUT', '/api/ui/sidebar', payload),
}

export type SubmitEditsErrorDetails = {
  issues?: EditIssue[]
  results?: EditResultItem[]
}
