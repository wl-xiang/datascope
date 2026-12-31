// Package store manages the SQLite metadata database and its embedded migrations.
package store

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

type Store struct {
	DB *sql.DB
}

// Now returns the current UTC time in RFC3339.
func Now() string { return time.Now().UTC().Format(time.RFC3339) }

// FormatTime formats t as RFC3339 UTC.
func FormatTime(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// NewID returns a lexicographically sortable 26-char ID (ULID-like).
func NewID() string {
	const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	ms := time.Now().UnixMilli()
	var out [26]byte
	for i := 9; i >= 0; i-- {
		out[i] = alphabet[ms&31]
		ms >>= 5
	}
	randBytes := make([]byte, 16)
	_, _ = readRandom(randBytes)
	for i := 0; i < 16; i++ {
		out[10+i] = alphabet[int(randBytes[i])&31]
	}
	return string(out[:])
}

// Open opens (creating if needed) the SQLite metadata database and runs migrations.
func Open(dbFile string) (*Store, error) {
	if dir := filepath.Dir(dbFile); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
	}
	dsn := "file:" + dbFile + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_txlock=immediate"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(2)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	// Foreign keys must be enabled on every pooled connection.
	db.SetMaxOpenConns(1)
	s := &Store{DB: db}
	if err := s.Migrate(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.DB.Close() }

// Migrate applies embedded migrations in version order.
func (s *Store) Migrate() error {
	if _, err := s.DB.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		return err
	}
	entries, err := migrationsFS.ReadDir("migrations")
	if err != nil {
		return err
	}
	var files []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".sql") {
			files = append(files, e.Name())
		}
	}
	sort.Strings(files)
	for _, f := range files {
		var version int
		if _, err := fmt.Sscanf(f, "%d", &version); err != nil {
			return fmt.Errorf("迁移文件名无效: %s", f)
		}
		var exists int
		err := s.DB.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE version=?`, version).Scan(&exists)
		if err != nil {
			return err
		}
		if exists > 0 {
			continue
		}
		sqlBytes, err := migrationsFS.ReadFile("migrations/" + f)
		if err != nil {
			return err
		}
		tx, err := s.DB.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(string(sqlBytes)); err != nil {
			tx.Rollback()
			return fmt.Errorf("执行迁移 %s 失败: %w", f, err)
		}
		if _, err := tx.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES(?,?)`, version, Now()); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) WithTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

// ---------- Users ----------

type User struct {
	ID           string  `json:"id"`
	Username     string  `json:"username"`
	PasswordHash string  `json:"-"`
	DisplayName  string  `json:"display_name"`
	Role         string  `json:"role"`
	Enabled      bool    `json:"enabled"`
	CreatedAt    string  `json:"created_at"`
	UpdatedAt    string  `json:"updated_at"`
	LastLoginAt  *string `json:"last_login_at"`
}

func (s *Store) CountUsers() (int, error) {
	var n int
	err := s.DB.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&n)
	return n, err
}

func (s *Store) CreateUser(ctx context.Context, u *User) error {
	now := Now()
	if u.ID == "" {
		u.ID = NewID()
	}
	u.CreatedAt, u.UpdatedAt = now, now
	enabled := 0
	if u.Enabled {
		enabled = 1
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO users(id,username,password_hash,display_name,role,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
		u.ID, u.Username, u.PasswordHash, u.DisplayName, u.Role, enabled, u.CreatedAt, u.UpdatedAt)
	return err
}

const userCols = `id,username,password_hash,display_name,role,enabled,created_at,updated_at,last_login_at`

func scanUser(sc interface{ Scan(...any) error }) (*User, error) {
	var u User
	var enabled int
	var last sql.NullString
	if err := sc.Scan(&u.ID, &u.Username, &u.PasswordHash, &u.DisplayName, &u.Role, &enabled, &u.CreatedAt, &u.UpdatedAt, &last); err != nil {
		return nil, err
	}
	u.Enabled = enabled != 0
	if last.Valid {
		u.LastLoginAt = &last.String
	}
	return &u, nil
}

func (s *Store) GetUserByUsername(ctx context.Context, username string) (*User, error) {
	u, err := scanUser(s.DB.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE username=?`, username))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return u, err
}

func (s *Store) GetUserByID(ctx context.Context, id string) (*User, error) {
	u, err := scanUser(s.DB.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return u, err
}

func (s *Store) ListUsers(ctx context.Context, q string) ([]*User, error) {
	order := ` ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, username`
	var rows *sql.Rows
	var err error
	if q = strings.TrimSpace(q); q != "" {
		like := "%" + escapeLike(q) + "%"
		rows, err = s.DB.QueryContext(ctx, `SELECT `+userCols+` FROM users WHERE username LIKE ? ESCAPE '\' OR display_name LIKE ? ESCAPE '\'`+order, like, like)
	} else {
		rows, err = s.DB.QueryContext(ctx, `SELECT `+userCols+` FROM users`+order)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) UpdateUser(ctx context.Context, u *User) error {
	enabled := 0
	if u.Enabled {
		enabled = 1
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE users SET display_name=?, role=?, enabled=?, updated_at=? WHERE id=?`,
		u.DisplayName, u.Role, enabled, Now(), u.ID)
	return err
}

func (s *Store) UpdateUserPassword(ctx context.Context, id, hash string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE users SET password_hash=?, updated_at=? WHERE id=?`, hash, Now(), id)
	return err
}

func (s *Store) TouchLastLogin(ctx context.Context, id string) error {
	now := Now()
	_, err := s.DB.ExecContext(ctx, `UPDATE users SET last_login_at=?, updated_at=? WHERE id=?`, now, now, id)
	return err
}

// CountEnabledAdmins returns the number of enabled admins, optionally excluding one user ID.
func (s *Store) CountEnabledAdmins(ctx context.Context, excludeID string) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE role='admin' AND enabled=1 AND id<>?`, excludeID).Scan(&n)
	return n, err
}

// ---------- Sessions ----------

type Session struct {
	ID        string
	UserID    string
	CreatedAt string
	ExpiresAt string
	IP        string
	UserAgent string
}

func (s *Store) CreateSession(ctx context.Context, sess *Session) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO sessions(id,user_id,created_at,expires_at,ip,user_agent) VALUES(?,?,?,?,?,?)`,
		sess.ID, sess.UserID, sess.CreatedAt, sess.ExpiresAt, sess.IP, sess.UserAgent)
	return err
}

func (s *Store) GetSession(ctx context.Context, id string) (*Session, error) {
	var sess Session
	err := s.DB.QueryRowContext(ctx, `SELECT id,user_id,created_at,expires_at,COALESCE(ip,''),COALESCE(user_agent,'') FROM sessions WHERE id=?`, id).
		Scan(&sess.ID, &sess.UserID, &sess.CreatedAt, &sess.ExpiresAt, &sess.IP, &sess.UserAgent)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &sess, nil
}

func (s *Store) UpdateSessionExpiry(ctx context.Context, id string, expires time.Time) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE sessions SET expires_at=? WHERE id=?`, FormatTime(expires), id)
	return err
}

func (s *Store) DeleteSession(ctx context.Context, id string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE id=?`, id)
	return err
}

func (s *Store) DeleteUserSessions(ctx context.Context, userID string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, userID)
	return err
}

func (s *Store) DeleteOtherUserSessions(ctx context.Context, userID, keepSessionID string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=? AND id<>?`, userID, keepSessionID)
	return err
}

func (s *Store) PurgeExpiredSessions(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at < ?`, Now())
	return err
}

// ---------- Datasources ----------

type Datasource struct {
	ID          string         `json:"id"`
	Name        string         `json:"name"`
	Driver      string         `json:"driver"`
	Host        string         `json:"host"`
	Port        int            `json:"port"`
	Database    string         `json:"database"`
	Username    string         `json:"username"`
	PasswordEnc []byte         `json:"-"`
	Options     map[string]any `json:"options"`
	ReadOnly    bool           `json:"read_only"`
	Enabled     bool           `json:"enabled"`
	LastTestAt  *string        `json:"last_test_at"`
	LastTestOK  *bool          `json:"last_test_ok"`
	CreatedAt   string         `json:"created_at"`
	UpdatedAt   string         `json:"updated_at"`
	UserCount   int            `json:"authorized_users,omitempty"`
}

const dsCols = `d.id,d.name,d.driver,d.host,d.port,d.database,d.username,d.password_enc,d.options_json,d.read_only,d.enabled,d.last_test_at,d.last_test_ok,d.created_at,d.updated_at`

func scanDS(sc interface{ Scan(...any) error }) (*Datasource, error) {
	var d Datasource
	var opts string
	var readOnly, enabled int
	var lastAt sql.NullString
	var lastOK sql.NullInt64
	if err := sc.Scan(&d.ID, &d.Name, &d.Driver, &d.Host, &d.Port, &d.Database, &d.Username, &d.PasswordEnc, &opts, &readOnly, &enabled, &lastAt, &lastOK, &d.CreatedAt, &d.UpdatedAt); err != nil {
		return nil, err
	}
	d.Options = map[string]any{}
	_ = json.Unmarshal([]byte(opts), &d.Options)
	d.ReadOnly = readOnly != 0
	d.Enabled = enabled != 0
	if lastAt.Valid {
		d.LastTestAt = &lastAt.String
	}
	if lastOK.Valid {
		v := lastOK.Int64 != 0
		d.LastTestOK = &v
	}
	return &d, nil
}

func (s *Store) ListDatasources(ctx context.Context) ([]*Datasource, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+dsCols+`, (SELECT COUNT(*) FROM datasource_perms p WHERE p.datasource_id=d.id) FROM datasources d ORDER BY d.name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Datasource
	for rows.Next() {
		var d Datasource
		var opts string
		var readOnly, enabled, cnt int
		var lastAt sql.NullString
		var lastOK sql.NullInt64
		if err := rows.Scan(&d.ID, &d.Name, &d.Driver, &d.Host, &d.Port, &d.Database, &d.Username, &d.PasswordEnc, &opts, &readOnly, &enabled, &lastAt, &lastOK, &d.CreatedAt, &d.UpdatedAt, &cnt); err != nil {
			return nil, err
		}
		d.Options = map[string]any{}
		_ = json.Unmarshal([]byte(opts), &d.Options)
		d.ReadOnly = readOnly != 0
		d.Enabled = enabled != 0
		if lastAt.Valid {
			d.LastTestAt = &lastAt.String
		}
		if lastOK.Valid {
			v := lastOK.Int64 != 0
			d.LastTestOK = &v
		}
		d.UserCount = cnt
		out = append(out, &d)
	}
	return out, rows.Err()
}

func (s *Store) GetDatasource(ctx context.Context, id string) (*Datasource, error) {
	d, err := scanDS(s.DB.QueryRowContext(ctx, `SELECT `+dsCols+` FROM datasources d WHERE d.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return d, err
}

func (s *Store) GetDatasourceByName(ctx context.Context, name string) (*Datasource, error) {
	d, err := scanDS(s.DB.QueryRowContext(ctx, `SELECT `+dsCols+` FROM datasources d WHERE d.name=?`, name))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return d, err
}

func optionsJSON(m map[string]any) string {
	if m == nil {
		return "{}"
	}
	b, err := json.Marshal(m)
	if err != nil {
		return "{}"
	}
	return string(b)
}

func (s *Store) CreateDatasource(ctx context.Context, d *Datasource) error {
	now := Now()
	if d.ID == "" {
		d.ID = NewID()
	}
	d.CreatedAt, d.UpdatedAt = now, now
	_, err := s.DB.ExecContext(ctx, `INSERT INTO datasources(id,name,driver,host,port,database,username,password_enc,options_json,read_only,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		d.ID, d.Name, d.Driver, d.Host, d.Port, d.Database, d.Username, d.PasswordEnc, optionsJSON(d.Options), boolInt(d.ReadOnly), boolInt(d.Enabled), d.CreatedAt, d.UpdatedAt)
	return err
}

func (s *Store) UpdateDatasource(ctx context.Context, d *Datasource) error {
	d.UpdatedAt = Now()
	_, err := s.DB.ExecContext(ctx, `UPDATE datasources SET name=?,driver=?,host=?,port=?,database=?,username=?,password_enc=?,options_json=?,read_only=?,enabled=?,updated_at=? WHERE id=?`,
		d.Name, d.Driver, d.Host, d.Port, d.Database, d.Username, d.PasswordEnc, optionsJSON(d.Options), boolInt(d.ReadOnly), boolInt(d.Enabled), d.UpdatedAt, d.ID)
	return err
}

func (s *Store) UpdateDatasourceTest(ctx context.Context, id string, ok bool) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE datasources SET last_test_at=?, last_test_ok=? WHERE id=?`, Now(), boolInt(ok), id)
	return err
}

// DeleteDatasource removes a datasource and all dependent rows in one transaction.
func (s *Store) DeleteDatasource(ctx context.Context, id string) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		for _, q := range []string{
			`DELETE FROM datasource_perms WHERE datasource_id=?`,
			`DELETE FROM labels WHERE datasource_id=?`,
			`DELETE FROM column_rules WHERE datasource_id=?`,
			`DELETE FROM table_preferences WHERE datasource_id=?`,
			`DELETE FROM datasources WHERE id=?`,
		} {
			if _, err := tx.ExecContext(ctx, q, id); err != nil {
				return err
			}
		}
		return nil
	})
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// ---------- Permissions ----------

type Perm struct {
	UserID       string `json:"user_id"`
	DatasourceID string `json:"datasource_id"`
	Permission   string `json:"permission"` // read | write
	CanExport    bool   `json:"can_export"`
	UpdatedAt    string `json:"updated_at"`
}

func (s *Store) ListPerms(ctx context.Context) ([]*Perm, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT user_id,datasource_id,permission,can_export,updated_at FROM permission_scopes WHERE scope_type='connection'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Perm
	for rows.Next() {
		var p Perm
		var ce int
		if err := rows.Scan(&p.UserID, &p.DatasourceID, &p.Permission, &ce, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.CanExport = ce != 0
		out = append(out, &p)
	}
	return out, rows.Err()
}

func (s *Store) GetPerm(ctx context.Context, userID, dsID string) (*Perm, error) {
	var p Perm
	var ce int
	err := s.DB.QueryRowContext(ctx, `SELECT user_id,datasource_id,permission,can_export,updated_at FROM permission_scopes WHERE user_id=? AND datasource_id=? AND scope_type='connection'`, userID, dsID).
		Scan(&p.UserID, &p.DatasourceID, &p.Permission, &ce, &p.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p.CanExport = ce != 0
	return &p, nil
}

// UpsertPerm inserts or updates a permission row inside an existing transaction.
func UpsertPerm(ctx context.Context, tx *sql.Tx, p *Perm) error {
	now := Now()
	_, err := tx.ExecContext(ctx, `INSERT INTO permission_scopes(id,user_id,datasource_id,scope_type,schema_name,table_name,permission,can_export,created_at,updated_at) VALUES(?,?,?,'connection','','',?,?,?,?)
		ON CONFLICT(user_id,datasource_id,scope_type,schema_name,table_name) DO UPDATE SET permission=excluded.permission, can_export=excluded.can_export, updated_at=excluded.updated_at`,
		NewID(), p.UserID, p.DatasourceID, p.Permission, boolInt(p.CanExport), now, now)
	return err
}

func DeletePerm(ctx context.Context, tx *sql.Tx, userID, dsID string) error {
	_, err := tx.ExecContext(ctx, `DELETE FROM permission_scopes WHERE user_id=? AND datasource_id=?`, userID, dsID)
	return err
}

// ---------- Labels ----------

type Label struct {
	DatasourceID string `json:"datasource_id,omitempty"`
	SchemaName   string `json:"schema_name"`
	TableName    string `json:"table_name"`
	ColumnName   string `json:"column_name"`
	Label        string `json:"label"`
	UpdatedAt    string `json:"updated_at,omitempty"`
}

func (s *Store) ListLabels(ctx context.Context, dsID string) ([]*Label, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT datasource_id,schema_name,table_name,column_name,label,updated_at FROM labels WHERE datasource_id=? ORDER BY schema_name,table_name,column_name`, dsID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Label
	for rows.Next() {
		var l Label
		if err := rows.Scan(&l.DatasourceID, &l.SchemaName, &l.TableName, &l.ColumnName, &l.Label, &l.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, &l)
	}
	return out, rows.Err()
}

// ReplaceLabels replaces all labels of a datasource atomically.
func (s *Store) ReplaceLabels(ctx context.Context, dsID string, labels []Label) error {
	return s.WithTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM labels WHERE datasource_id=?`, dsID); err != nil {
			return err
		}
		now := Now()
		for _, l := range labels {
			if _, err := tx.ExecContext(ctx, `INSERT INTO labels(datasource_id,schema_name,table_name,column_name,label,updated_at) VALUES(?,?,?,?,?,?)`,
				dsID, l.SchemaName, l.TableName, l.ColumnName, l.Label, now); err != nil {
				return err
			}
		}
		return nil
	})
}

// ---------- Column rules ----------

type ColumnRule struct {
	ID            int64  `json:"id"`
	DatasourceID  string `json:"datasource_id,omitempty"`
	SchemaPattern string `json:"schema_pattern"`
	TablePattern  string `json:"table_pattern"`
	ColumnPattern string `json:"column_pattern"`
	Mode          string `json:"mode"`
	CreatedAt     string `json:"created_at,omitempty"`
}

func (s *Store) ListRules(ctx context.Context, dsID string) ([]*ColumnRule, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,datasource_id,schema_pattern,table_pattern,column_pattern,mode,created_at FROM column_rules WHERE datasource_id=? ORDER BY id`, dsID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*ColumnRule
	for rows.Next() {
		var r ColumnRule
		if err := rows.Scan(&r.ID, &r.DatasourceID, &r.SchemaPattern, &r.TablePattern, &r.ColumnPattern, &r.Mode, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, &r)
	}
	return out, rows.Err()
}

func (s *Store) AddRule(ctx context.Context, r *ColumnRule) error {
	r.CreatedAt = Now()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO column_rules(datasource_id,schema_pattern,table_pattern,column_pattern,mode,created_at) VALUES(?,?,?,?,?,?)`,
		r.DatasourceID, r.SchemaPattern, r.TablePattern, r.ColumnPattern, r.Mode, r.CreatedAt)
	if err != nil {
		return err
	}
	r.ID, _ = res.LastInsertId()
	return nil
}

func (s *Store) DeleteRule(ctx context.Context, dsID string, id int64) (bool, error) {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM column_rules WHERE id=? AND datasource_id=?`, id, dsID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// ---------- Audit logs ----------

type AuditLog struct {
	ID           int64  `json:"id"`
	UserID       string `json:"user_id"`
	Username     string `json:"username"`
	Action       string `json:"action"`
	DatasourceID string `json:"datasource_id"`
	Datasource   string `json:"datasource"`
	SchemaName   string `json:"schema_name"`
	TableName    string `json:"table_name"`
	RowKey       string `json:"row_key"`
	ColumnName   string `json:"column_name"`
	OldValue     string `json:"old_value"`
	NewValue     string `json:"new_value"`
	Status       string `json:"status"`
	Message      string `json:"message"`
	IP           string `json:"ip"`
	CreatedAt    string `json:"created_at"`
}

const MaxAuditValueLen = 2000

// TruncateValue truncates audit values longer than 2000 characters (FR-AUDIT-03).
func TruncateValue(s string) string {
	r := []rune(s)
	if len(r) <= MaxAuditValueLen {
		return s
	}
	return string(r[:MaxAuditValueLen]) + "…(已截断)"
}

func (s *Store) InsertAudit(ctx context.Context, a *AuditLog) error {
	if a.CreatedAt == "" {
		a.CreatedAt = Now()
	}
	if a.Status == "" {
		a.Status = "ok"
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO audit_logs(user_id,username,action,datasource_id,datasource,schema_name,table_name,row_key,column_name,old_value,new_value,status,message,ip,created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		nullStr(a.UserID), nullStr(a.Username), a.Action, nullStr(a.DatasourceID), nullStr(a.Datasource), nullStr(a.SchemaName), nullStr(a.TableName), nullStr(a.RowKey), nullStr(a.ColumnName), nullStr(a.OldValue), nullStr(a.NewValue), a.Status, nullStr(a.Message), nullStr(a.IP), a.CreatedAt)
	return err
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

type AuditFilter struct {
	UserID       string
	DatasourceID string
	Action       string
	From         string
	To           string
	Page         int
	PageSize     int
}

func (s *Store) QueryAudit(ctx context.Context, f AuditFilter) ([]*AuditLog, int, error) {
	where := []string{"1=1"}
	var args []any
	if f.UserID != "" {
		where = append(where, "user_id=?")
		args = append(args, f.UserID)
	}
	if f.DatasourceID != "" {
		where = append(where, "datasource_id=?")
		args = append(args, f.DatasourceID)
	}
	if f.Action != "" {
		if strings.Contains(f.Action, ".") {
			where = append(where, "action=?")
			args = append(args, f.Action)
		} else {
			where = append(where, "(action=? OR action LIKE ?)")
			args = append(args, f.Action, f.Action+".%")
		}
	}
	if f.From != "" {
		where = append(where, "created_at>=?")
		args = append(args, f.From)
	}
	if f.To != "" {
		where = append(where, "created_at<=?")
		args = append(args, f.To)
	}
	w := strings.Join(where, " AND ")
	var total int
	if err := s.DB.QueryRowContext(ctx, "SELECT COUNT(*) FROM audit_logs WHERE "+w, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	if f.Page < 1 {
		f.Page = 1
	}
	if f.PageSize < 1 || f.PageSize > 200 {
		f.PageSize = 50
	}
	q := `SELECT id,COALESCE(user_id,''),COALESCE(username,''),action,COALESCE(datasource_id,''),COALESCE(datasource,''),COALESCE(schema_name,''),COALESCE(table_name,''),COALESCE(row_key,''),COALESCE(column_name,''),COALESCE(old_value,''),COALESCE(new_value,''),status,COALESCE(message,''),COALESCE(ip,''),created_at
		FROM audit_logs WHERE ` + w + ` ORDER BY id DESC LIMIT ? OFFSET ?`
	args2 := append(append([]any{}, args...), f.PageSize, (f.Page-1)*f.PageSize)
	rows, err := s.DB.QueryContext(ctx, q, args2...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []*AuditLog{}
	for rows.Next() {
		var a AuditLog
		if err := rows.Scan(&a.ID, &a.UserID, &a.Username, &a.Action, &a.DatasourceID, &a.Datasource, &a.SchemaName, &a.TableName, &a.RowKey, &a.ColumnName, &a.OldValue, &a.NewValue, &a.Status, &a.Message, &a.IP, &a.CreatedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, &a)
	}
	return out, total, rows.Err()
}

// ---------- Table preferences ----------

type TablePref struct {
	UserID            string          `json:"-"`
	DatasourceID      string          `json:"-"`
	SchemaName        string          `json:"-"`
	TableName         string          `json:"-"`
	DefaultSortColumn string          `json:"default_sort_column"`
	DefaultSortDir    string          `json:"default_sort_dir"`
	ColumnsVisible    []string        `json:"columns_visible"`
	ColumnWidths      map[string]int  `json:"column_widths"`
	HeaderDisplay     string          `json:"header_display"`
	LastFilters       json.RawMessage `json:"last_filters"`
	CreatedAt         string          `json:"-"`
	UpdatedAt         string          `json:"-"`
}

func (s *Store) GetPref(ctx context.Context, userID, dsID, schema, table string) (*TablePref, error) {
	var p TablePref
	var sortCol, sortDir, colsVis, widths, filters, hdr sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT default_sort_column,default_sort_dir,columns_visible,column_widths,header_display,last_filters,created_at,updated_at FROM table_preferences WHERE user_id=? AND datasource_id=? AND schema_name=? AND table_name=?`,
		userID, dsID, schema, table).Scan(&sortCol, &sortDir, &colsVis, &widths, &hdr, &filters, &p.CreatedAt, &p.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p.UserID, p.DatasourceID, p.SchemaName, p.TableName = userID, dsID, schema, table
	p.DefaultSortColumn = sortCol.String
	p.DefaultSortDir = sortDir.String
	p.HeaderDisplay = strings.TrimSpace(hdr.String)
	if p.HeaderDisplay == "" {
		p.HeaderDisplay = "default"
	}
	if colsVis.Valid && colsVis.String != "" {
		_ = json.Unmarshal([]byte(colsVis.String), &p.ColumnsVisible)
	}
	if widths.Valid && widths.String != "" {
		_ = json.Unmarshal([]byte(widths.String), &p.ColumnWidths)
	}
	if filters.Valid && filters.String != "" {
		p.LastFilters = json.RawMessage(filters.String)
	}
	return &p, nil
}

// SavePrefFields upserts the editable preference fields (does not touch last_filters).
func (s *Store) SavePrefFields(ctx context.Context, p *TablePref) error {
	var colsVis, widths any
	if p.ColumnsVisible != nil {
		b, _ := json.Marshal(p.ColumnsVisible)
		colsVis = string(b)
	}
	if p.ColumnWidths != nil {
		b, _ := json.Marshal(p.ColumnWidths)
		widths = string(b)
	}
	now := Now()
	header := strings.TrimSpace(p.HeaderDisplay)
	if header == "" {
		header = "default"
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO table_preferences(user_id,datasource_id,schema_name,table_name,default_sort_column,default_sort_dir,columns_visible,column_widths,header_display,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(user_id,datasource_id,schema_name,table_name) DO UPDATE SET
			default_sort_column=excluded.default_sort_column,
			default_sort_dir=excluded.default_sort_dir,
			columns_visible=COALESCE(excluded.columns_visible, table_preferences.columns_visible),
			column_widths=COALESCE(excluded.column_widths, table_preferences.column_widths),
			header_display=excluded.header_display,
			updated_at=excluded.updated_at`,
		p.UserID, p.DatasourceID, p.SchemaName, p.TableName, p.DefaultSortColumn, p.DefaultSortDir, colsVis, widths, header, now, now)
	return err
}

// SaveLastFilters stores the last non-empty filter set for a table.
func (s *Store) SaveLastFilters(ctx context.Context, userID, dsID, schema, table, filtersJSON string) error {
	now := Now()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO table_preferences(user_id,datasource_id,schema_name,table_name,last_filters,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?)
		ON CONFLICT(user_id,datasource_id,schema_name,table_name) DO UPDATE SET last_filters=excluded.last_filters, updated_at=excluded.updated_at`,
		userID, dsID, schema, table, filtersJSON, now, now)
	return err
}

// DeletePref removes a table preference row.
func (s *Store) DeletePref(ctx context.Context, userID, dsID, schema, table string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM table_preferences WHERE user_id=? AND datasource_id=? AND schema_name=? AND table_name=?`, userID, dsID, schema, table)
	return err
}

// ---------- Settings ----------

func (s *Store) GetSetting(ctx context.Context, key string) (string, bool, error) {
	var v string
	err := s.DB.QueryRowContext(ctx, `SELECT value FROM settings WHERE key=?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return v, true, nil
}

func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

func escapeLike(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return s
}
