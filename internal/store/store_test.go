package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func TestOpenMigrateIdempotent(t *testing.T) {
	st := openTestStore(t)
	if err := st.Migrate(); err != nil {
		t.Fatalf("second Migrate should be idempotent: %v", err)
	}
	var tables int
	err := st.DB.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('users','datasources','datasource_perms','labels','column_rules','sessions','audit_logs','table_preferences','settings')`).Scan(&tables)
	if err != nil || tables != 9 {
		t.Fatalf("expected 9 core tables, got %d (err=%v)", tables, err)
	}
}

func TestUsersAndSessions(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	u := &User{Username: "alice", PasswordHash: "hash", DisplayName: "Alice", Role: "user", Enabled: true}
	if err := st.CreateUser(ctx, u); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	if u.ID == "" || u.CreatedAt == "" {
		t.Fatal("CreateUser should populate ID and timestamps")
	}
	if err := st.CreateUser(ctx, &User{Username: "alice", PasswordHash: "x", Role: "user", Enabled: true}); err == nil {
		t.Fatal("duplicate username should fail")
	}
	got, err := st.GetUserByUsername(ctx, "alice")
	if err != nil || got == nil || got.DisplayName != "Alice" || !got.Enabled {
		t.Fatalf("GetUserByUsername: %+v err=%v", got, err)
	}
	if got, _ := st.GetUserByUsername(ctx, "nobody"); got != nil {
		t.Fatal("unknown user should return nil")
	}
	n, _ := st.CountUsers()
	if n != 1 {
		t.Fatalf("CountUsers = %d, want 1", n)
	}

	got.DisplayName = "Alice2"
	got.Enabled = false
	got.Role = "admin"
	if err := st.UpdateUser(ctx, got); err != nil {
		t.Fatalf("UpdateUser: %v", err)
	}
	re, _ := st.GetUserByID(ctx, u.ID)
	if re == nil || re.DisplayName != "Alice2" || re.Enabled || re.Role != "admin" {
		t.Fatalf("UpdateUser not persisted: %+v", re)
	}
	if err := st.UpdateUserPassword(ctx, u.ID, "newhash"); err != nil {
		t.Fatalf("UpdateUserPassword: %v", err)
	}
	re, _ = st.GetUserByID(ctx, u.ID)
	if re.PasswordHash != "newhash" {
		t.Fatalf("password hash not updated: %q", re.PasswordHash)
	}

	sess := &Session{ID: "sess1", UserID: u.ID, CreatedAt: Now(), ExpiresAt: FormatTime(time.Now().Add(time.Hour))}
	if err := st.CreateSession(ctx, sess); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	gs, err := st.GetSession(ctx, "sess1")
	if err != nil || gs == nil || gs.UserID != u.ID {
		t.Fatalf("GetSession: %+v err=%v", gs, err)
	}
	if err := st.UpdateSessionExpiry(ctx, "sess1", time.Now().Add(2*time.Hour)); err != nil {
		t.Fatalf("UpdateSessionExpiry: %v", err)
	}
	if err := st.DeleteUserSessions(ctx, u.ID); err != nil {
		t.Fatalf("DeleteUserSessions: %v", err)
	}
	if gs, _ := st.GetSession(ctx, "sess1"); gs != nil {
		t.Fatal("session should be deleted")
	}
}

func TestDatasourcesPermsLabelsRules(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	u := &User{Username: "bob", PasswordHash: "h", DisplayName: "Bob", Role: "user", Enabled: true}
	_ = st.CreateUser(ctx, u)
	d := &Datasource{Name: "订单库", Driver: "postgres", Host: "db", Port: 5432, Database: "app", Username: "ds", PasswordEnc: []byte{1, 2, 3}, Options: map[string]any{"sslmode": "disable"}, ReadOnly: true, Enabled: true}
	if err := st.CreateDatasource(ctx, d); err != nil {
		t.Fatalf("CreateDatasource: %v", err)
	}
	if d.ID == "" {
		t.Fatal("CreateDatasource should assign ID")
	}
	if err := st.CreateDatasource(ctx, &Datasource{Name: "订单库", Driver: "mysql", Host: "h", Port: 3306, Database: "d", Username: "u", Options: map[string]any{}, Enabled: true}); err == nil {
		t.Fatal("duplicate datasource name should fail")
	}
	gd, err := st.GetDatasourceByName(ctx, "订单库")
	if err != nil || gd == nil || gd.Driver != "postgres" || !gd.ReadOnly || gd.Options["sslmode"] != "disable" {
		t.Fatalf("GetDatasourceByName: %+v err=%v", gd, err)
	}
	d.Host = "db2"
	d.ReadOnly = false
	if err := st.UpdateDatasource(ctx, d); err != nil {
		t.Fatalf("UpdateDatasource: %v", err)
	}
	if err := st.UpdateDatasourceTest(ctx, d.ID, true); err != nil {
		t.Fatalf("UpdateDatasourceTest: %v", err)
	}
	gd, _ = st.GetDatasource(ctx, d.ID)
	if gd.Host != "db2" || gd.LastTestOK == nil || !*gd.LastTestOK || gd.LastTestAt == nil {
		t.Fatalf("datasource updates not persisted: %+v", gd)
	}

	// Permissions
	err = st.WithTx(ctx, func(tx *sql.Tx) error {
		return UpsertPerm(ctx, tx, &Perm{UserID: u.ID, DatasourceID: d.ID, Permission: "read", CanExport: true})
	})
	if err != nil {
		t.Fatalf("UpsertPerm: %v", err)
	}
	p, err := st.GetPerm(ctx, u.ID, d.ID)
	if err != nil || p == nil || p.Permission != "read" || !p.CanExport {
		t.Fatalf("GetPerm: %+v err=%v", p, err)
	}
	if p, _ := st.GetPerm(ctx, "missing", d.ID); p != nil {
		t.Fatal("missing perm should be nil")
	}
	perms, _ := st.ListPerms(ctx)
	if len(perms) != 1 {
		t.Fatalf("ListPerms len = %d", len(perms))
	}

	// Labels replace & list
	labels := []Label{
		{DatasourceID: d.ID, SchemaName: "public", TableName: "t_orders", ColumnName: "", Label: "订单主表"},
		{DatasourceID: d.ID, SchemaName: "public", TableName: "t_orders", ColumnName: "order_no", Label: "订单号"},
	}
	if err := st.ReplaceLabels(ctx, d.ID, labels); err != nil {
		t.Fatalf("ReplaceLabels: %v", err)
	}
	gotLabels, _ := st.ListLabels(ctx, d.ID)
	if len(gotLabels) != 2 {
		t.Fatalf("ListLabels len = %d", len(gotLabels))
	}
	if err := st.ReplaceLabels(ctx, d.ID, labels[:1]); err != nil {
		t.Fatalf("ReplaceLabels 2: %v", err)
	}
	gotLabels, _ = st.ListLabels(ctx, d.ID)
	if len(gotLabels) != 1 || gotLabels[0].Label != "订单主表" {
		t.Fatalf("ReplaceLabels did not replace: %+v", gotLabels)
	}

	// Rules add/list/delete
	r1 := &ColumnRule{DatasourceID: d.ID, SchemaPattern: "*", TablePattern: "t_user", ColumnPattern: "phone", Mode: "masked"}
	r2 := &ColumnRule{DatasourceID: d.ID, SchemaPattern: "public", TablePattern: "*", ColumnPattern: "email", Mode: "hidden"}
	if err := st.AddRule(ctx, r1); err != nil || r1.ID == 0 {
		t.Fatalf("AddRule: %+v err=%v", r1, err)
	}
	_ = st.AddRule(ctx, r2)
	rules, _ := st.ListRules(ctx, d.ID)
	if len(rules) != 2 || rules[0].Mode != "masked" {
		t.Fatalf("ListRules: %+v", rules)
	}
	ok, err := st.DeleteRule(ctx, d.ID, r1.ID)
	if err != nil || !ok {
		t.Fatalf("DeleteRule: ok=%v err=%v", ok, err)
	}
	if ok, _ := st.DeleteRule(ctx, d.ID, r1.ID); ok {
		t.Fatal("deleting absent rule should report false")
	}
	rules, _ = st.ListRules(ctx, d.ID)
	if len(rules) != 1 || rules[0].ID != r2.ID {
		t.Fatalf("rules after delete: %+v", rules)
	}

	// Cascade delete removes perms/labels/rules
	if err := st.DeleteDatasource(ctx, d.ID); err != nil {
		t.Fatalf("DeleteDatasource: %v", err)
	}
	if gd, _ := st.GetDatasource(ctx, d.ID); gd != nil {
		t.Fatal("deleted datasource still readable")
	}
	if p, _ := st.GetPerm(ctx, u.ID, d.ID); p != nil {
		t.Fatal("perm should cascade delete")
	}
	if rules, _ := st.ListRules(ctx, d.ID); len(rules) != 0 {
		t.Fatalf("rules should cascade delete: %+v", rules)
	}
}

func TestAuditAndPrefsAndSettings(t *testing.T) {
	st := openTestStore(t)
	ctx := context.Background()
	if err := st.InsertAudit(ctx, &AuditLog{Username: "admin", Action: "login", Status: "ok"}); err != nil {
		t.Fatalf("InsertAudit: %v", err)
	}
	if err := st.InsertAudit(ctx, &AuditLog{Username: "admin", Action: "data.update", Status: "failed", Message: "conflict"}); err != nil {
		t.Fatalf("InsertAudit 2: %v", err)
	}
	logs, total, err := st.QueryAudit(ctx, AuditFilter{Action: "login", Page: 1, PageSize: 10})
	if err != nil || total != 1 || len(logs) != 1 || logs[0].Action != "login" {
		t.Fatalf("QueryAudit: total=%d len=%d err=%v", total, len(logs), err)
	}
	_, total, _ = st.QueryAudit(ctx, AuditFilter{Page: 1, PageSize: 1})
	if total != 2 {
		t.Fatalf("audit total = %d, want 2", total)
	}

	// Table preferences: SavePrefFields keeps columns_visible when nil and does not touch last_filters.
	u := &User{Username: "prefuser", PasswordHash: "h", DisplayName: "Pref", Role: "user", Enabled: true}
	if err := st.CreateUser(ctx, u); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	d := &Datasource{Name: "prefds", Driver: "postgres", Host: "db", Port: 5432, Database: "app", Username: "ds", PasswordEnc: []byte{1}, Options: map[string]any{}, Enabled: true}
	if err := st.CreateDatasource(ctx, d); err != nil {
		t.Fatalf("CreateDatasource: %v", err)
	}
	p := &TablePref{UserID: u.ID, DatasourceID: d.ID, SchemaName: "public", TableName: "t_orders", DefaultSortColumn: "id", DefaultSortDir: "asc", ColumnsVisible: []string{"id", "name"}, ColumnWidths: map[string]int{"id": 120}}
	if err := st.SavePrefFields(ctx, p); err != nil {
		t.Fatalf("SavePrefFields: %v", err)
	}
	if err := st.SaveLastFilters(ctx, u.ID, d.ID, "public", "t_orders", `[{"column":"status","op":"eq","value":"paid"}]`); err != nil {
		t.Fatalf("SaveLastFilters: %v", err)
	}
	p2 := &TablePref{UserID: u.ID, DatasourceID: d.ID, SchemaName: "public", TableName: "t_orders", DefaultSortColumn: "qty", DefaultSortDir: "desc"}
	if err := st.SavePrefFields(ctx, p2); err != nil {
		t.Fatalf("SavePrefFields 2: %v", err)
	}
	got, err := st.GetPref(ctx, u.ID, d.ID, "public", "t_orders")
	if err != nil || got == nil {
		t.Fatalf("GetPref: %+v err=%v", got, err)
	}
	if got.DefaultSortColumn != "qty" || got.DefaultSortDir != "desc" {
		t.Errorf("default sort not updated: %+v", got)
	}
	if len(got.ColumnsVisible) != 2 || got.ColumnWidths["id"] != 120 {
		t.Errorf("columns_visible/widths should be preserved when nil: %+v", got)
	}
	if string(got.LastFilters) != `[{"column":"status","op":"eq","value":"paid"}]` {
		t.Errorf("last_filters = %s", string(got.LastFilters))
	}
	// 表头显示配置：空值回落为 default，保存后按原值读回
	if got.HeaderDisplay != "default" {
		t.Errorf("header_display default = %q, want default", got.HeaderDisplay)
	}
	p3 := &TablePref{UserID: u.ID, DatasourceID: d.ID, SchemaName: "public", TableName: "t_orders", HeaderDisplay: "name,comment,type"}
	if err := st.SavePrefFields(ctx, p3); err != nil {
		t.Fatalf("SavePrefFields 3: %v", err)
	}
	got3, err := st.GetPref(ctx, u.ID, d.ID, "public", "t_orders")
	if err != nil || got3 == nil {
		t.Fatalf("GetPref 3: %+v err=%v", got3, err)
	}
	if got3.HeaderDisplay != "name,comment,type" {
		t.Errorf("header_display = %q, want name,comment,type", got3.HeaderDisplay)
	}
	if err := st.DeletePref(ctx, u.ID, d.ID, "public", "t_orders"); err != nil {
		t.Fatalf("DeletePref: %v", err)
	}
	if got, _ := st.GetPref(ctx, u.ID, d.ID, "public", "t_orders"); got != nil {
		t.Fatal("pref should be deleted")
	}

	// Settings
	if _, ok, _ := st.GetSetting(ctx, "k"); ok {
		t.Fatal("missing setting should report ok=false")
	}
	if err := st.SetSetting(ctx, "k", "v1"); err != nil {
		t.Fatalf("SetSetting: %v", err)
	}
	_ = st.SetSetting(ctx, "k", "v2")
	if v, ok, _ := st.GetSetting(ctx, "k"); !ok || v != "v2" {
		t.Fatalf("GetSetting = %q ok=%v", v, ok)
	}

	if got := TruncateValue("short"); got != "short" {
		t.Errorf("TruncateValue short = %q", got)
	}
	long := make([]rune, MaxAuditValueLen+10)
	for i := range long {
		long[i] = '字'
	}
	tr := TruncateValue(string(long))
	if len([]rune(tr)) != MaxAuditValueLen+len([]rune("…(已截断)")) {
		t.Errorf("TruncateValue long runes = %d", len([]rune(tr)))
	}
}
