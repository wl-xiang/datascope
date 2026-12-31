package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestPermissionScopesMigrationAndReplace(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "migrate.db")

	// Simulate a legacy v1 database that already has connection-level grants.
	db, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	initSQL, err := migrationsFS.ReadFile("migrations/001_init.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(string(initSQL)); err != nil {
		t.Fatalf("exec 001: %v", err)
	}
	if _, err := db.Exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
		INSERT INTO schema_migrations(version, applied_at) VALUES(1, '2026-12-31T00:00:00Z');`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO users(id,username,password_hash,display_name,role,enabled,created_at,updated_at) VALUES('u1','alice','x','Alice','user',1,'2026-12-31','2026-12-31')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO datasources(id,name,driver,host,port,database,username,password_enc,options_json,read_only,enabled,created_at,updated_at) VALUES('d1','PG测试库','postgres','127.0.0.1',5432,'db','u',X'00','{}',0,1,'2026-12-31','2026-12-31')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO datasource_perms(user_id,datasource_id,permission,can_export,updated_at) VALUES('u1','d1','read',1,'2026-12-31')`); err != nil {
		t.Fatal(err)
	}
	db.Close()

	st, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open with migration: %v", err)
	}
	defer st.Close()

	scopes, err := st.ListPermScopes(ctx)
	if err != nil || len(scopes) != 1 {
		t.Fatalf("migrated scopes = %+v err=%v, want 1", scopes, err)
	}
	if scopes[0].ScopeType != "connection" || scopes[0].Permission != "read" || !scopes[0].CanExport {
		t.Fatalf("unexpected migrated scope: %+v", scopes[0])
	}
	if p, _ := st.GetPerm(ctx, "u1", "d1"); p == nil || p.Permission != "read" {
		t.Fatalf("legacy GetPerm compat failed: %+v", p)
	}

	// Replace with mixed connection/schema/table scopes atomically.
	newScopes := []*PermScope{
		{ScopeType: "schema", SchemaName: "public", TableName: "should-be-cleared", Permission: "read"},
		{ScopeType: "table", SchemaName: "public", TableName: "t_orders", Permission: "write", CanExport: true},
		// Duplicate target must be merged without UNIQUE conflict:
		{ScopeType: "table", SchemaName: "public", TableName: "t_orders", Permission: "read", CanExport: false},
	}
	if err := st.WithTx(ctx, func(tx *sql.Tx) error {
		return ReplaceUserDatasourceScopesTx(ctx, tx, "u1", "d1", newScopes)
	}); err != nil {
		t.Fatalf("ReplaceUserDatasourceScopesTx: %v", err)
	}
	got, err := st.ListUserDatasourcePermScopes(ctx, "u1", "d1")
	if err != nil || len(got) != 2 {
		t.Fatalf("replaced scopes len=%d err=%v, want 2: %+v", len(got), err, got)
	}
	// Legacy GetPerm must now be nil because there is no connection-level grant anymore.
	if p, _ := st.GetPerm(ctx, "u1", "d1"); p != nil {
		t.Fatalf("GetPerm should only return connection-scope grants, got %+v", p)
	}
	// Rollback safety: failed transaction must leave previous scopes intact.
	rollbackErr := st.WithTx(ctx, func(tx *sql.Tx) error {
		if err := ReplaceUserDatasourceScopesTx(ctx, tx, "u1", "d1", []*PermScope{{ScopeType: "connection", Permission: "write"}}); err != nil {
			return err
		}
		return sql.ErrConnDone
	})
	if rollbackErr == nil {
		t.Fatal("expected rollback error")
	}
	after, _ := st.ListUserDatasourcePermScopes(ctx, "u1", "d1")
	if len(after) != 2 {
		t.Fatalf("transaction rollback did not restore scopes: %+v", after)
	}

	// Cascade delete datasource clears permission_scopes.
	if err := st.DeleteDatasource(ctx, "d1"); err != nil {
		t.Fatalf("DeleteDatasource: %v", err)
	}
	left, _ := st.ListPermScopes(ctx)
	if len(left) != 0 {
		t.Fatalf("cascade delete failed, leftover scopes: %+v", left)
	}
}

func TestPermissionScopeColumnsRoundTrip(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "columns.db")
	st, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	u := &User{ID: "u1", Username: "alice", PasswordHash: "x", DisplayName: "Alice", Role: "user", Enabled: true}
	if err := st.CreateUser(ctx, u); err != nil {
		t.Fatal(err)
	}
	ds := &Datasource{
		ID: "d1", Name: "列级授权库", Driver: "postgres", Host: "127.0.0.1", Port: 5432,
		Database: "db", Username: "u", PasswordEnc: []byte{0}, Options: map[string]any{}, Enabled: true,
	}
	if err := st.CreateDatasource(ctx, ds); err != nil {
		t.Fatal(err)
	}

	if err := st.WithTx(ctx, func(tx *sql.Tx) error {
		return ReplaceUserDatasourceScopesTx(ctx, tx, "u1", "d1", []*PermScope{
			{ScopeType: "columns", SchemaName: "public", TableName: "t_orders", Columns: []string{"amount", "id", "amount"}, Permission: "read"},
		})
	}); err != nil {
		t.Fatalf("ReplaceUserDatasourceScopesTx(columns): %v", err)
	}
	got, err := st.ListUserDatasourcePermScopes(ctx, "u1", "d1")
	if err != nil || len(got) != 1 {
		t.Fatalf("columns scope len=%d err=%v: %+v", len(got), err, got)
	}
	if got[0].ScopeType != "columns" || len(got[0].Columns) != 2 || got[0].Columns[0] != "amount" || got[0].Columns[1] != "id" {
		t.Fatalf("columns not persisted/normalized: %+v", got[0])
	}
	// 连接级授权不携带字段
	if err := st.WithTx(ctx, func(tx *sql.Tx) error {
		return ReplaceUserDatasourceScopesTx(ctx, tx, "u1", "d1", []*PermScope{
			{ScopeType: "connection", Permission: "write", Columns: []string{"ignored"}},
		})
	}); err != nil {
		t.Fatalf("ReplaceUserDatasourceScopesTx(connection): %v", err)
	}
	after, _ := st.ListUserDatasourcePermScopes(ctx, "u1", "d1")
	if len(after) != 1 || len(after[0].Columns) != 0 {
		t.Fatalf("connection scope must not carry columns: %+v", after)
	}
}
