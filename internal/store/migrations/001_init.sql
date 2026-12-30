CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE datasources (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  driver        TEXT NOT NULL,
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL,
  database      TEXT NOT NULL,
  username      TEXT NOT NULL,
  password_enc  BLOB NOT NULL,
  options_json  TEXT NOT NULL DEFAULT '{}',
  read_only     INTEGER NOT NULL DEFAULT 0,
  enabled       INTEGER NOT NULL DEFAULT 1,
  last_test_at  TEXT,
  last_test_ok  INTEGER,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE datasource_perms (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  datasource_id TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  permission    TEXT NOT NULL,
  can_export    INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, datasource_id)
);

CREATE TABLE labels (
  datasource_id TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  schema_name   TEXT NOT NULL,
  table_name    TEXT NOT NULL,
  column_name   TEXT NOT NULL DEFAULT '',
  label         TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (datasource_id, schema_name, table_name, column_name)
);

CREATE TABLE column_rules (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  datasource_id  TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  schema_pattern TEXT NOT NULL DEFAULT '*',
  table_pattern  TEXT NOT NULL,
  column_pattern TEXT NOT NULL,
  mode           TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_rules_ds ON column_rules(datasource_id);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip         TEXT,
  user_agent TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE audit_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT,
  username      TEXT,
  action        TEXT NOT NULL,
  datasource_id TEXT,
  datasource    TEXT,
  schema_name   TEXT,
  table_name    TEXT,
  row_key       TEXT,
  column_name   TEXT,
  old_value     TEXT,
  new_value     TEXT,
  status        TEXT NOT NULL,
  message       TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);
CREATE INDEX idx_audit_user ON audit_logs(user_id, created_at);

CREATE TABLE table_preferences (
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  datasource_id       TEXT NOT NULL REFERENCES datasources(id) ON DELETE CASCADE,
  schema_name         TEXT NOT NULL,
  table_name          TEXT NOT NULL,
  default_sort_column TEXT,
  default_sort_dir    TEXT,
  columns_visible     TEXT,
  column_widths       TEXT,
  last_filters        TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (user_id, datasource_id, schema_name, table_name)
);

CREATE TABLE settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL );
