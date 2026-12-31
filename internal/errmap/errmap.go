// Package errmap maps raw database driver errors to friendly Chinese messages.
// Original errors are logged server side for troubleshooting and never sent to
// non-admin clients (FR-BROWSE / 4.6.2 / NFR-SEC-03).
package errmap

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// Result is a mapped error description.
type Result struct {
	Code    string
	Message string
}

var passwordLike = regexp.MustCompile(`(?i)(password|passwd|pwd|secret)\s*[=:]\s*\S+`)
var dsnLike = regexp.MustCompile(`(?i)(://[^:\s/]+):([^@\s]+)@`)

// Sanitize removes credentials and connection details from a raw error string.
func Sanitize(msg string) string {
	msg = dsnLike.ReplaceAllString(msg, "$1:***@")
	msg = passwordLike.ReplaceAllString(msg, "$1=***")
	msg = strings.ReplaceAll(msg, "\r", " ")
	msg = strings.ReplaceAll(msg, "\n", " ")
	if len(msg) > 400 {
		msg = msg[:400] + "…"
	}
	return strings.TrimSpace(msg)
}

// IsTimeout reports whether err is a deadline exceeded error.
func IsTimeout(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "context deadline exceeded") || strings.Contains(s, "timeout") || strings.Contains(s, "timed out")
}

// Map returns a Chinese description for a query/connection error.
func Map(err error, timeoutSeconds int) Result {
	if err == nil {
		return Result{Code: "unknown", Message: "查询失败，请稍后重试或联系管理员"}
	}
	if IsTimeout(err) {
		return Result{Code: "query_timeout", Message: fmt.Sprintf("查询超时（%d 秒），请缩小数据范围或联系管理员调整超时时间", timeoutSeconds)}
	}
	if errors.Is(err, context.Canceled) {
		return Result{Code: "query_canceled", Message: "查询已取消"}
	}
	s := strings.ToLower(err.Error())
	switch {
	case containsAny(s, "connection refused", "no such host", "dial tcp", "connection reset", "broken pipe", "bad connection", "network is unreachable", "i/o timeout", "connect: "):
		return Result{Code: "datasource_unreachable", Message: "无法连接数据库，请联系管理员检查数据源配置"}
	case containsAny(s, "permission denied", "access denied", "not authorized", "insufficient privilege", "ora-01031", "ora-00942"):
		return Result{Code: "db_permission", Message: "数据库账号没有访问该表或字段的权限，请联系管理员"}
	case containsAny(s, "doesn't exist", "does not exist", "no such table", "no such column", "unknown column", "invalid object name", "ora-00904", "ora-01418", "unknown identifier", "missing columns"):
		return Result{Code: "object_missing", Message: "表或字段不存在，可能已被删除，请刷新后重试"}
	case containsAny(s, "syntax error", "sql syntax", "ora-00933", "ora-00936", "invalid input syntax", "conversion failed", "cannot convert", "ora-01722", "data type mismatch", "invalid digit"):
		return Result{Code: "syntax_error", Message: "查询条件格式有误或与数据库版本不兼容（如 Oracle 11g 请使用默认 ROWNUM 分页），请检查筛选条件或联系管理员"}
	case containsAny(s, "ora-01861", "ora-01843", "ora-01830", "ora-01858"):
		return Result{Code: "date_format_error", Message: "日期时间格式不正确，请按 YYYY-MM-DD HH:mm:ss 格式填写"}
	case containsAny(s, "duplicate entry", "unique constraint", "unique violation", "ora-00001", "duplicate key"):
		return Result{Code: "unique_violation", Message: "数据违反唯一性约束，请检查修改内容"}
	case containsAny(s, "cannot be null", "not-null constraint", "not null violation", "column cannot be null", "ora-01400", "ora-01407"):
		return Result{Code: "not_null_violation", Message: "字段不能为空，请填写后再提交"}
	case containsAny(s, "too long", "data too long", "value too long", "ora-12899", "string or binary data would be truncated", "out of range", "ora-01438", "value larger than specified precision"):
		return Result{Code: "value_too_long", Message: "字段内容超出长度或精度限制"}
	case containsAny(s, "deadlock", "lock wait timeout", "database is locked", "ora-00060"):
		return Result{Code: "lock_conflict", Message: "数据正被其他操作占用，请稍后重试"}
	case containsAny(s, "foreign key", "ora-02292", "ora-02291"):
		return Result{Code: "fk_violation", Message: "操作违反了外键约束，无法完成"}
	case containsAny(s, "login failed", "authentication", "ora-01017", "password authentication failed", "invalid username/password"):
		return Result{Code: "auth_failed", Message: "数据库认证失败，请联系管理员检查数据源账号或密码"}
	}
	return Result{Code: "query_failed", Message: "查询失败，请稍后重试或联系管理员"}
}

func containsAny(s string, subs ...string) bool {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return true
		}
	}
	return false
}
