package server

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"datascope/internal/store"
)

func (s *Server) handleGetPerms(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	users, err := s.store.ListUsers(ctx, "")
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询用户失败")
		return
	}
	dsList, err := s.store.ListDatasources(ctx)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询数据源失败")
		return
	}
	perms, err := s.store.ListPermScopes(ctx)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询权限失败")
		return
	}
	uOut := make([]map[string]any, 0)
	userSet := map[string]bool{}
	for _, u := range users {
		if u.Role == "admin" {
			continue
		}
		userSet[u.ID] = true
		uOut = append(uOut, map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName, "enabled": u.Enabled})
	}
	dOut := make([]map[string]any, 0, len(dsList))
	dsSet := map[string]bool{}
	for _, d := range dsList {
		dsSet[d.ID] = true
		dOut = append(dOut, map[string]any{"id": d.ID, "name": d.Name, "driver": d.Driver, "enabled": d.Enabled, "read_only": d.ReadOnly})
	}
	scopesOut := make([]*store.PermScope, 0)
	entries := make([]permEntry, 0)
	for _, p := range perms {
		if !userSet[p.UserID] || !dsSet[p.DatasourceID] {
			continue
		}
		scopesOut = append(scopesOut, p)
		if p.ScopeType == ScopeConnection {
			entries = append(entries, permEntry{UserID: p.UserID, DatasourceID: p.DatasourceID, Permission: p.Permission, CanExport: p.CanExport})
		}
	}
	writeData(w, map[string]any{"users": uOut, "datasources": dOut, "entries": entries, "scopes": scopesOut})
}

type permEntry struct {
	UserID       string `json:"user_id"`
	DatasourceID string `json:"datasource_id"`
	Permission   string `json:"permission"`
	CanExport    bool   `json:"can_export"`
}

type permGrantGroup struct {
	UserID       string            `json:"user_id"`
	DatasourceID string            `json:"datasource_id"`
	Scopes       []store.PermScope `json:"scopes"`
}

func permZh(p string, canExport bool) string {
	var base string
	switch p {
	case "read":
		base = "只读"
	case "write":
		base = "读写"
	default:
		return "无权限"
	}
	if canExport {
		base += "（可导出）"
	}
	return base
}

func validScopeTargetName(v string) bool {
	if v == "" || len(v) > 128 {
		return false
	}
	for _, r := range v {
		if r < 32 || r == 127 {
			return false
		}
	}
	return true
}

// mergeColumnScopes 合并指向同一张表的多个字段级规则，字段取并集、权限取更高。
func mergeColumnScopes(scopes []store.PermScope) []store.PermScope {
	out := make([]store.PermScope, 0, len(scopes))
	idx := map[string]int{}
	for _, sp := range scopes {
		if sp.ScopeType != ScopeColumns {
			out = append(out, sp)
			continue
		}
		key := sp.ScopeType + "|" + sp.SchemaName + "|" + sp.TableName
		if i, ok := idx[key]; ok {
			out[i].Columns = store.NormalizeColumnList(append(out[i].Columns, sp.Columns...))
			if sp.Permission == "write" {
				out[i].Permission = "write"
			}
			if sp.CanExport {
				out[i].CanExport = true
			}
			continue
		}
		idx[key] = len(out)
		out = append(out, sp)
	}
	return out
}

func (s *Server) handlePutPerms(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Grants  []permGrantGroup `json:"grants"`
		Entries []permEntry      `json:"entries"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	ctx := r.Context()
	users, err := s.store.ListUsers(ctx, "")
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	userMap := map[string]*store.User{}
	for _, u := range users {
		userMap[u.ID] = u
	}
	dsList, err := s.store.ListDatasources(ctx)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	dsMap := map[string]*store.Datasource{}
	for _, d := range dsList {
		dsMap[d.ID] = d
	}

	// Merge grants + legacy entries into per-(user, ds) groups (last occurrence wins).
	groupIdx := map[string]int{}
	groups := make([]permGrantGroup, 0)
	appendGroup := func(g permGrantGroup) {
		key := g.UserID + "|" + g.DatasourceID
		if idx, ok := groupIdx[key]; ok {
			groups[idx] = g
			return
		}
		groupIdx[key] = len(groups)
		groups = append(groups, g)
	}
	for _, g := range req.Grants {
		appendGroup(g)
	}
	// Legacy entries: group all entries per (user, ds) so connection-level replacements remain atomic per group.
	legacyGroups := map[string]permGrantGroup{}
	legacyOrder := make([]string, 0)
	for _, e := range req.Entries {
		key := e.UserID + "|" + e.DatasourceID
		if _, ok := legacyGroups[key]; !ok {
			legacyGroups[key] = permGrantGroup{UserID: e.UserID, DatasourceID: e.DatasourceID}
			legacyOrder = append(legacyOrder, key)
		}
		lg := legacyGroups[key]
		if e.Permission != "" {
			lg.Scopes = append(lg.Scopes, store.PermScope{
				UserID: e.UserID, DatasourceID: e.DatasourceID, ScopeType: ScopeConnection,
				Permission: e.Permission, CanExport: e.CanExport,
			})
		}
		legacyGroups[key] = lg
	}
	for _, k := range legacyOrder {
		lg := legacyGroups[k]
		appendGroup(lg)
	}

	// Validate all groups before touching DB.
	normGroups := make([]permGrantGroup, 0, len(groups))
	for _, g := range groups {
		u := userMap[g.UserID]
		if u == nil || u.Role == "admin" {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "权限只能分配给普通用户（管理员隐含拥有全部权限）")
			return
		}
		d := dsMap[g.DatasourceID]
		if d == nil {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "数据源不存在")
			return
		}
		ng := permGrantGroup{UserID: g.UserID, DatasourceID: g.DatasourceID}
		for _, sp := range g.Scopes {
			p := strings.TrimSpace(sp.Permission)
			if p == "" {
				continue
			}
			if p != "read" && p != "write" {
				writeErr(w, r, http.StatusBadRequest, "validation_failed", "权限值只能是 无 / 只读 / 读写")
				return
			}
			st := strings.TrimSpace(sp.ScopeType)
			if st == "" {
				st = ScopeConnection
			}
			if st != ScopeConnection && st != ScopeSchema && st != ScopeTable && st != ScopeColumns {
				writeErr(w, r, http.StatusBadRequest, "validation_failed", "授权范围粒度只能是 整个连接 / 指定模式 / 指定表 / 指定表+指定字段")
				return
			}
			ns := store.PermScope{
				UserID: g.UserID, DatasourceID: g.DatasourceID, ScopeType: st,
				SchemaName: strings.TrimSpace(sp.SchemaName), TableName: strings.TrimSpace(sp.TableName),
				Columns:    sp.Columns,
				Permission: p, CanExport: sp.CanExport,
			}
			switch st {
			case ScopeSchema:
				if !validScopeTargetName(ns.SchemaName) {
					writeErr(w, r, http.StatusBadRequest, "validation_failed", "按模式授权时模式名称不能为空且不超过 128 字符")
					return
				}
				ns.TableName = ""
				ns.Columns = nil
			case ScopeTable:
				if !validScopeTargetName(ns.SchemaName) || !validScopeTargetName(ns.TableName) {
					writeErr(w, r, http.StatusBadRequest, "validation_failed", "按表授权时模式名和表名不能为空且不超过 128 字符")
					return
				}
				ns.Columns = nil
			case ScopeColumns:
				if !validScopeTargetName(ns.SchemaName) || !validScopeTargetName(ns.TableName) {
					writeErr(w, r, http.StatusBadRequest, "validation_failed", "按字段授权时模式名和表名不能为空且不超过 128 字符")
					return
				}
				ns.Columns = store.NormalizeColumnList(ns.Columns)
				if len(ns.Columns) == 0 {
					writeErr(w, r, http.StatusBadRequest, "validation_failed", "按字段授权时至少需要勾选一个字段")
					return
				}
				for _, c := range ns.Columns {
					if !validScopeTargetName(c) {
						writeErr(w, r, http.StatusBadRequest, "validation_failed", "字段名称不能为空且不超过 128 字符")
						return
					}
				}
			default:
				ns.SchemaName = ""
				ns.TableName = ""
				ns.Columns = nil
			}
			ng.Scopes = append(ng.Scopes, ns)
		}
		// 同一张表的多个「指定字段」规则合并为一条，字段取并集（与权限并集语义一致）
		ng.Scopes = mergeColumnScopes(ng.Scopes)
		normGroups = append(normGroups, ng)
	}

	existing, err := s.store.ListPermScopes(ctx)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	oldByGroup := map[string][]*store.PermScope{}
	for _, p := range existing {
		oldByGroup[p.UserID+"|"+p.DatasourceID] = append(oldByGroup[p.UserID+"|"+p.DatasourceID], p)
	}

	err = s.store.WithTx(ctx, func(tx *sql.Tx) error {
		for _, g := range normGroups {
			ptrs := make([]*store.PermScope, 0, len(g.Scopes))
			for i := range g.Scopes {
				cp := g.Scopes[i]
				ptrs = append(ptrs, &cp)
			}
			if err := store.ReplaceUserDatasourceScopesTx(ctx, tx, g.UserID, g.DatasourceID, ptrs); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "保存权限失败")
		return
	}
	s.tableCnt.clear()

	for _, g := range normGroups {
		d := dsMap[g.DatasourceID]
		u := userMap[g.UserID]
		oldSum := permGroupSummary(oldByGroup[g.UserID+"|"+g.DatasourceID])
		newPtrs := make([]*store.PermScope, 0, len(g.Scopes))
		for i := range g.Scopes {
			cp := g.Scopes[i]
			newPtrs = append(newPtrs, &cp)
		}
		newSum := permGroupSummary(newPtrs)
		if oldSum == newSum {
			continue
		}
		s.audit(r, store.AuditLog{
			Action: "perm.update", DatasourceID: d.ID, Datasource: d.Name, Status: "ok",
			Message:  fmt.Sprintf("用户 %s 对数据源「%s」授权变更：%s → %s", u.Username, d.Name, oldSum, newSum),
			OldValue: oldSum, NewValue: newSum,
			ColumnName: u.Username,
		})
	}
	writeData(w, map[string]any{"ok": true, "updated": len(normGroups)})
}

func (s *Server) handleAuditLogs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.Atoi(q.Get("page_size"))
	if pageSize < 1 {
		pageSize = 50
	}
	convertTime := func(v string, endOfDay bool) string {
		v = strings.TrimSpace(v)
		if v == "" {
			return ""
		}
		if len(v) == 10 {
			if endOfDay {
				return v + "T23:59:59Z"
			}
			return v + "T00:00:00Z"
		}
		return v
	}
	f := store.AuditFilter{
		UserID:       q.Get("user_id"),
		DatasourceID: q.Get("datasource_id"),
		Action:       q.Get("action"),
		From:         convertTime(q.Get("from"), false),
		To:           convertTime(q.Get("to"), true),
		Page:         page,
		PageSize:     pageSize,
	}
	items, total, err := s.store.QueryAudit(r.Context(), f)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询审计日志失败")
		return
	}
	writeData(w, map[string]any{"items": items, "total": total, "page": page, "page_size": f.PageSize})
}

var _ = context.Background
