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
	perms, err := s.store.ListPerms(ctx)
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
	eOut := make([]map[string]any, 0)
	for _, p := range perms {
		if !userSet[p.UserID] || !dsSet[p.DatasourceID] {
			continue
		}
		eOut = append(eOut, map[string]any{"user_id": p.UserID, "datasource_id": p.DatasourceID, "permission": p.Permission, "can_export": p.CanExport})
	}
	writeData(w, map[string]any{"users": uOut, "datasources": dOut, "entries": eOut})
}

type permEntry struct {
	UserID       string `json:"user_id"`
	DatasourceID string `json:"datasource_id"`
	Permission   string `json:"permission"`
	CanExport    bool   `json:"can_export"`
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

func (s *Server) handlePutPerms(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Entries []permEntry `json:"entries"`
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
	existing, err := s.store.ListPerms(ctx)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	oldMap := map[string]*store.Perm{}
	for _, p := range existing {
		oldMap[p.UserID+"|"+p.DatasourceID] = p
	}
	type change struct {
		entry permEntry
		user  *store.User
		ds    *store.Datasource
		oldP  string
		oldCE bool
	}
	var changes []change
	for _, e := range req.Entries {
		u := userMap[e.UserID]
		if u == nil || u.Role == "admin" {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "权限只能分配给普通用户（管理员隐含拥有全部权限）")
			return
		}
		d := dsMap[e.DatasourceID]
		if d == nil {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "数据源不存在")
			return
		}
		if e.Permission != "" && e.Permission != "read" && e.Permission != "write" {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "权限值只能是 无 / 只读 / 读写")
			return
		}
		if e.Permission == "" {
			e.CanExport = false
		}
		old := oldMap[e.UserID+"|"+e.DatasourceID]
		oldP, oldCE := "", false
		if old != nil {
			oldP, oldCE = old.Permission, old.CanExport
		}
		changes = append(changes, change{entry: e, user: u, ds: d, oldP: oldP, oldCE: oldCE})
	}
	err = s.store.WithTx(ctx, func(tx *sql.Tx) error {
		for _, c := range changes {
			if c.entry.Permission == "" {
				if err := store.DeletePerm(ctx, tx, c.entry.UserID, c.entry.DatasourceID); err != nil {
					return err
				}
			} else {
				if err := store.UpsertPerm(ctx, tx, &store.Perm{UserID: c.entry.UserID, DatasourceID: c.entry.DatasourceID, Permission: c.entry.Permission, CanExport: c.entry.CanExport}); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "保存权限失败")
		return
	}
	for _, c := range changes {
		if c.oldP == c.entry.Permission && c.oldCE == c.entry.CanExport {
			continue
		}
		s.audit(r, store.AuditLog{
			Action: "perm.update", DatasourceID: c.ds.ID, Datasource: c.ds.Name, Status: "ok",
			Message:   fmt.Sprintf("用户 %s 对数据源「%s」权限：%s → %s", c.user.Username, c.ds.Name, permZh(c.oldP, c.oldCE), permZh(c.entry.Permission, c.entry.CanExport)),
			OldValue:  permZh(c.oldP, c.oldCE), NewValue: permZh(c.entry.Permission, c.entry.CanExport),
			ColumnName: c.user.Username,
		})
	}
	writeData(w, map[string]any{"ok": true, "updated": len(changes)})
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
