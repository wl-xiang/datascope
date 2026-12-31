package server

import (
	"bytes"
	"database/sql"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"unicode/utf8"

	"datascope/internal/cryptox"
	"datascope/internal/store"
)

const (
	maxUserImportRows  = 200
	maxUserImportBytes = 2 << 20 // 2 MB CSV 文本上限
)

var errImportUsernameConflict = errors.New("import username conflict")

type userImportRowResult struct {
	RowNumber   int      `json:"row_number"`
	Username    string   `json:"username"`
	DisplayName string   `json:"display_name"`
	Role        string   `json:"role"`
	OK          bool     `json:"ok"`
	Errors      []string `json:"errors"`
}

type userImportReport struct {
	Total      int                   `json:"total"`
	ValidCount int                   `json:"valid_count"`
	ErrorCount int                   `json:"error_count"`
	Rows       []userImportRowResult `json:"rows"`
}

type validatedImportUser struct {
	RowNumber   int
	Username    string
	DisplayName string
	Password    string
	Role        string
}

// handleUserImportTemplate downloads a UTF-8 BOM CSV template with # comment lines.
func (s *Server) handleUserImportTemplate(w http.ResponseWriter, r *http.Request) {
	var buf bytes.Buffer
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	comments := []string{
		"# DataScope 用户批量导入模板（以 # 开头的行为注释，导入时自动忽略）",
		"# 1. 用户名：必填，3-32 位字母、数字或下划线；不能与系统现有用户重复，也不能在本文件中重复",
		"# 2. 显示名：选填，最多 64 个字符；留空时自动使用用户名",
		"# 3. 初始密码：必填，至少 8 位且同时包含字母和数字",
		"# 4. 角色：选填，可填“普通用户”或“管理员”（也支持 user / admin），留空默认为普通用户",
		"# 注意：请删除下方示例行后填入真实用户；单次最多导入 200 个用户；任一行校验失败则整批不导入",
	}
	for _, c := range comments {
		buf.WriteString(c)
		buf.WriteString("\r\n")
	}
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"用户名", "显示名", "初始密码", "角色"})
	_ = cw.Write([]string{"zhangsan", "张三", "Init1234", "普通用户"})
	_ = cw.Write([]string{"lisi", "李四", "Init1234", "user"})
	cw.Flush()

	filename := "datascope_user_template.csv"
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, filename, url.PathEscape("DataScope用户导入模板.csv")))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func canonicalImportHeader(s string) string {
	return strings.ToLower(strings.TrimSpace(strings.TrimPrefix(s, "\uFEFF")))
}

func importColumnKind(h string) string {
	switch canonicalImportHeader(h) {
	case "用户名", "username", "login_name", "user_name":
		return "username"
	case "显示名", "display_name", "displayname", "姓名":
		return "display_name"
	case "初始密码", "密码", "password":
		return "password"
	case "角色", "role":
		return "role"
	}
	return ""
}

func normalizeImportRole(raw string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "user", "普通用户", "普通":
		return "user", true
	case "admin", "管理员":
		return "admin", true
	}
	return "", false
}

func readImportCSVInput(r *http.Request) (string, error) {
	var req struct {
		CSV string `json:"csv"`
	}
	if err := decodeJSON(r, &req); err != nil {
		return "", errors.New("请求格式无效")
	}
	if len(req.CSV) > maxUserImportBytes {
		return "", fmt.Errorf("文件内容过大（最多 %d MB），请分批上传", maxUserImportBytes>>20)
	}
	return req.CSV, nil
}

// parseAndValidateUsersCSV parses CSV text and validates every row against rules
// and existing usernames. Structural problems (bad encoding/header/size) return error;
// row-level problems are collected in report.Rows.
func parseAndValidateUsersCSV(raw string, existing map[string]bool) (*userImportReport, []*validatedImportUser, error) {
	trimmed := strings.TrimPrefix(raw, "\uFEFF")
	if strings.HasPrefix(trimmed, "PK\x03\x04") {
		return nil, nil, errors.New("不支持直接上传 Excel（.xlsx）文件，请在 Excel 中“另存为 CSV UTF-8”后上传")
	}
	if strings.HasPrefix(trimmed, "\xFF\xFE") || strings.HasPrefix(trimmed, "\xFE\xFF") || strings.ContainsRune(trimmed, 0) {
		return nil, nil, errors.New("文件编码不是有效的 UTF-8（可能保存为了 ANSI/UTF-16 或是 Excel 二进制文件），请另存为“CSV UTF-8（逗号分隔）”后重试")
	}
	if !utf8.ValidString(trimmed) {
		return nil, nil, errors.New("CSV 文件包含非 UTF-8 字符，请使用 UTF-8 编码保存后重试")
	}

	reader := csv.NewReader(strings.NewReader(trimmed))
	reader.Comment = '#'
	reader.FieldsPerRecord = -1
	reader.TrimLeadingSpace = true
	reader.LazyQuotes = true

	var header []string
	colIdx := map[string]int{"username": -1, "display_name": -1, "password": -1, "role": -1}
	report := &userImportReport{Rows: []userImportRowResult{}}
	valid := make([]*validatedImportUser, 0)
	seenInFile := map[string]int{}

	for {
		rec, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, nil, errors.New("CSV 解析失败，请检查文件是否包含未闭合的引号或格式错误后重试")
		}
		lineNo := 1
		if len(rec) > 0 {
			lineNo, _ = reader.FieldPos(0)
		}
		// 跳过整行为空的记录
		allEmpty := true
		for _, cell := range rec {
			if strings.TrimSpace(cell) != "" {
				allEmpty = false
				break
			}
		}
		if allEmpty {
			continue
		}

		if header == nil {
			for i, h := range rec {
				if k := importColumnKind(h); k != "" && colIdx[k] == -1 {
					colIdx[k] = i
				}
			}
			if colIdx["username"] == -1 || colIdx["password"] == -1 {
				return nil, nil, errors.New("未识别到模板表头：首行（非 # 注释行）需包含「用户名」和「初始密码」列，请下载最新模板填写")
			}
			header = rec
			continue
		}

		if report.Total >= maxUserImportRows {
			return nil, nil, fmt.Errorf("单次最多导入 %d 个用户，当前文件数据行超过上限，请分批上传", maxUserImportRows)
		}

		cell := func(idx int) string {
			if idx < 0 || idx >= len(rec) {
				return ""
			}
			return rec[idx]
		}
		username := strings.TrimSpace(cell(colIdx["username"]))
		displayName := strings.TrimSpace(cell(colIdx["display_name"]))
		password := cell(colIdx["password"])
		rawRole := cell(colIdx["role"])

		rowErrs := make([]string, 0)
		if username == "" {
			rowErrs = append(rowErrs, "用户名不能为空")
		} else if !usernameRe.MatchString(username) {
			rowErrs = append(rowErrs, "用户名需为 3–32 位字母、数字或下划线")
		} else {
			if firstLine, dup := seenInFile[username]; dup {
				rowErrs = append(rowErrs, fmt.Sprintf("用户名在本文件中重复（首次出现在第 %d 行）", firstLine))
			} else {
				seenInFile[username] = lineNo
			}
			if existing[username] {
				rowErrs = append(rowErrs, "用户名已存在（系统中已有同名用户）")
			}
		}

		if displayName == "" {
			displayName = username
		}
		if len([]rune(displayName)) > 64 {
			rowErrs = append(rowErrs, "显示名最多 64 个字符")
		}

		if password == "" {
			rowErrs = append(rowErrs, "初始密码不能为空")
		} else if err := cryptox.ValidatePassword(password); err != nil {
			rowErrs = append(rowErrs, err.Error())
		}

		role, roleOK := normalizeImportRole(rawRole)
		if !roleOK {
			rowErrs = append(rowErrs, "角色无效，请填写“普通用户”或“管理员”（或 user / admin）")
		}

		rowResult := userImportRowResult{
			RowNumber:   lineNo,
			Username:    username,
			DisplayName: displayName,
			Role:        role,
			OK:          len(rowErrs) == 0,
			Errors:      rowErrs,
		}
		report.Total++
		report.Rows = append(report.Rows, rowResult)
		if rowResult.OK {
			report.ValidCount++
			valid = append(valid, &validatedImportUser{
				RowNumber: lineNo, Username: username, DisplayName: displayName, Password: password, Role: role,
			})
		} else {
			report.ErrorCount++
		}
	}

	if header == nil {
		return nil, nil, errors.New("CSV 内容为空或只有注释行，请填写用户数据后再上传")
	}
	return report, valid, nil
}

func (s *Server) existingUsernameSet(r *http.Request) (map[string]bool, error) {
	users, err := s.store.ListUsers(r.Context(), "")
	if err != nil {
		return nil, err
	}
	set := make(map[string]bool, len(users))
	for _, u := range users {
		set[u.Username] = true
	}
	return set, nil
}

// handleUserImportPreview validates uploaded CSV and returns per-row results (HTTP 200).
func (s *Server) handleUserImportPreview(w http.ResponseWriter, r *http.Request) {
	csvText, err := readImportCSVInput(r)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
		return
	}
	existing, err := s.existingUsernameSet(r)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询现有用户失败")
		return
	}
	report, _, err := parseAndValidateUsersCSV(csvText, existing)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
		return
	}
	writeData(w, report)
}

// hashPasswordsConcurrent hashes plaintext passwords outside any DB transaction.
func hashPasswordsConcurrent(passwords []string) ([]string, error) {
	out := make([]string, len(passwords))
	errs := make([]error, len(passwords))
	workers := 4
	if len(passwords) < workers {
		workers = len(passwords)
	}
	jobs := make(chan int)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				h, err := cryptox.HashPassword(passwords[idx])
				out[idx] = h
				errs[idx] = err
			}
		}()
	}
	for i := range passwords {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	for _, e := range errs {
		if e != nil {
			return nil, e
		}
	}
	return out, nil
}

// handleUserImport validates again and inserts all users atomically in one transaction.
func (s *Server) handleUserImport(w http.ResponseWriter, r *http.Request) {
	csvText, err := readImportCSVInput(r)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
		return
	}
	ctx := r.Context()
	existing, err := s.existingUsernameSet(r)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询现有用户失败")
		return
	}
	report, validUsers, err := parseAndValidateUsersCSV(csvText, existing)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
		return
	}
	if report.Total == 0 {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "CSV 中没有可导入的用户数据行（请填写数据行，不要只保留表头或注释）")
		return
	}
	if report.ErrorCount > 0 {
		writeErrDetails(w, r, http.StatusBadRequest, "validation_failed",
			fmt.Sprintf("参数校验未通过：共 %d 行数据，其中 %d 行存在错误，未导入任何用户。请修正后重新上传", report.Total, report.ErrorCount),
			report)
		return
	}

	pws := make([]string, len(validUsers))
	for i, u := range validUsers {
		pws[i] = u.Password
	}
	hashes, err := hashPasswordsConcurrent(pws)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "密码加密失败")
		return
	}

	now := store.Now()
	createdUsers := make([]store.User, len(validUsers))
	for i, u := range validUsers {
		createdUsers[i] = store.User{
			ID: store.NewID(), Username: u.Username, PasswordHash: hashes[i],
			DisplayName: u.DisplayName, Role: u.Role, Enabled: true, CreatedAt: now, UpdatedAt: now,
		}
	}

	// 注意：事务内只使用 tx 执行 SQL，不调用会另开连接的 s.store 查询方法，避免 SQLite 单连接死锁。
	err = s.store.WithTx(ctx, func(tx *sql.Tx) error {
		for i := range createdUsers {
			u := &createdUsers[i]
			enabled := 0
			if u.Enabled {
				enabled = 1
			}
			_, execErr := tx.ExecContext(ctx,
				`INSERT INTO users(id,username,password_hash,display_name,role,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
				u.ID, u.Username, u.PasswordHash, u.DisplayName, u.Role, enabled, u.CreatedAt, u.UpdatedAt)
			if execErr != nil {
				if strings.Contains(strings.ToLower(execErr.Error()), "unique") {
					return errImportUsernameConflict
				}
				return execErr
			}
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, errImportUsernameConflict) {
			writeErr(w, r, http.StatusConflict, "username_exists", "部分用户名在导入过程中已被创建，整批已回滚未导入任何用户，请重新校验后再试")
			return
		}
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "批量导入用户失败，已回滚全部数据")
		return
	}

	names := make([]string, len(createdUsers))
	out := make([]map[string]any, 0, len(createdUsers))
	for i, u := range createdUsers {
		names[i] = u.Username
		out = append(out, map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName, "role": u.Role, "enabled": true})
	}
	s.audit(r, store.AuditLog{
		Action:  "user.batch_import",
		Status:  "ok",
		Message: fmt.Sprintf("批量导入用户成功，共 %d 个", len(createdUsers)),
		NewValue: strings.Join(names, ","),
	})
	writeData(w, map[string]any{"count": len(createdUsers), "items": out})
}
