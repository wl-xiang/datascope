CREATE TABLE permission_scopes (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  datasource_id TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  scope_type    TEXT NOT NULL,               -- connection | schema | table
  schema_name   TEXT NOT NULL DEFAULT '',
  table_name    TEXT NOT NULL DEFAULT '',
  permission    TEXT NOT NULL,              -- read | write
  can_export    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (user_id, datasource_id, scope_type, schema_name, table_name)
);
CREATE INDEX idx_perm_scopes_user_ds ON permission_scopes(user_id, datasource_id);

-- Preserve existing connection-level grants with identical scope semantics.
INSERT OR IGNORE INTO permission_scopes
  (id, user_id, datasource_id, scope_type, schema_name, table_name, permission, can_export, created_at, updated_at)
SELECT lower(hex(randomblob(16))), user_id, datasource_id, 'connection', '', '', permission, can_export, updated_at, updated_at
FROM datasource_perms;
