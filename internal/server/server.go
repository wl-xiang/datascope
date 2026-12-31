// Package server implements the HTTP API, session auth, permission checks and
// static single-file frontend delivery.
package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"datascope/internal/config"
	"datascope/internal/cryptox"
	"datascope/internal/dbx"
	"datascope/internal/store"
)

var Version = "1.0.0"

type Server struct {
	cfg      config.Config
	store    *store.Store
	dbm      *dbx.Manager
	mux      *http.ServeMux
	webFS    fs.FS
	index    []byte
	csp      string
	limiter  *loginLimiter
	inflight *inflightGuard
	counts   *countCache
	tableCnt *tableCountCache
	loc      *time.Location
}

// New constructs the server with all routes registered.
func New(cfg config.Config, st *store.Store, webFS fs.FS) *Server {
	s := &Server{
		cfg:      cfg,
		store:    st,
		dbm:      dbx.NewManager(cfg.DatasourcePoolSize, time.Duration(cfg.QueryTimeoutSeconds)*time.Second),
		mux:      http.NewServeMux(),
		webFS:    webFS,
		limiter:  newLoginLimiter(cfg.LoginMaxFailures, time.Duration(cfg.LoginLockMinutes)*time.Minute),
		inflight: newInflightGuard(),
		counts:   newCountCache(60 * time.Second),
		tableCnt: newTableCountCache(60 * time.Second),
		loc:      cfg.Location(),
	}
	s.loadIndex()
	s.routes()
	return s
}

// Close releases database pools.
func (s *Server) Close() {
	s.dbm.CloseAll()
}

// Handler returns the root HTTP handler with global middleware.
func (s *Server) Handler() http.Handler {
	return s.recoverMW(s.logMW(s.headersMW(s.csrfMW(s.mux))))
}

func (s *Server) loadIndex() {
	data, err := fs.ReadFile(s.webFS, "web/dist/index.html")
	if err == nil {
		s.index = data
	}
	var hashes []string
	scriptRe := regexp.MustCompile(`(?is)<script([^>]*)>(.*?)</script>`)
	for _, m := range scriptRe.FindAllSubmatch(data, -1) {
		attrs := strings.ToLower(string(m[1]))
		if strings.Contains(attrs, "src=") {
			continue
		}
		content := m[2]
		if len(content) == 0 {
			continue
		}
		sum := sha256.Sum256(content)
		hashes = append(hashes, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'")
	}
	scriptSrc := "'self'"
	if len(hashes) > 0 {
		scriptSrc = "'self' " + strings.Join(hashes, " ")
	}
	s.csp = "default-src 'self'; script-src " + scriptSrc + "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
}

func (s *Server) routes() {
	m := s.mux
	m.HandleFunc("GET /api/health", s.handleHealth)
	m.HandleFunc("POST /api/auth/login", s.handleLogin)
	m.HandleFunc("POST /api/auth/logout", s.withAuth(s.handleLogout))
	m.HandleFunc("GET /api/me", s.withAuth(s.handleMe))
	m.HandleFunc("POST /api/me/password", s.withAuth(s.handleChangePassword))

	m.HandleFunc("GET /api/admin/users", s.withAdmin(s.handleListUsers))
	m.HandleFunc("POST /api/admin/users", s.withAdmin(s.handleCreateUser))
	m.HandleFunc("GET /api/admin/users/import-template", s.withAdmin(s.handleUserImportTemplate))
	m.HandleFunc("POST /api/admin/users/import/preview", s.withAdmin(s.handleUserImportPreview))
	m.HandleFunc("POST /api/admin/users/import", s.withAdmin(s.handleUserImport))
	m.HandleFunc("PATCH /api/admin/users/{id}", s.withAdmin(s.handleUpdateUser))
	m.HandleFunc("POST /api/admin/users/{id}/reset-password", s.withAdmin(s.handleResetPassword))

	m.HandleFunc("GET /api/admin/datasources", s.withAdmin(s.handleAdminListDS))
	m.HandleFunc("POST /api/admin/datasources", s.withAdmin(s.handleCreateDS))
	m.HandleFunc("GET /api/admin/datasources/{id}", s.withAdmin(s.handleAdminGetDS))
	m.HandleFunc("PATCH /api/admin/datasources/{id}", s.withAdmin(s.handleUpdateDS))
	m.HandleFunc("DELETE /api/admin/datasources/{id}", s.withAdmin(s.handleDeleteDS))
	m.HandleFunc("POST /api/admin/datasources/test", s.withAdmin(s.handleTestDS))
	m.HandleFunc("GET /api/admin/datasources/{id}/labels", s.withAdmin(s.handleGetLabels))
	m.HandleFunc("PUT /api/admin/datasources/{id}/labels", s.withAdmin(s.handlePutLabels))
	m.HandleFunc("GET /api/admin/datasources/{id}/column-rules", s.withAdmin(s.handleListRules))
	m.HandleFunc("POST /api/admin/datasources/{id}/column-rules", s.withAdmin(s.handleAddRule))
	m.HandleFunc("DELETE /api/admin/datasources/{id}/column-rules/{ruleId}", s.withAdmin(s.handleDeleteRule))

	m.HandleFunc("GET /api/admin/permissions", s.withAdmin(s.handleGetPerms))
	m.HandleFunc("PUT /api/admin/permissions", s.withAdmin(s.handlePutPerms))
	m.HandleFunc("GET /api/audit-logs", s.withAdmin(s.handleAuditLogs))

	m.HandleFunc("GET /api/datasources", s.withAuth(s.handleListDatasources))
	m.HandleFunc("GET /api/datasources/search", s.withAuth(s.handleSearchTables))
	m.HandleFunc("GET /api/datasources/{id}/schemas", s.withAuth(s.handleSchemas))
	m.HandleFunc("GET /api/datasources/{id}/tables", s.withAuth(s.handleTables))
	m.HandleFunc("GET /api/datasources/{id}/tables/{schema}/{table}/columns", s.withAuth(s.handleColumns))
	m.HandleFunc("POST /api/datasources/{id}/tables/{schema}/{table}/query", s.withAuth(s.handleQuery))
	m.HandleFunc("POST /api/datasources/{id}/tables/{schema}/{table}/count", s.withAuth(s.handleCount))
	m.HandleFunc("GET /api/datasources/{id}/tables/{schema}/{table}/export", s.withAuth(s.handleExport))
	m.HandleFunc("PUT /api/datasources/{id}/tables/{schema}/{table}/rows", s.withAuth(s.handleEditRows))

	m.HandleFunc("GET /api/ui/preferences/{ds}/{schema}/{table}", s.withAuth(s.handleGetPref))
	m.HandleFunc("PUT /api/ui/preferences/{ds}/{schema}/{table}", s.withAuth(s.handlePutPref))
	m.HandleFunc("GET /api/ui/sidebar", s.withAuth(s.handleGetSidebar))
	m.HandleFunc("PUT /api/ui/sidebar", s.withAuth(s.handlePutSidebar))
	m.HandleFunc("GET /api/meta/drivers", s.withAuth(s.handleDrivers))

	m.HandleFunc("/", s.handleStatic)
}

// ---------- Middleware ----------

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = 200
	}
	return w.ResponseWriter.Write(b)
}

func randID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func clientIP(r *http.Request) string {
	ip := r.RemoteAddr
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		ip = host
	}
	return ip
}

func (s *Server) headersMW(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", s.csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) csrfMW(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") && r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if r.Header.Get("X-Requested-With") != "datascope" {
				writeErr(w, r, http.StatusForbidden, "csrf_failed", "请求缺少必要的安全请求头，请刷新页面后重试")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) recoverMW(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("panic recovered", "module", "http", "error", fmt.Sprint(rec), "path", r.URL.Path)
				writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *Server) logMW(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		reqID := randID()
		w.Header().Set("X-Request-Id", reqID)
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			slog.Info("request", "module", "http", "request_id", reqID, "method", r.Method, "path", r.URL.Path, "status", sw.status, "dur_ms", time.Since(start).Milliseconds(), "ip", clientIP(r))
		}
	})
}

// ---------- JSON helpers ----------

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeData(w http.ResponseWriter, data any) {
	writeJSON(w, http.StatusOK, map[string]any{"data": data})
}

type apiErrorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

func writeErr(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	writeErrDetails(w, r, status, code, message, nil)
}

func writeErrDetails(w http.ResponseWriter, r *http.Request, status int, code, message string, details any) {
	writeJSON(w, status, map[string]any{"error": apiErrorBody{Code: code, Message: message, Details: details}})
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 4<<20))
	if err := dec.Decode(dst); err != nil {
		return errors.New("请求格式无效")
	}
	return nil
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeData(w, map[string]any{"status": "ok", "version": Version})
}

// ---------- Auth context helpers ----------

type ctxKey string

const ctxUser ctxKey = "user"
const ctxSession ctxKey = "session"

func userFrom(r *http.Request) *store.User {
	u, _ := r.Context().Value(ctxUser).(*store.User)
	return u
}

func sessionFrom(r *http.Request) *store.Session {
	sess, _ := r.Context().Value(ctxSession).(*store.Session)
	return sess
}

// ---------- Static ----------

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/api") {
		writeErr(w, r, http.StatusNotFound, "not_found", "接口不存在")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if r.URL.Path == "/favicon.ico" {
		s.serveFavicon(w, r, "ico")
		return
	}
	if r.URL.Path == "/favicon.svg" {
		s.serveFavicon(w, r, "svg")
		return
	}
	if len(s.index) == 0 {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<!doctype html><meta charset=utf-8><title>DataScope</title><body style='font-family:sans-serif;padding:40px'>前端尚未构建，请执行 <code>make web</code> 后重新启动。</body>"))
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(s.index)
}

// ---------- Access resolution ----------

type apiErr struct {
	Status  int
	Code    string
	Message string
	Details any
}

func writeAPIErr(w http.ResponseWriter, r *http.Request, e *apiErr) {
	writeErrDetails(w, r, e.Status, e.Code, e.Message, e.Details)
}

type access struct {
	user      *store.User
	ds        *store.Datasource
	perm      string // read | write (effective for the current schema/table when applicable)
	canExport bool
	isAdmin   bool
	scopes    *permScopeSet
	db        *sql.DB
	dialect   dbx.Dialect
}

func (s *Server) cfgForDS(ds *store.Datasource) (dbx.ConnConfig, error) {
	pw, err := cryptox.Decrypt(s.cfg.SecretKey, ds.PasswordEnc)
	if err != nil {
		return dbx.ConnConfig{}, err
	}
	opts := ds.Options
	if opts == nil {
		opts = map[string]any{}
	}
	return dbx.ConnConfig{Driver: ds.Driver, Host: ds.Host, Port: ds.Port, Database: ds.Database, Username: ds.Username, Password: pw, Options: opts}, nil
}

// visibleDatasources returns datasources visible to the user with permission levels.
type dsWithPerm struct {
	*store.Datasource
	Perm      string        `json:"permission"`
	CanExport bool          `json:"can_export"`
	Scopes    *permScopeSet `json:"-"`
}

func (s *Server) visibleDatasources(ctx context.Context, u *store.User) ([]dsWithPerm, error) {
	all, err := s.store.ListDatasources(ctx)
	if err != nil {
		return nil, err
	}
	var out []dsWithPerm
	if u.Role == "admin" {
		for _, d := range all {
			if d.Enabled {
				out = append(out, dsWithPerm{Datasource: d, Perm: "write", CanExport: true})
			}
		}
		return out, nil
	}
	perms, err := s.store.ListUserPermScopes(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	byDS := map[string][]*store.PermScope{}
	for _, p := range perms {
		byDS[p.DatasourceID] = append(byDS[p.DatasourceID], p)
	}
	for _, d := range all {
		if !d.Enabled {
			continue
		}
		set := newPermScopeSet(false, byDS[d.ID])
		if set.HasAny() {
			out = append(out, dsWithPerm{Datasource: d, Perm: set.MaxPermission(), CanExport: set.AnyExport(), Scopes: set})
		}
	}
	return out, nil
}

// resolveAccess checks connection-level permissions (schemas/tables listing).
func (s *Server) resolveAccess(r *http.Request, dsID string, needWrite, needExport bool) (*access, *apiErr) {
	return s.resolveAccessFor(r, dsID, "", "", needWrite, needExport)
}

// resolveTableAccess checks table-level permissions based on authorization scopes.
func (s *Server) resolveTableAccess(r *http.Request, dsID, schema, table string, needWrite, needExport bool) (*access, *apiErr) {
	return s.resolveAccessFor(r, dsID, schema, table, needWrite, needExport)
}

func (s *Server) resolveAccessFor(r *http.Request, dsID, schema, table string, needWrite, needExport bool) (*access, *apiErr) {
	u := userFrom(r)
	ctx := r.Context()
	ds, err := s.store.GetDatasource(ctx, dsID)
	if err != nil {
		return nil, &apiErr{500, "internal_error", "服务器内部错误", nil}
	}
	if ds == nil || !ds.Enabled {
		return nil, &apiErr{http.StatusNotFound, "datasource_not_found", "该连接不存在或已停用", nil}
	}
	a := &access{user: u, ds: ds, isAdmin: u.Role == "admin"}
	if a.isAdmin {
		a.scopes = newPermScopeSet(true, nil)
	} else {
		dscopes, err := s.store.ListUserDatasourcePermScopes(ctx, u.ID, ds.ID)
		if err != nil {
			return nil, &apiErr{500, "internal_error", "服务器内部错误", nil}
		}
		a.scopes = newPermScopeSet(false, dscopes)
		if !a.scopes.HasAny() {
			return nil, &apiErr{http.StatusNotFound, "datasource_not_found", "该连接不存在或无权访问", nil}
		}
	}
	if schema != "" && table != "" {
		if ae := a.authorizeTableRule(schema, table, needWrite, needExport); ae != nil {
			return nil, ae
		}
	} else {
		a.perm = a.scopes.MaxPermission()
		a.canExport = a.scopes.AnyExport()
		if needWrite && a.perm != "write" {
			return nil, &apiErr{http.StatusForbidden, "write_forbidden", "您没有该连接的写权限", nil}
		}
		if needExport && !a.canExport {
			return nil, &apiErr{http.StatusForbidden, "export_forbidden", "未授予导出权限", nil}
		}
	}
	cc, err := s.cfgForDS(ds)
	if err != nil {
		slog.Error("datasource config error", "module", "datasource", "ds", ds.ID, "error", err.Error())
		return nil, &apiErr{http.StatusInternalServerError, "datasource_config_error", "数据源配置异常，请联系管理员", nil}
	}
	db, d, err := s.dbm.Get(ds.ID, cc)
	if err != nil {
		return nil, &apiErr{http.StatusBadRequest, "datasource_config_error", "数据源配置无效，请联系管理员检查配置", nil}
	}
	a.db = db
	a.dialect = d
	return a, nil
}

// ---------- Audit helper ----------

func (s *Server) audit(r *http.Request, a store.AuditLog) {
	if u := userFrom(r); u != nil {
		if a.UserID == "" {
			a.UserID = u.ID
		}
		if a.Username == "" {
			a.Username = u.Username
		}
	}
	if a.IP == "" && r != nil {
		a.IP = clientIP(r)
	}
	a.OldValue = store.TruncateValue(a.OldValue)
	a.NewValue = store.TruncateValue(a.NewValue)
	ctx := context.Background()
	if r != nil {
		ctx = r.Context()
	}
	if err := s.store.InsertAudit(ctx, &a); err != nil {
		slog.Error("audit insert failed", "module", "audit", "error", err.Error())
	}
}

// ---------- In-flight query guard (NFR-OPS-06) ----------

type inflightGuard struct {
	mu   sync.Mutex
	busy map[string]bool
}

func newInflightGuard() *inflightGuard { return &inflightGuard{busy: map[string]bool{}} }

func (g *inflightGuard) tryAcquire(key string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.busy[key] {
		return false
	}
	g.busy[key] = true
	return true
}

func (g *inflightGuard) release(key string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.busy, key)
}

// ---------- Count cache (60s) ----------

type countCache struct {
	mu  sync.Mutex
	ttl time.Duration
	m   map[string]countEntry
}

type countEntry struct {
	n   int64
	exp time.Time
}

func newCountCache(ttl time.Duration) *countCache {
	return &countCache{ttl: ttl, m: map[string]countEntry{}}
}

func (c *countCache) get(key string) (int64, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.m[key]
	if !ok || time.Now().After(e.exp) {
		return 0, false
	}
	return e.n, true
}

func (c *countCache) set(key string, n int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.m[key] = countEntry{n: n, exp: time.Now().Add(c.ttl)}
}

func (c *countCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.m = map[string]countEntry{}
}

// ---------- Table count cache ----------

type tableCountCache struct {
	mu  sync.Mutex
	ttl time.Duration
	m   map[string]ttlInt
}

type ttlInt struct {
	n   int
	exp time.Time
}

func newTableCountCache(ttl time.Duration) *tableCountCache {
	return &tableCountCache{ttl: ttl, m: map[string]ttlInt{}}
}

func (c *tableCountCache) get(key string) (int, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.m[key]
	if !ok || time.Now().After(e.exp) {
		return 0, false
	}
	return e.n, true
}

func (c *tableCountCache) set(key string, n int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.m[key] = ttlInt{n: n, exp: time.Now().Add(c.ttl)}
}

func (c *tableCountCache) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.m = map[string]ttlInt{}
}
