package server

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"datascope/internal/cryptox"
	"datascope/internal/store"
)

const sessionCookieName = "datascope_session"

// ---------- Login rate limiter (FR-AUTH-05) ----------

type loginLimiter struct {
	mu       sync.Mutex
	maxFails int
	lockFor  time.Duration
	m        map[string]*limitEntry
}

type limitEntry struct {
	fails       int
	lockedUntil time.Time
	last        time.Time
}

func newLoginLimiter(maxFails int, lockFor time.Duration) *loginLimiter {
	return &loginLimiter{maxFails: maxFails, lockFor: lockFor, m: map[string]*limitEntry{}}
}

func (l *loginLimiter) locked(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok := l.m[key]
	if !ok {
		return false, 0
	}
	if time.Now().Before(e.lockedUntil) {
		return true, time.Until(e.lockedUntil)
	}
	if !e.lockedUntil.IsZero() && time.Now().After(e.lockedUntil) {
		delete(l.m, key)
	}
	return false, 0
}

func (l *loginLimiter) fail(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	e, ok := l.m[key]
	if !ok {
		e = &limitEntry{}
		l.m[key] = e
	}
	e.fails++
	e.last = now
	if e.fails >= l.maxFails {
		e.lockedUntil = now.Add(l.lockFor)
		e.fails = 0
	}
	// Opportunistic cleanup of stale entries.
	if len(l.m) > 10000 {
		for k, v := range l.m {
			if now.Sub(v.last) > 30*time.Minute && now.After(v.lockedUntil) {
				delete(l.m, k)
			}
		}
	}
}

func (l *loginLimiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.m, key)
}

// ---------- Session middleware ----------

func (s *Server) withAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, sess, ok := s.authenticate(w, r)
		if !ok {
			return
		}
		ctx := context.WithValue(r.Context(), ctxUser, u)
		ctx = context.WithValue(ctx, ctxSession, sess)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) withAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.withAuth(func(w http.ResponseWriter, r *http.Request) {
		if u := userFrom(r); u == nil || u.Role != "admin" {
			writeErr(w, r, http.StatusForbidden, "admin_required", "需要管理员权限")
			return
		}
		next(w, r)
	})
}

func (s *Server) authenticate(w http.ResponseWriter, r *http.Request) (*store.User, *store.Session, bool) {
	ctx := r.Context()
	c, err := r.Cookie(sessionCookieName)
	if err != nil || c.Value == "" {
		writeErr(w, r, http.StatusUnauthorized, "unauthenticated", "登录已过期，请重新登录")
		return nil, nil, false
	}
	sess, err := s.store.GetSession(ctx, c.Value)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
		return nil, nil, false
	}
	if sess == nil {
		writeErr(w, r, http.StatusUnauthorized, "unauthenticated", "登录已过期，请重新登录")
		return nil, nil, false
	}
	exp, err := time.Parse(time.RFC3339, sess.ExpiresAt)
	if err != nil || time.Now().After(exp) {
		_ = s.store.DeleteSession(ctx, sess.ID)
		writeErr(w, r, http.StatusUnauthorized, "unauthenticated", "登录已过期，请重新登录")
		return nil, nil, false
	}
	u, err := s.store.GetUserByID(ctx, sess.UserID)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
		return nil, nil, false
	}
	if u == nil || !u.Enabled {
		_ = s.store.DeleteSession(ctx, sess.ID)
		writeErr(w, r, http.StatusUnauthorized, "unauthenticated", "登录已过期，请重新登录")
		return nil, nil, false
	}
	// Sliding expiry: renew at most once per minute.
	ttl := time.Duration(s.cfg.SessionTTLHours) * time.Hour
	if time.Until(exp) < ttl-time.Minute {
		newExp := time.Now().Add(ttl)
		_ = s.store.UpdateSessionExpiry(ctx, sess.ID, newExp)
		sess.ExpiresAt = store.FormatTime(newExp)
	}
	return u, sess, true
}

func (s *Server) setSessionCookie(w http.ResponseWriter, r *http.Request, value string, maxAge int) {
	secure := s.cfg.TLS || r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   secure,
	})
}

// ---------- Handlers ----------

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" || req.Password == "" {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请输入用户名和密码")
		return
	}
	ip := clientIP(r)
	key := ip + "|" + strings.ToLower(req.Username)
	if locked, remaining := s.limiter.locked(key); locked {
		mins := int(remaining.Minutes()) + 1
		writeErr(w, r, http.StatusTooManyRequests, "login_locked", "登录失败次数过多，请 "+itoa(mins)+" 分钟后再试")
		return
	}
	ctx := r.Context()
	u, err := s.store.GetUserByUsername(ctx, req.Username)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
		return
	}
	if u == nil {
		cryptox.DummyCheck(req.Password)
		s.limiter.fail(key)
		s.audit(r, store.AuditLog{Username: req.Username, Action: "login", Status: "fail", Message: "用户名或密码错误"})
		writeErr(w, r, http.StatusUnauthorized, "invalid_credentials", "用户名或密码错误")
		return
	}
	if !cryptox.CheckPassword(u.PasswordHash, req.Password) {
		s.limiter.fail(key)
		s.audit(r, store.AuditLog{UserID: u.ID, Username: u.Username, Action: "login", Status: "fail", Message: "用户名或密码错误"})
		writeErr(w, r, http.StatusUnauthorized, "invalid_credentials", "用户名或密码错误")
		return
	}
	if !u.Enabled {
		s.limiter.fail(key)
		s.audit(r, store.AuditLog{UserID: u.ID, Username: u.Username, Action: "login", Status: "fail", Message: "账号已禁用"})
		writeErr(w, r, http.StatusUnauthorized, "invalid_credentials", "用户名或密码错误")
		return
	}
	s.limiter.reset(key)
	token, err := cryptox.RandomToken(32)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
		return
	}
	ttl := time.Duration(s.cfg.SessionTTLHours) * time.Hour
	sess := &store.Session{
		ID:        token,
		UserID:    u.ID,
		CreatedAt: store.Now(),
		ExpiresAt: store.FormatTime(time.Now().Add(ttl)),
		IP:        ip,
		UserAgent: truncate(r.UserAgent(), 300),
	}
	if err := s.store.CreateSession(ctx, sess); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
		return
	}
	_ = s.store.TouchLastLogin(ctx, u.ID)
	s.setSessionCookie(w, r, token, int(ttl.Seconds()))
	s.audit(r, store.AuditLog{UserID: u.ID, Username: u.Username, Action: "login", Status: "ok"})
	writeData(w, s.meDTO(u))
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if sess := sessionFrom(r); sess != nil {
		_ = s.store.DeleteSession(r.Context(), sess.ID)
	}
	s.setSessionCookie(w, r, "", -1)
	writeData(w, map[string]any{"ok": true})
}

func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

type pwHintEntry struct {
	hash string
	hint bool
}

var pwHintCache sync.Map

func (s *Server) meDTO(u *store.User) map[string]any {
	hint := false
	if u.Role == "admin" {
		if v, ok := pwHintCache.Load(u.ID); ok {
			e := v.(pwHintEntry)
			if e.hash == u.PasswordHash {
				hint = e.hint
			}
		}
		if _, loaded := pwHintCache.Load(u.ID); !loaded || func() bool {
			e, _ := pwHintCache.Load(u.ID)
			return e.(pwHintEntry).hash != u.PasswordHash
		}() {
			hint = cryptox.CheckPassword(u.PasswordHash, "admin@1234")
			pwHintCache.Store(u.ID, pwHintEntry{hash: u.PasswordHash, hint: hint})
		}
	}
	return map[string]any{
		"id":            u.ID,
		"username":      u.Username,
		"display_name":  u.DisplayName,
		"role":          u.Role,
		"password_hint": hint,
	}
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	writeData(w, s.meDTO(userFrom(r)))
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		OldPassword string `json:"old_password"`
		NewPassword string `json:"new_password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	u := userFrom(r)
	if !cryptox.CheckPassword(u.PasswordHash, req.OldPassword) {
		writeErr(w, r, http.StatusBadRequest, "invalid_old_password", "原密码错误")
		return
	}
	if err := cryptox.ValidatePassword(req.NewPassword); err != nil {
		writeErr(w, r, http.StatusBadRequest, "weak_password", err.Error())
		return
	}
	hash, err := cryptox.HashPassword(req.NewPassword)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "密码处理失败，请稍后重试")
		return
	}
	ctx := r.Context()
	if err := s.store.UpdateUserPassword(ctx, u.ID, hash); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误，请稍后重试")
		return
	}
	keep := ""
	if sess := sessionFrom(r); sess != nil {
		keep = sess.ID
	}
	_ = s.store.DeleteOtherUserSessions(ctx, u.ID, keep)
	s.audit(r, store.AuditLog{Action: "user.change_password", Status: "ok"})
	slog.Info("password changed", "module", "auth", "user", u.Username)
	writeData(w, map[string]any{"ok": true})
}
