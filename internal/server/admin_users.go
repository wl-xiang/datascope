package server

import (
	"database/sql"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"datascope/internal/cryptox"
	"datascope/internal/store"
)

var usernameRe = regexp.MustCompile(`^[A-Za-z0-9_]{3,32}$`)

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.store.ListUsers(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询用户失败")
		return
	}
	out := make([]map[string]any, 0, len(users))
	for _, u := range users {
		out = append(out, map[string]any{
			"id": u.ID, "username": u.Username, "display_name": u.DisplayName, "role": u.Role,
			"enabled": u.Enabled, "created_at": u.CreatedAt, "last_login_at": u.LastLoginAt,
		})
	}
	writeData(w, map[string]any{"items": out})
}

func (s *Server) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Password    string `json:"password"`
		Role        string `json:"role"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	if !usernameRe.MatchString(req.Username) {
		writeErr(w, r, http.StatusBadRequest, "invalid_username", "用户名需为 3–32 位字母、数字或下划线")
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if len([]rune(req.DisplayName)) > 64 {
		writeErr(w, r, http.StatusBadRequest, "invalid_display_name", "显示名最多 64 个字符")
		return
	}
	if req.Role != "admin" && req.Role != "user" {
		writeErr(w, r, http.StatusBadRequest, "invalid_role", "角色无效")
		return
	}
	if err := cryptox.ValidatePassword(req.Password); err != nil {
		writeErr(w, r, http.StatusBadRequest, "weak_password", err.Error())
		return
	}
	ctx := r.Context()
	existing, err := s.store.GetUserByUsername(ctx, req.Username)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if existing != nil {
		writeErr(w, r, http.StatusConflict, "username_exists", "用户名已存在")
		return
	}
	hash, err := cryptox.HashPassword(req.Password)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "密码处理失败")
		return
	}
	u := &store.User{Username: req.Username, PasswordHash: hash, DisplayName: req.DisplayName, Role: req.Role, Enabled: true}
	if err := s.store.CreateUser(ctx, u); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeErr(w, r, http.StatusConflict, "username_exists", "用户名已存在")
			return
		}
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "创建用户失败")
		return
	}
	s.audit(r, store.AuditLog{Action: "user.create", Status: "ok", Message: "创建用户 " + u.Username + "（角色 " + u.Role + "）"})
	writeData(w, map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName, "role": u.Role, "enabled": true})
}

func (s *Server) handleUpdateUser(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ctx := r.Context()
	u, err := s.store.GetUserByID(ctx, id)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if u == nil {
		writeErr(w, r, http.StatusNotFound, "user_not_found", "用户不存在")
		return
	}
	var req struct {
		DisplayName *string `json:"display_name"`
		Role        *string `json:"role"`
		Enabled     *bool   `json:"enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	oldRole, oldEnabled, oldName := u.Role, u.Enabled, u.DisplayName
	if req.DisplayName != nil {
		name := strings.TrimSpace(*req.DisplayName)
		if name == "" || len([]rune(name)) > 64 {
			writeErr(w, r, http.StatusBadRequest, "invalid_display_name", "显示名不能为空且最多 64 个字符")
			return
		}
		u.DisplayName = name
	}
	if req.Role != nil {
		if *req.Role != "admin" && *req.Role != "user" {
			writeErr(w, r, http.StatusBadRequest, "invalid_role", "角色无效")
			return
		}
		u.Role = *req.Role
	}
	if req.Enabled != nil {
		u.Enabled = *req.Enabled
	}
	// Prevent disabling or demoting the last enabled admin (FR-USER-06).
	wasEnabledAdmin := oldRole == "admin" && oldEnabled
	stillEnabledAdmin := u.Role == "admin" && u.Enabled
	if wasEnabledAdmin && !stillEnabledAdmin {
		n, err := s.store.CountEnabledAdmins(ctx, u.ID)
		if err != nil {
			writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
		if n == 0 {
			writeErr(w, r, http.StatusBadRequest, "last_admin", "不能禁用或降级最后一个启用的管理员")
			return
		}
	}
	if !u.Enabled && oldEnabled {
		_ = s.store.DeleteUserSessions(ctx, u.ID)
	}
	if oldRole != u.Role && u.Enabled {
		// Role change invalidates sessions so permissions take effect immediately.
		_ = s.store.DeleteUserSessions(ctx, u.ID)
	}
	if err := s.store.UpdateUser(ctx, u); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "更新用户失败")
		return
	}
	s.audit(r, store.AuditLog{Action: "user.update", Status: "ok", Message: "更新用户 " + u.Username,
		OldValue: "显示名=" + oldName + "; 角色=" + oldRole + "; 启用=" + boolZh(oldEnabled),
		NewValue: "显示名=" + u.DisplayName + "; 角色=" + u.Role + "; 启用=" + boolZh(u.Enabled)})
	writeData(w, map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName, "role": u.Role, "enabled": u.Enabled})
}

func boolZh(b bool) string {
	if b {
		return "是"
	}
	return "否"
}

func (s *Server) handleResetPassword(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ctx := r.Context()
	u, err := s.store.GetUserByID(ctx, id)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if u == nil {
		writeErr(w, r, http.StatusNotFound, "user_not_found", "用户不存在")
		return
	}
	var req struct {
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	if err := cryptox.ValidatePassword(req.Password); err != nil {
		writeErr(w, r, http.StatusBadRequest, "weak_password", err.Error())
		return
	}
	hash, err := cryptox.HashPassword(req.Password)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "密码处理失败")
		return
	}
	if err := s.store.UpdateUserPassword(ctx, u.ID, hash); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeErr(w, r, http.StatusInternalServerError, "internal_error", "重置密码失败")
			return
		}
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "重置密码失败")
		return
	}
	_ = s.store.DeleteUserSessions(ctx, u.ID)
	s.audit(r, store.AuditLog{Action: "user.reset_password", Status: "ok", Message: "重置用户 " + u.Username + " 的密码"})
	writeData(w, map[string]any{"ok": true})
}
