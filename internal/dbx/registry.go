package dbx

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/go-sql-driver/mysql"
	_ "github.com/jackc/pgx/v5/stdlib"
	_ "github.com/microsoft/go-mssqldb"
	go_ora "github.com/sijms/go-ora/v2"
	_ "gitee.com/chunanyong/dm"
	_ "gitcode.com/opengauss/openGauss-connector-go-pq"
)

// DriverInfo describes a supported datasource type for the admin UI.
type DriverInfo struct {
	Value         string `json:"value"`
	Label         string `json:"label"`
	DefaultPort   int    `json:"default_port"`
	ReadOnly      bool   `json:"read_only"`
	NeedsOracle   bool   `json:"needs_oracle,omitempty"`
	OptionsHint   string `json:"options_hint,omitempty"`
}

var DriverList = []DriverInfo{
	{Value: "mysql", Label: "MySQL 5.7 / 8.x", DefaultPort: 3306, OptionsHint: "可选 sslmode（require/skip-verify）；默认字符集 utf8mb4"},
	{Value: "doris", Label: "Apache Doris（MySQL 协议）", DefaultPort: 9030, OptionsHint: "默认端口 9030（FE 查询端口）；仅 Unique Key 模型表支持更新"},
	{Value: "postgres", Label: "PostgreSQL 10+", DefaultPort: 5432, OptionsHint: "sslmode 默认 prefer（可选 disable/require）"},
	{Value: "vastbase", Label: "Vastbase G100 / openGauss", DefaultPort: 5432, OptionsHint: "sslmode 默认 disable"},
	{Value: "oracle", Label: "Oracle 11g / 12c+", DefaultPort: 1521, NeedsOracle: true, OptionsHint: "可选连接方式（service/sid）、分页兼容（默认 11g ROWNUM 全版本通用，或 12c OFFSET/FETCH）与 SSL"},
	{Value: "dm", Label: "达梦 DM8", DefaultPort: 5236, OptionsHint: "库名位置填写默认模式（Schema）名"},
	{Value: "sqlserver", Label: "SQL Server 2012+ / 2008", DefaultPort: 1433, OptionsHint: "支持 主机\\实例名；可选兼容版本（2012/2008）与 encrypt"},
	{Value: "clickhouse", Label: "ClickHouse", DefaultPort: 8123, ReadOnly: true, OptionsHint: "HTTP 接口（默认 8123），secure 启用 HTTPS；固定只读"},
}

// ValidDriver reports whether driver is supported.
func ValidDriver(driver string) bool {
	for _, d := range DriverList {
		if d.Value == driver {
			return true
		}
	}
	return false
}

// NewDialect creates the dialect for a driver with datasource options.
func NewDialect(driver string, opts map[string]any) (Dialect, error) {
	switch driver {
	case "mysql", "doris":
		return newMySQLDialect(driver), nil
	case "postgres":
		return newPGDialect("postgres"), nil
	case "vastbase":
		return newPGDialect("vastbase"), nil
	case "oracle":
		return newOracleDialect(opts), nil
	case "dm":
		return newDMDialect(), nil
	case "sqlserver":
		return newMSSQLDialect(opts), nil
	case "clickhouse":
		return newClickHouseDialect(), nil
	}
	return nil, fmt.Errorf("不支持的数据库类型: %s", driver)
}

// ConnConfig is the resolved connection configuration (password decrypted).
type ConnConfig struct {
	Driver   string         `json:"driver"`
	Host     string         `json:"host"`
	Port     int            `json:"port"`
	Database string         `json:"database"`
	Username string         `json:"username"`
	Password string         `json:"password"`
	Options  map[string]any `json:"options"`
}

func (c ConnConfig) fingerprint() string {
	b, _ := json.Marshal(c)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:16])
}

func optBool(opts map[string]any, key string, def bool) bool {
	if opts == nil {
		return def
	}
	if v, ok := opts[key]; ok {
		switch x := v.(type) {
		case bool:
			return x
		case string:
			return strings.EqualFold(x, "true") || x == "1"
		}
	}
	return def
}

func buildDSN(c ConnConfig, queryTimeout time.Duration) (driverName, dsn string, err error) {
	addr := net.JoinHostPort(c.Host, fmt.Sprintf("%d", c.Port))
	timeout := 10 * time.Second
	switch c.Driver {
	case "mysql", "doris":
		mc := mysql.NewConfig()
		mc.User = c.Username
		mc.Passwd = c.Password
		mc.Net = "tcp"
		mc.Addr = addr
		mc.DBName = c.Database
		mc.ParseTime = true
		mc.Loc = time.Local
		mc.Timeout = timeout
		mc.ReadTimeout = queryTimeout + 5*time.Second
		mc.WriteTimeout = queryTimeout + 5*time.Second
		mc.Params = map[string]string{"charset": "utf8mb4"}
		if ssl := optString(c.Options, "sslmode", ""); ssl != "" {
			switch strings.ToLower(ssl) {
			case "true", "require", "required":
				mc.TLSConfig = "true"
			case "skip-verify":
				mc.TLSConfig = "skip-verify"
			}
		}
		return "mysql", mc.FormatDSN(), nil
	case "postgres", "vastbase":
		u := &url.URL{Scheme: "postgres", User: url.UserPassword(c.Username, c.Password), Host: addr, Path: "/" + c.Database}
		q := u.Query()
		if c.Driver == "postgres" {
			q.Set("sslmode", optString(c.Options, "sslmode", "prefer"))
			q.Set("default_query_exec_mode", "simple_protocol")
			u.RawQuery = q.Encode()
			return "pgx", u.String(), nil
		}
		q.Set("sslmode", optString(c.Options, "sslmode", "disable"))
		u.RawQuery = q.Encode()
		return "opengauss", u.String(), nil
	case "oracle":
		urlOpts := map[string]string{}
		if optString(c.Options, "oracle_conn", "service") == "sid" {
			urlOpts["SID"] = c.Database
		}
		if optBool(c.Options, "ssl", false) {
			urlOpts["ssl"] = "true"
		}
		return "oracle", go_ora.BuildUrl(c.Host, c.Port, c.Database, c.Username, c.Password, urlOpts), nil
	case "dm":
		esc := url.QueryEscape(c.Username) + ":" + url.QueryEscape(c.Password) + "@" + addr
		if c.Database != "" {
			esc += "/" + url.QueryEscape(c.Database)
		}
		return "dm", "dm://" + esc + "?connectTimeout=10000", nil
	case "sqlserver":
		host := c.Host
		instance := ""
		if i := strings.Index(host, `\`); i >= 0 {
			host, instance = host[:i], host[i+1:]
		}
		u := &url.URL{Scheme: "sqlserver", User: url.UserPassword(c.Username, c.Password), Host: net.JoinHostPort(host, fmt.Sprintf("%d", c.Port))}
		if instance != "" {
			u.Path = "/" + instance
		}
		q := u.Query()
		q.Set("database", c.Database)
		q.Set("encrypt", optString(c.Options, "encrypt", "false"))
		q.Set("TrustServerCertificate", "true")
		q.Set("connection timeout", "10")
		q.Set("app name", "datascope")
		u.RawQuery = q.Encode()
		return "sqlserver", u.String(), nil
	case "clickhouse":
		return "clickhouse-http", "", nil
	}
	return "", "", fmt.Errorf("不支持的数据库类型: %s", c.Driver)
}

// openDB creates a database/sql pool (without pinging).
func openDB(c ConnConfig, poolSize int, queryTimeout time.Duration) (*sql.DB, error) {
	if c.Driver == "clickhouse" {
		secure := optBool(c.Options, "secure", false)
		opts := &clickhouse.Options{
			Addr: []string{net.JoinHostPort(c.Host, fmt.Sprintf("%d", c.Port))},
			Auth: clickhouse.Auth{Database: c.Database, Username: c.Username, Password: c.Password},
			DialTimeout: 10 * time.Second,
			ReadTimeout: queryTimeout + 5*time.Second,
			Protocol:    clickhouse.HTTP,
		}
		if secure {
			opts.TLS = &tls.Config{MinVersion: tls.VersionTLS12}
		}
		db := clickhouse.OpenDB(opts)
		db.SetMaxOpenConns(poolSize)
		db.SetMaxIdleConns(poolSize)
		db.SetConnMaxIdleTime(10 * time.Minute)
		return db, nil
	}
	driverName, dsn, err := buildDSN(c, queryTimeout)
	if err != nil {
		return nil, err
	}
	db, err := sql.Open(driverName, dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(poolSize)
	db.SetMaxIdleConns(poolSize)
	db.SetConnMaxIdleTime(10 * time.Minute)
	db.SetConnMaxLifetime(2 * time.Hour)
	return db, nil
}

type poolEntry struct {
	db   *sql.DB
	d    Dialect
	fp   string
}

// Manager caches one connection pool per datasource.
type Manager struct {
	mu           sync.Mutex
	pools        map[string]*poolEntry
	poolSize     int
	queryTimeout time.Duration
}

func NewManager(poolSize int, queryTimeout time.Duration) *Manager {
	return &Manager{pools: map[string]*poolEntry{}, poolSize: poolSize, queryTimeout: queryTimeout}
}

// Get returns the pool and dialect for a datasource, recreating the pool if the config changed.
func (m *Manager) Get(dsID string, c ConnConfig) (*sql.DB, Dialect, error) {
	d, err := NewDialect(c.Driver, c.Options)
	if err != nil {
		return nil, nil, err
	}
	fp := c.fingerprint()
	m.mu.Lock()
	defer m.mu.Unlock()
	if e, ok := m.pools[dsID]; ok {
		if e.fp == fp {
			return e.db, e.d, nil
		}
		_ = e.db.Close()
		delete(m.pools, dsID)
	}
	db, err := openDB(c, m.poolSize, m.queryTimeout)
	if err != nil {
		return nil, nil, err
	}
	m.pools[dsID] = &poolEntry{db: db, d: d, fp: fp}
	return db, d, nil
}

// Evict closes and removes a datasource pool (after update/delete).
func (m *Manager) Evict(dsID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if e, ok := m.pools[dsID]; ok {
		_ = e.db.Close()
		delete(m.pools, dsID)
	}
}

// CloseAll closes every pooled connection (graceful shutdown).
func (m *Manager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, e := range m.pools {
		_ = e.db.Close()
		delete(m.pools, id)
	}
}

// TestConnection opens a short-lived connection, pings and runs SELECT 1.
func (m *Manager) TestConnection(ctx context.Context, c ConnConfig) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	start := time.Now()
	db, err := openDB(c, 1, 10*time.Second)
	if err != nil {
		return 0, err
	}
	defer db.Close()
	if err := db.PingContext(ctx); err != nil {
		return time.Since(start).Milliseconds(), err
	}
	testSQL := "SELECT 1"
	if c.Driver == "oracle" || c.Driver == "dm" {
		testSQL = "SELECT 1 FROM DUAL"
	}
	var one any
	if err := db.QueryRowContext(ctx, testSQL).Scan(&one); err != nil {
		return time.Since(start).Milliseconds(), err
	}
	return time.Since(start).Milliseconds(), nil
}
