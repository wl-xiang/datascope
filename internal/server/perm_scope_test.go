package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"testing/fstest"

	"datascope/internal/config"
	"datascope/internal/store"
)

func TestPermScopeSetResolution(t *testing.T) {
	s := newPermScopeSet(false, []*store.PermScope{
		{ScopeType: "table", SchemaName: "public", TableName: "t_orders", Permission: "read", CanExport: true},
		{ScopeType: "schema", SchemaName: "hr", TableName: "ignored", Permission: "write", CanExport: false},
		{ScopeType: "table", SchemaName: "hr", TableName: "extra_table", Permission: "read", CanExport: true},
	})

	if !s.HasAny() || !s.CanAccessSchema("public") || !s.CanAccessSchema("hr") || s.CanAccessSchema("secret") {
		t.Fatal("schema visibility mismatch")
	}
	if s.IsFullSchema("public") || !s.IsFullSchema("hr") {
		t.Fatal("IsFullSchema mismatch")
	}
	if perm, ce, ok := s.TablePermission("public", "t_orders"); !ok || perm != "read" || !ce {
		t.Fatalf("t_orders perm mismatch: %s %v %v", perm, ce, ok)
	}
	// Schema write + table read on hr.extra_table -> union should grant write on extra_table, and read+export.
	if perm, ce, ok := s.TablePermission("hr", "extra_table"); !ok || perm != "write" || !ce {
		t.Fatalf("extra_table union perm mismatch: %s %v %v", perm, ce, ok)
	}
	if _, _, ok := s.TablePermission("hr", "departments"); !ok {
		t.Fatal("hr.departments should be covered by hr schema grant")
	}
	if _, _, ok := s.TablePermission("public", "t_secret"); ok {
		t.Fatal("public.t_secret must NOT be granted")
	}
	if _, _, ok := s.TablePermission("secret", "t"); ok {
		t.Fatal("secret schema must NOT be granted")
	}
}

func TestAuthorizeTableRuleAndNoRemoteLeak(t *testing.T) {
	ctx := context.Background()
	cfg, err := config.Default()
	if err != nil {
		t.Fatal(err)
	}
	cfg.DBFile = filepath.Join(t.TempDir(), "ds.db")
	st, err := store.Open(cfg.DBFile)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	u := &store.User{ID: store.NewID(), Username: "alice", PasswordHash: "x", DisplayName: "Alice", Role: "user", Enabled: true}
	if err := st.CreateUser(ctx, u); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	// Point datasource to an unreachable port: if permission checks touch remote DB first, tests would hang/fail differently.
	ds := &store.Datasource{
		ID: store.NewID(), Name: "未授权防探测库", Driver: "postgres", Host: "127.0.0.1", Port: 59999,
		Database: "db", Username: "u", PasswordEnc: []byte{1, 2, 3}, Options: map[string]any{}, Enabled: true,
	}
	if err := st.CreateDatasource(ctx, ds); err != nil {
		t.Fatalf("CreateDatasource: %v", err)
	}
	grantScopes := []*store.PermScope{
		{ScopeType: "table", SchemaName: "public", TableName: "t_orders", Permission: "read", CanExport: false},
	}
	if err := st.WithTx(ctx, func(tx *sql.Tx) error {
		return store.ReplaceUserDatasourceScopesTx(ctx, tx, u.ID, ds.ID, grantScopes)
	}); err != nil {
		t.Fatal(err)
	}

	srv := New(cfg, st, fstest.MapFS{})
	defer srv.Close()

	mkReq := func(method, path string, body any) *http.Request {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		return req.WithContext(context.WithValue(req.Context(), ctxUser, u))
	}

	// 1) Ungranted table in granted schema must 404 before connecting to 59999.
	_, ae := srv.resolveTableAccess(mkReq("GET", "/x", nil), ds.ID, "public", "t_customers", false, false)
	if ae == nil || ae.Status != 404 || ae.Code != "table_not_found" {
		t.Fatalf("ungranted table should return 404 table_not_found, got %+v", ae)
	}
	// 2) Ungranted schema must 404.
	_, ae = srv.resolveTableAccess(mkReq("GET", "/x", nil), ds.ID, "secret", "t", false, false)
	if ae == nil || ae.Status != 404 {
		t.Fatalf("ungranted schema should return 404, got %+v", ae)
	}
	// 3) No permission to whole other datasource -> 404.
	_, ae = srv.resolveAccess(mkReq("GET", "/x", nil), "ds-missing", false, false)
	if ae == nil || ae.Status != 404 {
		t.Fatalf("missing ds should return 404, got %+v", ae)
	}

	// 4) PUT via admin handler with multi-granularity, then GET scopes back.
	admin := &store.User{ID: store.NewID(), Username: "admin", Role: "admin", Enabled: true}
	adminReq := httptest.NewRequest("PUT", "/api/admin/permissions", bytes.NewBufferString(`{
	  "grants": [
	    {"user_id":"`+u.ID+`","datasource_id":"`+ds.ID+`","scopes":[
	      {"scope_type":"schema","schema_name":"public","permission":"read","can_export":true},
	      {"scope_type":"table","schema_name":"hr","table_name":"employees","permission":"write","can_export":true}
	    ]}
	  ]
	}`)).WithContext(context.WithValue(context.Background(), ctxUser, admin))
	adminReq.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.handlePutPerms(rec, adminReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("handlePutPerms status=%d body=%s", rec.Code, rec.Body.String())
	}
	scopes, _ := st.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
	if len(scopes) != 2 {
		t.Fatalf("expected 2 scopes after PUT, got %d", len(scopes))
	}

	// 5) Invalid scope payload must reject atomically with 400 and leave previous rules untouched.
	badReq := httptest.NewRequest("PUT", "/api/admin/permissions", bytes.NewBufferString(`{
	  "grants": [
	    {"user_id":"`+u.ID+`","datasource_id":"`+ds.ID+`","scopes":[{"scope_type":"table","schema_name":"public","table_name":"","permission":"read"}]}
	  ]
	}`)).WithContext(context.WithValue(context.Background(), ctxUser, admin))
	badReq.Header.Set("Content-Type", "application/json")
	badRec := httptest.NewRecorder()
	srv.handlePutPerms(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty table_name, got %d", badRec.Code)
	}
	still, _ := st.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
	if len(still) != 2 {
		t.Fatalf("invalid PUT modified existing scopes: %+v", still)
	}

	// 6) Legacy entries format still works (connection-level replacement).
	legacyReq := httptest.NewRequest("PUT", "/api/admin/permissions", bytes.NewBufferString(`{
	  "entries": [{"user_id":"`+u.ID+`","datasource_id":"`+ds.ID+`","permission":"write","can_export":false}]
	}`)).WithContext(context.WithValue(context.Background(), ctxUser, admin))
	legacyReq.Header.Set("Content-Type", "application/json")
	legacyRec := httptest.NewRecorder()
	srv.handlePutPerms(legacyRec, legacyReq)
	if legacyRec.Code != http.StatusOK {
		t.Fatalf("legacy PUT failed: %d %s", legacyRec.Code, legacyRec.Body.String())
	}
	legacyScopes, _ := st.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
	if len(legacyScopes) != 1 || legacyScopes[0].ScopeType != "connection" || legacyScopes[0].Permission != "write" {
		t.Fatalf("legacy replacement mismatch: %+v", legacyScopes)
	}
}

func TestPermScopeColumnLevelGrant(t *testing.T) {
	// 字段级授权：只开放指定字段，其余字段对普通用户不可见
	s := newPermScopeSet(false, []*store.PermScope{
		{ScopeType: "columns", SchemaName: "public", TableName: "t_orders", Columns: []string{"id", "amount"}, Permission: "read", CanExport: true},
	})
	if !s.HasAny() || !s.CanAccessSchema("public") {
		t.Fatal("columns scope should grant schema access")
	}
	if perm, ce, ok := s.TablePermission("public", "t_orders"); !ok || perm != "read" || !ce {
		t.Fatalf("columns scope perm mismatch: %s %v %v", perm, ce, ok)
	}
	if _, _, ok := s.TablePermission("public", "t_secret"); ok {
		t.Fatal("columns scope must not grant other tables")
	}
	cols, restricted := s.VisibleColumns("public", "t_orders")
	if !restricted || len(cols) != 2 || cols[0] != "amount" || cols[1] != "id" {
		t.Fatalf("VisibleColumns mismatch: %v %v", cols, restricted)
	}
	if _, restricted := s.VisibleColumns("public", "t_other"); restricted {
		t.Fatal("other tables must not be restricted")
	}

	// 整表授权覆盖字段限制（取并集语义：整表可见）
	s2 := newPermScopeSet(false, []*store.PermScope{
		{ScopeType: "columns", SchemaName: "public", TableName: "t_orders", Columns: []string{"id"}, Permission: "read"},
		{ScopeType: "table", SchemaName: "public", TableName: "t_orders", Permission: "write"},
	})
	if _, restricted := s2.VisibleColumns("public", "t_orders"); restricted {
		t.Fatal("table-level grant must lift column restriction")
	}

	// 字段列表为空的规则不生效
	s3 := newPermScopeSet(false, []*store.PermScope{
		{ScopeType: "columns", SchemaName: "public", TableName: "t_orders", Permission: "read"},
	})
	if s3.HasAny() {
		t.Fatal("columns scope without columns must be ignored")
	}
}

func TestPutPermsRejectsEmptyColumnScope(t *testing.T) {
	ctx := context.Background()
	cfg, err := config.Default()
	if err != nil {
		t.Fatal(err)
	}
	cfg.DBFile = filepath.Join(t.TempDir(), "ds.db")
	st, err := store.Open(cfg.DBFile)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	u := &store.User{ID: store.NewID(), Username: "bob", PasswordHash: "x", DisplayName: "Bob", Role: "user", Enabled: true}
	if err := st.CreateUser(ctx, u); err != nil {
		t.Fatal(err)
	}
	ds := &store.Datasource{
		ID: store.NewID(), Name: "列级授权库", Driver: "postgres", Host: "127.0.0.1", Port: 59998,
		Database: "db", Username: "u", PasswordEnc: []byte{1, 2, 3}, Options: map[string]any{}, Enabled: true,
	}
	if err := st.CreateDatasource(ctx, ds); err != nil {
		t.Fatal(err)
	}
	srv := New(cfg, st, fstest.MapFS{})
	defer srv.Close()
	admin := &store.User{ID: store.NewID(), Username: "admin", Role: "admin", Enabled: true}

	doPut := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("PUT", "/api/admin/permissions", bytes.NewBufferString(body)).
			WithContext(context.WithValue(context.Background(), ctxUser, admin))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.handlePutPerms(rec, req)
		return rec
	}

	// 空字段列表必须被拒绝
	bad := doPut(`{"grants":[{"user_id":"` + u.ID + `","datasource_id":"` + ds.ID + `","scopes":[
	  {"scope_type":"columns","schema_name":"public","table_name":"t_orders","columns":[],"permission":"read"}
	]}]}`)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty columns, got %d %s", bad.Code, bad.Body.String())
	}
	scopes, _ := st.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
	if len(scopes) != 0 {
		t.Fatalf("rejected PUT must not persist scopes: %+v", scopes)
	}

	// 合法字段列表保存成功并可读回
	ok := doPut(`{"grants":[{"user_id":"` + u.ID + `","datasource_id":"` + ds.ID + `","scopes":[
	  {"scope_type":"columns","schema_name":"public","table_name":"t_orders","columns":["id","amount"],"permission":"read","can_export":true}
	]}]}`)
	if ok.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d %s", ok.Code, ok.Body.String())
	}
	scopes, _ = st.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
	if len(scopes) != 1 || scopes[0].ScopeType != "columns" || len(scopes[0].Columns) != 2 {
		t.Fatalf("columns scope not persisted: %+v", scopes)
	}

	// 同一张表的多条字段级规则应合并为一条，字段取并集
	merged := doPut(`{"grants":[{"user_id":"` + u.ID + `","datasource_id":"` + ds.ID + `","scopes":[
	  {"scope_type":"columns","schema_name":"public","table_name":"t_orders","columns":["id"],"permission":"read"},
	  {"scope_type":"columns","schema_name":"public","table_name":"t_orders","columns":["amount","status"],"permission":"write","can_export":true}
	]}]}`)
	if merged.Code != http.StatusOK {
		t.Fatalf("expected 200 for merged columns, got %d %s", merged.Code, merged.Body.String())
	}
	scopes, _ = st.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
	if len(scopes) != 1 {
		t.Fatalf("expected 1 merged scope, got %d: %+v", len(scopes), scopes)
	}
	if len(scopes[0].Columns) != 3 || scopes[0].Permission != "write" || !scopes[0].CanExport {
		t.Fatalf("merged columns scope mismatch: %+v", scopes[0])
	}
}
