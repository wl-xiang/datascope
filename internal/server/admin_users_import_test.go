package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"datascope/internal/config"
	"datascope/internal/cryptox"
	"datascope/internal/store"
)

func TestParseAndValidateUsersCSV(t *testing.T) {
	existing := map[string]bool{"admin": true, "taken": true}

	t.Run("模板下载内容可直接通过解析", func(t *testing.T) {
		// 与 handleUserImportTemplate 同步构造 CSV 主体（去除注释与表头后的两行数据）
		csvText := "\uFEFF# 注释行\r\n用户名,显示名,初始密码,角色\r\nzhangsan,张三,Init1234,普通用户\r\nlisi,李四,Init1234,user\r\n"
		report, valid, err := parseAndValidateUsersCSV(csvText, existing)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if report.Total != 2 || report.ValidCount != 2 || report.ErrorCount != 0 {
			t.Fatalf("unexpected report: %+v", report)
		}
		if valid[0].Role != "user" || valid[1].Username != "lisi" || valid[0].RowNumber != 3 {
			t.Fatalf("unexpected valid rows: %+v", valid)
		}
	})

	t.Run("支持英文表头、列乱序、省略可选列、带逗号引号与默认显示名", func(t *testing.T) {
		csvText := "password,username,role\r\nPass1234,alice_1,管理员\r\nPass1234,bob_2,\r\n"
		report, valid, err := parseAndValidateUsersCSV(csvText, existing)
		if err != nil || report.ErrorCount != 0 || len(valid) != 2 {
			t.Fatalf("err=%v report=%+v", err, report)
		}
		if valid[0].Role != "admin" || valid[0].DisplayName != "alice_1" || valid[1].Role != "user" {
			t.Fatalf("unexpected valid: %+v", valid)
		}

		// 引号内含逗号
		csvText = "用户名,显示名,初始密码\n\"u_quote\",\"张,三\",Pass1234\n"
		// u_quote 含下划线合法
		report, valid, err = parseAndValidateUsersCSV(csvText, existing)
		if err != nil || report.ErrorCount != 0 || valid[0].DisplayName != "张,三" {
			t.Fatalf("quoted comma failed: err=%v report=%+v", err, report)
		}
	})

	t.Run("各类参数校验错误准确报行", func(t *testing.T) {
		lines := []string{
			"用户名,显示名,初始密码,角色",
			"taken,重名,Pass1234,user",                    // line 2: 系统已存在
			"dup_user,第一次,Pass1234,user",               // line 3: OK
			"dup_user,第二次,Pass1234,user",               // line 4: 文件内重复
			"ab,太短,Pass1234,user",                       // line 5: 用户名长度
			"中文用户,中文名,Pass1234,user",               // line 6: 非法字符
			"nopass,无密码,,user",                         // line 7: 空密码
			"weakpw,弱密码,12345678,user",                 // line 8: 缺字母
			"badrole,错角色,Pass1234,root",                // line 9: 角色错误
			strings.Repeat("a", 0) + "longdisp," + strings.Repeat("长", 65) + ",Pass1234,user", // line 10: 显示名超长
		}
		report, valid, err := parseAndValidateUsersCSV(strings.Join(lines, "\n"), existing)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if report.Total != 9 || report.ValidCount != 1 || report.ErrorCount != 8 || len(valid) != 1 {
			t.Fatalf("unexpected counts: %+v", report)
		}
		if report.Rows[0].RowNumber != 2 || len(report.Rows[0].Errors) != 1 || !strings.Contains(report.Rows[0].Errors[0], "已存在") {
			t.Fatalf("row2 errors wrong: %+v", report.Rows[0])
		}
		if !strings.Contains(report.Rows[2].Errors[0], "第 3 行") {
			t.Fatalf("row4 duplicate message should reference line 3: %+v", report.Rows[2])
		}
	})

	t.Run("结构性错误直接报错", func(t *testing.T) {
		cases := []string{
			"",                                       // 空文件
			"# 只有注释\n# 再来一行",                    // 只有注释
			"foo,bar,baz\na,b,c\n",                    // 非模板表头
			"用户,初始密码\na,b\n",                     // 表头列名不完整
			"用户名,初始密码\n" + strings.Repeat("u1,Pass1234\n", maxUserImportRows+1), // 超行数上限
			"用户名,初始密码\r\nuser_a,Pass1234\x00\n",   // NUL 字节（非文本编码）
		}
		for i, c := range cases {
			if _, _, err := parseAndValidateUsersCSV(c, existing); err == nil {
				t.Fatalf("case %d expected error, got nil", i)
			}
		}
		// xlsx 头识别
		if _, _, err := parseAndValidateUsersCSV("PK\x03\x04binary", existing); err == nil || !strings.Contains(err.Error(), ".xlsx") {
			t.Fatalf("xlsx hint expected, got %v", err)
		}
	})
}

type importTestEnv struct {
	t      *testing.T
	srv    *Server
	st     *store.Store
	ts     *httptest.Server
	cookie *http.Cookie
}

func newImportTestEnv(t *testing.T) *importTestEnv {
	t.Helper()
	cfg, err := config.Default()
	if err != nil {
		t.Fatalf("config.Default: %v", err)
	}
	st, err := store.Open(filepath.Join(t.TempDir(), "meta.db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	srv := New(cfg, st, fstest.MapFS{})
	t.Cleanup(func() { srv.Close() })

	ctx := context.Background()
	hash, err := cryptox.HashPassword("Admin1234")
	if err != nil {
		t.Fatal(err)
	}
	admin := &store.User{Username: "admin", PasswordHash: hash, DisplayName: "管理员", Role: "admin", Enabled: true}
	if err := st.CreateUser(ctx, admin); err != nil {
		t.Fatalf("CreateUser admin: %v", err)
	}
	sessID := store.NewID()
	if err := st.CreateSession(ctx, &store.Session{
		ID: sessID, UserID: admin.ID, CreatedAt: store.Now(),
		ExpiresAt: store.FormatTime(time.Now().Add(2 * time.Hour)),
	}); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return &importTestEnv{t: t, srv: srv, st: st, ts: ts, cookie: &http.Cookie{Name: sessionCookieName, Value: sessID}}
}

func (e *importTestEnv) call(method, path string, body any) (int, map[string]any) {
	e.t.Helper()
	var rdr io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, e.ts.URL+path, rdr)
	if err != nil {
		e.t.Fatal(err)
	}
	req.Header.Set("X-Requested-With", "datascope")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if e.cookie != nil {
		req.AddCookie(e.cookie)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	return res.StatusCode, out
}

func TestUserImportHandlersHTTP(t *testing.T) {
	env := newImportTestEnv(t)

	// 未登录 / 普通用户权限控制
	unauthCookie := env.cookie
	env.cookie = nil
	if code, _ := env.call("GET", "/api/admin/users/import-template", nil); code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated template expected 401, got %d", code)
	}
	if code, _ := env.call("POST", "/api/admin/users/import", map[string]string{"csv": "x"}); code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated import expected 401, got %d", code)
	}
	env.cookie = unauthCookie

	ctx := context.Background()
	hash, _ := cryptox.HashPassword("Normal123")
	normal := &store.User{Username: "normal_user", PasswordHash: hash, DisplayName: "普通用户", Role: "user", Enabled: true}
	if err := env.st.CreateUser(ctx, normal); err != nil {
		t.Fatal(err)
	}
	normalSess := store.NewID()
	_ = env.st.CreateSession(ctx, &store.Session{ID: normalSess, UserID: normal.ID, CreatedAt: store.Now(), ExpiresAt: store.FormatTime(time.Now().Add(time.Hour))})
	adminCookie := env.cookie
	env.cookie = &http.Cookie{Name: sessionCookieName, Value: normalSess}
	if code, _ := env.call("GET", "/api/admin/users/import-template", nil); code != http.StatusForbidden {
		t.Fatalf("non-admin template expected 403, got %d", code)
	}
	if code, _ := env.call("POST", "/api/admin/users/import/preview", map[string]string{"csv": "x"}); code != http.StatusForbidden {
		t.Fatalf("non-admin preview expected 403, got %d", code)
	}
	if code, _ := env.call("POST", "/api/admin/users/import", map[string]string{"csv": "x"}); code != http.StatusForbidden {
		t.Fatalf("non-admin import expected 403, got %d", code)
	}
	env.cookie = adminCookie

	// 下载模板接口：检查 BOM、Content-Disposition 与内容可解析性
	req, _ := http.NewRequest("GET", env.ts.URL+"/api/admin/users/import-template", nil)
	req.AddCookie(env.cookie)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	tplBytes, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusOK || !bytes.HasPrefix(tplBytes, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("template missing BOM or bad status: %d", res.StatusCode)
	}
	if cd := res.Header.Get("Content-Disposition"); !strings.Contains(cd, "attachment") {
		t.Fatalf("template bad Content-Disposition: %s", cd)
	}
	tplReport, _, err := parseAndValidateUsersCSV(string(tplBytes), map[string]bool{"admin": true})
	if err != nil || tplReport.Total != 2 || tplReport.ValidCount != 2 {
		t.Fatalf("downloaded template did not self-validate: err=%v report=%+v", err, tplReport)
	}

	// 预览含错误行：返回 200 且逐行标出错误，不写库
	mixedCSV := "用户名,显示名,初始密码,角色\r\nadmin,重复管理员,Pass1234,user\r\nnew_ok1,新人一,Pass1234,普通用户\r\nnew_ok1,重复行,Pass1234,user\r\n"
	code, body := env.call("POST", "/api/admin/users/import/preview", map[string]string{"csv": mixedCSV})
	if code != http.StatusOK {
		t.Fatalf("preview code=%d body=%v", code, body)
	}
	data := body["data"].(map[string]any)
	if data["total"].(float64) != 3 || data["valid_count"].(float64) != 1 || data["error_count"].(float64) != 2 {
		t.Fatalf("preview counts wrong: %v", data)
	}
	// 预览后绝不能创建用户
	if u, _ := env.st.GetUserByUsername(ctx, "new_ok1"); u != nil {
		t.Fatal("preview must not create users")
	}

	// 直接提交含错误行：整批拒绝，0 行入库
	code, body = env.call("POST", "/api/admin/users/import", map[string]string{"csv": mixedCSV})
	if code != http.StatusBadRequest {
		t.Fatalf("import with errors expected 400, got %d body=%v", code, body)
	}
	details, ok := body["error"].(map[string]any)["details"].(map[string]any)
	if !ok || details["error_count"].(float64) != 2 {
		t.Fatalf("import 400 should carry report details: %v", body)
	}
	for _, name := range []string{"new_ok1"} {
		if u, _ := env.st.GetUserByUsername(ctx, name); u != nil {
			t.Fatalf("atomic rollback violated: %s exists", name)
		}
	}

	// 只含表头/示例注释的数据为空 → 400
	code, _ = env.call("POST", "/api/admin/users/import", map[string]string{"csv": "# 注释\n用户名,显示名,初始密码,角色\n"})
	if code != http.StatusBadRequest {
		t.Fatalf("empty import expected 400, got %d", code)
	}

	// 全部合法 → 200，全部入库，密码可校验，写审计日志
	goodCSV := "用户名,显示名,初始密码,角色\r\nbatch_u1,批量一号,Batch1234,普通用户\r\nbatch_u2,批量二号,Batch1234,管理员\r\nbatch_u3,,Batch1234,\r\n"
	code, body = env.call("POST", "/api/admin/users/import", map[string]string{"csv": goodCSV})
	if code != http.StatusOK {
		t.Fatalf("valid import failed: %d %v", code, body)
	}
	if body["data"].(map[string]any)["count"].(float64) != 3 {
		t.Fatalf("expected count=3: %v", body)
	}
	for _, tc := range []struct{ name, role, disp string }{
		{"batch_u1", "user", "批量一号"}, {"batch_u2", "admin", "批量二号"}, {"batch_u3", "user", "batch_u3"},
	} {
		u, err := env.st.GetUserByUsername(ctx, tc.name)
		if err != nil || u == nil {
			t.Fatalf("user %s missing: %v", tc.name, err)
		}
		if u.Role != tc.role || u.DisplayName != tc.disp || !u.Enabled || !cryptox.CheckPassword(u.PasswordHash, "Batch1234") {
			t.Fatalf("user %s fields mismatch: %+v", tc.name, u)
		}
	}
	var auditCount int
	_ = env.st.DB.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE action='user.batch_import' AND status='ok'`).Scan(&auditCount)
	if auditCount != 1 {
		t.Fatalf("expected 1 batch import audit entry, got %d", auditCount)
	}

	// 导入后再导入包含同名用户的文件 → 校验为“用户名已存在”
	code, body = env.call("POST", "/api/admin/users/import/preview", map[string]string{"csv": "用户名,显示名,初始密码\nbatch_u1,再次导入,Batch1234\n"})
	if code != http.StatusOK || body["data"].(map[string]any)["error_count"].(float64) != 1 {
		t.Fatalf("re-import duplicate preview failed: %v", body)
	}

	// 大批量（50 个用户）并发 bcrypt 哈希与事务写入
	var sb strings.Builder
	sb.WriteString("username,password\n")
	for i := 0; i < 50; i++ {
		fmt.Fprintf(&sb, "perf_u%03d,Perf1234\n", i)
	}
	code, body = env.call("POST", "/api/admin/users/import", map[string]string{"csv": sb.String()})
	if code != http.StatusOK || body["data"].(map[string]any)["count"].(float64) != 50 {
		t.Fatalf("50 users import failed: %d %v", code, body)
	}
}
