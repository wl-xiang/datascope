package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultAndApplyDefaults(t *testing.T) {
	d, err := Default()
	if err != nil {
		t.Fatalf("Default: %v", err)
	}
	if d.Port != 9100 || d.MaxPageSize != 500 || d.MaskKeepPrefix != 3 || d.MaskKeepSuffix != 4 {
		t.Fatalf("unexpected defaults: %+v", d)
	}
	if len(d.SecretKey) != 64 {
		t.Fatalf("secret key length = %d, want 64", len(d.SecretKey))
	}
	var zero Config
	zero.ApplyDefaults()
	if zero.Host != "0.0.0.0" || zero.Port != 9100 || zero.DBFile != filepath.Join("data", "datascope.db") {
		t.Fatalf("ApplyDefaults host/port/dbfile unexpected: %+v", zero)
	}
	if zero.MaskKeepPrefix != 3 || zero.MaskKeepSuffix != 4 {
		t.Fatalf("mask defaults not applied for zero config: prefix=%d suffix=%d", zero.MaskKeepPrefix, zero.MaskKeepSuffix)
	}
	if zero.QueryTimeoutSeconds != 30 || zero.SessionTTLHours != 12 || zero.LoginMaxFailures != 5 || zero.LoginLockMinutes != 5 {
		t.Fatalf("expected operational defaults: %+v", zero)
	}
	// Explicit non-zero values must be preserved.
	custom := Config{MaskKeepPrefix: 1, MaskKeepSuffix: 2, MaxPageSize: 200}
	custom.ApplyDefaults()
	if custom.MaskKeepPrefix != 1 || custom.MaskKeepSuffix != 2 || custom.MaxPageSize != 200 {
		t.Fatalf("explicit values overwritten: %+v", custom)
	}
}

func TestLoadGenerateAndReload(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	cfg, created, err := Load(path, true)
	if err != nil {
		t.Fatalf("Load create: %v", err)
	}
	if !created {
		t.Fatal("expected created=true")
	}
	if len(cfg.SecretKey) != 64 {
		t.Fatalf("generated secret key invalid: %q", cfg.SecretKey)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("config perm = %o, want 600", info.Mode().Perm())
	}
	cfg2, created2, err := Load(path, true)
	if err != nil {
		t.Fatalf("Load existing: %v", err)
	}
	if created2 {
		t.Fatal("existing file should not be recreated")
	}
	if cfg2.SecretKey != cfg.SecretKey {
		t.Fatal("secret key changed on reload")
	}
}

func TestLoadMissingSecretDoesNotAutoGenerate(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	if err := os.WriteFile(path, []byte(`{"port":9200,"mask_keep_prefix":0,"mask_keep_suffix":0}`), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, created, err := Load(path, false)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if created {
		t.Fatal("created should be false")
	}
	if cfg.SecretKey != "" {
		t.Fatal("missing secret_key should stay empty (FR-INIT-06)")
	}
	if err := cfg.Validate(); err == nil {
		t.Fatal("Validate should reject empty secret_key")
	}
	if cfg.Port != 9200 {
		t.Fatalf("port = %d, want 9200", cfg.Port)
	}
	if cfg.MaskKeepPrefix != 3 || cfg.MaskKeepSuffix != 4 {
		t.Fatalf("mask defaults should apply: %d/%d", cfg.MaskKeepPrefix, cfg.MaskKeepSuffix)
	}
	if _, _, err := Load(filepath.Join(dir, "missing.json"), false); err == nil {
		t.Fatal("Load without create on missing file should fail")
	}
}

func TestValidateAndLocation(t *testing.T) {
	cfg, _ := Default()
	cfg.DisplayTimezone = "Asia/Shanghai"
	if err := cfg.Validate(); err != nil {
		t.Fatalf("valid config rejected: %v", err)
	}
	if cfg.Location().String() != "Asia/Shanghai" {
		t.Fatalf("location = %s", cfg.Location())
	}
	cfg.DisplayTimezone = "Invalid/Zone"
	if err := cfg.Validate(); err == nil || !strings.Contains(err.Error(), "display_timezone") {
		t.Fatalf("expected timezone error, got %v", err)
	}
	if cfg.Location() != nil && cfg.Location().String() != "UTC" {
		t.Fatalf("fallback location = %s, want UTC", cfg.Location())
	}
	cfg.SecretKey = "  "
	if err := cfg.Validate(); err == nil {
		t.Fatal("blank secret key should be rejected")
	}
}
