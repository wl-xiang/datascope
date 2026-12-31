package server

import (
	"fmt"
	"net/http"
	"strings"

	"datascope/internal/store"
)

const (
	ScopeConnection = "connection"
	ScopeSchema     = "schema"
	ScopeTable      = "table"
)

// permScopeSet holds the effective authorization scope rules of one user on one datasource.
type permScopeSet struct {
	admin  bool
	scopes []*store.PermScope
}

func newPermScopeSet(admin bool, scopes []*store.PermScope) *permScopeSet {
	s := &permScopeSet{admin: admin}
	if admin {
		return s
	}
	for _, sp := range scopes {
		if sp == nil {
			continue
		}
		cp := *sp
		cp.NormalizeScope()
		if cp.Permission != "read" && cp.Permission != "write" {
			continue
		}
		if cp.ScopeType == ScopeSchema && cp.SchemaName == "" {
			continue
		}
		if cp.ScopeType == ScopeTable && (cp.SchemaName == "" || cp.TableName == "") {
			continue
		}
		if cp.ScopeType != ScopeConnection && cp.ScopeType != ScopeSchema && cp.ScopeType != ScopeTable {
			continue
		}
		s.scopes = append(s.scopes, &cp)
	}
	return s
}

func (s *permScopeSet) HasAny() bool {
	return s != nil && (s.admin || len(s.scopes) > 0)
}

// CanAccessSchema reports whether any rule covers schema (including partially via single tables).
func (s *permScopeSet) CanAccessSchema(schema string) bool {
	if s == nil {
		return false
	}
	if s.admin {
		return true
	}
	for _, sp := range s.scopes {
		switch sp.ScopeType {
		case ScopeConnection:
			return true
		case ScopeSchema, ScopeTable:
			if sp.SchemaName == schema {
				return true
			}
		}
	}
	return false
}

// IsFullSchema reports whether the whole schema (all its tables) is granted.
func (s *permScopeSet) IsFullSchema(schema string) bool {
	if s == nil {
		return false
	}
	if s.admin {
		return true
	}
	for _, sp := range s.scopes {
		if sp.ScopeType == ScopeConnection || (sp.ScopeType == ScopeSchema && sp.SchemaName == schema) {
			return true
		}
	}
	return false
}

// TablePermission computes effective permission on a specific table by unioning all matching rules.
func (s *permScopeSet) TablePermission(schema, table string) (perm string, canExport bool, ok bool) {
	if s == nil {
		return "", false, false
	}
	if s.admin {
		return "write", true, true
	}
	for _, sp := range s.scopes {
		match := false
		switch sp.ScopeType {
		case ScopeConnection:
			match = true
		case ScopeSchema:
			match = sp.SchemaName == schema
		case ScopeTable:
			match = sp.SchemaName == schema && sp.TableName == table
		}
		if !match {
			continue
		}
		ok = true
		if sp.Permission == "write" {
			perm = "write"
		}
		if sp.CanExport {
			canExport = true
		}
	}
	if !ok {
		return "", false, false
	}
	if perm == "" {
		perm = "read"
	}
	return perm, canExport, true
}

func (s *permScopeSet) MaxPermission() string {
	if s == nil {
		return ""
	}
	if s.admin {
		return "write"
	}
	for _, sp := range s.scopes {
		if sp.Permission == "write" {
			return "write"
		}
	}
	return "read"
}

func (s *permScopeSet) AnyExport() bool {
	if s == nil {
		return false
	}
	if s.admin {
		return true
	}
	for _, sp := range s.scopes {
		if sp.CanExport {
			return true
		}
	}
	return false
}

func (s *permScopeSet) HasConnectionScope() bool {
	if s == nil {
		return false
	}
	if s.admin {
		return true
	}
	for _, sp := range s.scopes {
		if sp.ScopeType == ScopeConnection {
			return true
		}
	}
	return false
}

func (s *permScopeSet) fingerprint() string {
	if s == nil {
		return ""
	}
	var b strings.Builder
	for _, sp := range s.scopes {
		fmt.Fprintf(&b, "%s:%s:%s:%s:%t;", sp.ScopeType, sp.SchemaName, sp.TableName, sp.Permission, sp.CanExport)
	}
	return b.String()
}

// authorizeTableRule enforces scope-level table permission without touching remote metadata.
func (a *access) authorizeTableRule(schema, table string, needWrite, needExport bool) *apiErr {
	if a.isAdmin {
		a.perm = "write"
		a.canExport = true
	} else {
		if a.scopes == nil {
			return &apiErr{http.StatusNotFound, "datasource_not_found", "该连接不存在或无权访问", nil}
		}
		perm, canExport, ok := a.scopes.TablePermission(schema, table)
		if !ok {
			return &apiErr{http.StatusNotFound, "table_not_found", "表不存在或未开放访问，请刷新后重试", nil}
		}
		a.perm = perm
		a.canExport = canExport
	}
	if needWrite && a.perm != "write" {
		return &apiErr{http.StatusForbidden, "write_forbidden", "您没有该数据表的写权限", nil}
	}
	if needExport && !a.canExport {
		return &apiErr{http.StatusForbidden, "export_forbidden", "未授予导出权限", nil}
	}
	return nil
}

func scopeTargetLabel(scopeType, schema, table string) string {
	switch scopeType {
	case ScopeSchema:
		return fmt.Sprintf("模式 %s", schema)
	case ScopeTable:
		return fmt.Sprintf("表 %s.%s", schema, table)
	default:
		return "整个连接"
	}
}

func permGroupSummary(scopes []*store.PermScope) string {
	if len(scopes) == 0 {
		return "无权限"
	}
	parts := make([]string, 0, len(scopes))
	for _, sp := range scopes {
		cp := *sp
		cp.NormalizeScope()
		if cp.Permission == "" {
			continue
		}
		txt := permZh(cp.Permission, cp.CanExport)
		parts = append(parts, fmt.Sprintf("%s：%s", scopeTargetLabel(cp.ScopeType, cp.SchemaName, cp.TableName), txt))
	}
	if len(parts) == 0 {
		return "无权限"
	}
	return strings.Join(parts, "；")
}
