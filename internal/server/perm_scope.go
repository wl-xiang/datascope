package server

import (
	"fmt"
	"net/http"
	"sort"
	"strings"

	"datascope/internal/store"
)

const (
	ScopeConnection = "connection"
	ScopeSchema     = "schema"
	ScopeTable      = "table"
	// ScopeColumns 限定某张表只开放指定字段（字段级授权）。
	ScopeColumns = "columns"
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
		if cp.ScopeType == ScopeColumns {
			// 字段级授权必须同时给出表与至少一个字段
			if cp.SchemaName == "" || cp.TableName == "" || len(cp.Columns) == 0 {
				continue
			}
		}
		if cp.ScopeType != ScopeConnection && cp.ScopeType != ScopeSchema && cp.ScopeType != ScopeTable && cp.ScopeType != ScopeColumns {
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
		case ScopeSchema, ScopeTable, ScopeColumns:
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
		case ScopeTable, ScopeColumns:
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

// VisibleColumns 返回字段级授权下某张表允许访问的字段集合。
// restricted=false 表示该表不受字段限制（整表可见）。
func (s *permScopeSet) VisibleColumns(schema, table string) (cols []string, restricted bool) {
	if s == nil || s.admin {
		return nil, false
	}
	set := map[string]bool{}
	for _, sp := range s.scopes {
		switch sp.ScopeType {
		case ScopeConnection:
			return nil, false
		case ScopeSchema:
			if sp.SchemaName == schema {
				return nil, false
			}
		case ScopeTable:
			if sp.SchemaName == schema && sp.TableName == table {
				return nil, false
			}
		case ScopeColumns:
			if sp.SchemaName != schema || sp.TableName != table {
				continue
			}
			restricted = true
			for _, c := range sp.Columns {
				set[c] = true
			}
		}
	}
	if !restricted {
		return nil, false
	}
	out := make([]string, 0, len(set))
	for c := range set {
		out = append(out, c)
	}
	sort.Strings(out)
	return out, true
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
		fmt.Fprintf(&b, "%s:%s:%s:%s:%t:%s;", sp.ScopeType, sp.SchemaName, sp.TableName, sp.Permission, sp.CanExport, strings.Join(sp.Columns, ","))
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

func scopeTargetLabel(sp *store.PermScope) string {
	switch sp.ScopeType {
	case ScopeSchema:
		return fmt.Sprintf("模式 %s", sp.SchemaName)
	case ScopeTable:
		return fmt.Sprintf("表 %s.%s", sp.SchemaName, sp.TableName)
	case ScopeColumns:
		cols := strings.Join(sp.Columns, "、")
		if len(cols) > 60 {
			cols = cols[:60] + "…"
		}
		return fmt.Sprintf("表 %s.%s（指定字段：%s）", sp.SchemaName, sp.TableName, cols)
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
		parts = append(parts, fmt.Sprintf("%s：%s", scopeTargetLabel(&cp), txt))
	}
	if len(parts) == 0 {
		return "无权限"
	}
	return strings.Join(parts, "；")
}
