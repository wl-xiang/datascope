export type ColumnKind = 'string' | 'number' | 'bool' | 'date' | 'datetime' | 'binary' | 'json' | 'unknown'

export interface Me {
  id: string
  username: string
  display_name: string
  role: 'admin' | 'user'
  password_hint?: boolean
}

export interface Connection {
  id: string
  name: string
  permission: 'read' | 'write'
  can_export: boolean
  read_only: boolean
  table_count: number
  grant_scope?: 'connection' | 'partial' | string
}

export interface SchemaInfo {
  name: string
  display_name: string
}

export interface TableInfo {
  schema: string
  name: string
  type: string
  comment: string
  columns: number
  primary_key: string[]
  label?: string
  display_name: string
}

export interface Column {
  name: string
  data_type: string
  kind: ColumnKind
  nullable: boolean
  length: number
  precision: number
  scale: number
  primary_key: boolean
  pk_ordinal?: number
  auto_increment?: boolean
  computed?: boolean
  comment: string
  label?: string
  display_name?: string
  masked?: boolean
  editable: boolean
  has_tz?: boolean
}

export interface Filter {
  column: string
  op: string
  value?: any
  value2?: any
}

export interface Sort {
  column: string
  dir: 'asc' | 'desc'
}

export interface QueryResult {
  columns: Column[]
  rows: Record<string, any>[]
  page: number
  page_size: number
  offset: number
  has_more: boolean
  sorts: Sort[]
  filters: Filter[]
  warnings: string[]
  default_sort_applied: boolean
  default_sort_invalid: boolean
  editable: boolean
  primary_key: string[]
}

export interface TablePref {
  default_sort_column: string
  default_sort_dir: '' | 'asc' | 'desc'
  columns_visible: string[] | null
  column_widths: Record<string, number>
  /** 表头显示配置：name/comment/type 片段组合或 'default' */
  header_display?: string
  last_filters: Filter[] | null
}

export interface SidebarState {
  current_ds: string
  collapsed: boolean
  expanded_schemas: Record<string, string[]>
  expanded_connections: string[]
  current_tables: Record<string, { schema: string; table: string }>
  show_tables?: boolean
}

export interface UserItem {
  id: string
  username: string
  display_name: string
  role: 'admin' | 'user'
  enabled: boolean
  created_at?: string
  last_login_at?: string | null
}

export interface UserImportRowResult {
  row_number: number
  username: string
  display_name: string
  role: string
  ok: boolean
  errors: string[]
}

export interface UserImportReport {
  total: number
  valid_count: number
  error_count: number
  rows: UserImportRowResult[]
}

export interface DriverInfo {
  value: string
  label: string
  default_port: number
  read_only?: boolean
  needs_oracle?: boolean
  options_hint?: string
}

export interface DatasourceAdmin {
  id: string
  name: string
  driver: string
  host: string
  port: number
  database: string
  username: string
  password_set: boolean
  options: Record<string, any>
  read_only: boolean
  enabled: boolean
  last_test_at?: string | null
  last_test_ok?: boolean | null
  authorized_users: number
  created_at: string
  updated_at: string
}

export interface LabelItem {
  schema_name: string
  table_name: string
  column_name: string
  label: string
}

export interface ColumnRule {
  id: number
  schema_pattern: string
  table_pattern: string
  column_pattern: string
  mode: 'hidden' | 'masked'
  created_at?: string
}

export interface PermEntry {
  user_id: string
  datasource_id: string
  permission: '' | 'read' | 'write'
  can_export: boolean
}

export type ScopeType = 'connection' | 'schema' | 'table' | 'columns'

export interface PermScope {
  id?: string
  user_id: string
  datasource_id: string
  scope_type: ScopeType
  schema_name: string
  table_name: string
  /** scope_type='columns' 时生效：该表允许访问的字段名列表 */
  columns?: string[]
  permission: 'read' | 'write'
  can_export: boolean
  updated_at?: string
}

export interface PermScopeInput {
  scope_type: ScopeType
  schema_name: string
  table_name: string
  columns?: string[]
  permission: 'read' | 'write'
  can_export: boolean
}

export interface PermGrantGroup {
  user_id: string
  datasource_id: string
  scopes: PermScopeInput[]
}

export interface AuditLog {
  id: number
  user_id: string
  username: string
  action: string
  datasource_id: string
  datasource: string
  schema_name: string
  table_name: string
  row_key: string
  column_name: string
  old_value: string
  new_value: string
  status: string
  message: string
  ip: string
  created_at: string
}

export interface EditIssue {
  kind: string
  index: number
  row_index: number
  column?: string
  code: string
  message: string
}

export interface EditResultItem {
  kind: string
  index: number
  row_index: number
  status: 'ok' | 'failed' | 'rolled_back'
  code?: string
  message?: string
}
