package config

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Config is the on-disk configuration (see appendix A of the requirements).
type Config struct {
	Host                string `json:"host"`
	Port                int    `json:"port"`
	DataDir             string `json:"data_dir"`
	DBFile              string `json:"db_file"`
	SecretKey           string `json:"secret_key"`
	LogLevel            string `json:"log_level"`
	SessionTTLHours     int    `json:"session_ttl_hours"`
	QueryTimeoutSeconds int    `json:"query_timeout_seconds"`
	MaxPageSize         int    `json:"max_page_size"`
	ExportMaxRows       int    `json:"export_max_rows"`
	BatchEditMaxCells   int    `json:"batch_edit_max_cells"`
	BatchDeleteMaxRows  int    `json:"batch_delete_max_rows"`
	DatasourcePoolSize  int    `json:"datasource_pool_size"`
	DisplayTimezone     string `json:"display_timezone"`
	LoginMaxFailures    int    `json:"login_max_failures"`
	LoginLockMinutes    int    `json:"login_lock_minutes"`
	MaskKeepPrefix      int    `json:"mask_keep_prefix"`
	MaskKeepSuffix      int    `json:"mask_keep_suffix"`
	TLS                 bool   `json:"tls,omitempty"`
}

// NewSecretKey returns a random 32-byte hex string.
func NewSecretKey() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// Default returns a config with defaults and a freshly generated secret key.
func Default() (Config, error) {
	key, err := NewSecretKey()
	if err != nil {
		return Config{}, err
	}
	return Config{
		Host:                "0.0.0.0",
		Port:                9100,
		DataDir:             "data",
		DBFile:              "data/datascope.db",
		SecretKey:           key,
		LogLevel:            "info",
		SessionTTLHours:     12,
		QueryTimeoutSeconds: 30,
		MaxPageSize:         500,
		ExportMaxRows:       100000,
		BatchEditMaxCells:   500,
		BatchDeleteMaxRows:  200,
		DatasourcePoolSize:  4,
		DisplayTimezone:     "Asia/Shanghai",
		LoginMaxFailures:    5,
		LoginLockMinutes:    5,
		MaskKeepPrefix:      3,
		MaskKeepSuffix:      4,
	}, nil
}

// ApplyDefaults fills zero-valued optional fields with defaults.
func (c *Config) ApplyDefaults() {
	d, _ := Default()
	if c.Host == "" {
		c.Host = d.Host
	}
	if c.Port == 0 {
		c.Port = d.Port
	}
	if c.DataDir == "" {
		c.DataDir = d.DataDir
	}
	if c.DBFile == "" {
		c.DBFile = filepath.Join(c.DataDir, "datascope.db")
	}
	if c.LogLevel == "" {
		c.LogLevel = d.LogLevel
	}
	if c.SessionTTLHours <= 0 {
		c.SessionTTLHours = d.SessionTTLHours
	}
	if c.QueryTimeoutSeconds <= 0 {
		c.QueryTimeoutSeconds = d.QueryTimeoutSeconds
	}
	if c.MaxPageSize <= 0 {
		c.MaxPageSize = d.MaxPageSize
	}
	if c.ExportMaxRows <= 0 {
		c.ExportMaxRows = d.ExportMaxRows
	}
	if c.BatchEditMaxCells <= 0 {
		c.BatchEditMaxCells = d.BatchEditMaxCells
	}
	if c.BatchDeleteMaxRows <= 0 {
		c.BatchDeleteMaxRows = d.BatchDeleteMaxRows
	}
	if c.DatasourcePoolSize <= 0 {
		c.DatasourcePoolSize = d.DatasourcePoolSize
	}
	if c.DisplayTimezone == "" {
		c.DisplayTimezone = d.DisplayTimezone
	}
	if c.LoginMaxFailures <= 0 {
		c.LoginMaxFailures = d.LoginMaxFailures
	}
	if c.LoginLockMinutes <= 0 {
		c.LoginLockMinutes = d.LoginLockMinutes
	}
	if c.MaskKeepPrefix <= 0 {
		c.MaskKeepPrefix = d.MaskKeepPrefix
	}
	if c.MaskKeepSuffix <= 0 {
		c.MaskKeepSuffix = d.MaskKeepSuffix
	}
}

// Location returns the parsed display timezone.
func (c *Config) Location() *time.Location {
	loc, err := time.LoadLocation(c.DisplayTimezone)
	if err != nil {
		return time.UTC
	}
	return loc
}

// Validate checks critical fields before startup.
func (c *Config) Validate() error {
	if strings.TrimSpace(c.SecretKey) == "" {
		return errors.New("配置缺少 secret_key，请删除 config.json 后重新执行 datascope init（或手动补齐 64 位 hex 密钥）")
	}
	if _, err := time.LoadLocation(c.DisplayTimezone); err != nil {
		return fmt.Errorf("display_timezone 无效: %q", c.DisplayTimezone)
	}
	return nil
}

// WriteFile writes cfg as indented JSON with 0600 permissions.
func WriteFile(path string, cfg Config) error {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// Load reads a config file. If the file does not exist and create is true a
// default config is generated (with a fresh secret key) and written.
func Load(path string, create bool) (Config, bool, error) {
	var cfg Config
	data, err := os.ReadFile(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return cfg, false, err
		}
		if !create {
			return cfg, false, fmt.Errorf("配置文件不存在: %s", path)
		}
		cfg, err = Default()
		if err != nil {
			return cfg, false, err
		}
		if err := WriteFile(path, cfg); err != nil {
			return cfg, false, err
		}
		return cfg, true, nil
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return cfg, false, fmt.Errorf("解析配置文件 %s 失败: %w", path, err)
	}
	// Note: do not silently generate a missing secret_key on load (FR-INIT-06).
	rawSecret := cfg.SecretKey
	cfg.ApplyDefaults()
	if strings.TrimSpace(rawSecret) == "" {
		cfg.SecretKey = ""
	}
	return cfg, false, nil
}
