package server

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"datascope/internal/cryptox"
	"datascope/internal/dbx"
	"datascope/internal/errmap"
	"datascope/internal/store"
)

func (s *Server) handleDrivers(w http.ResponseWriter, r *http.Request) {
	writeData(w, map[string]any{"drivers": dbx.DriverList})
}

func dsAdminDTO(d *store.Datasource) map[string]any {
	return map[string]any{
		"id": d.ID, "name": d.Name, "driver": d.Driver, "host": d.Host, "port": d.Port,
		"database": d.Database, "username": d.Username, "password_set": len(d.PasswordEnc) > 0,
		"options": d.Options, "read_only": d.ReadOnly, "enabled": d.Enabled,
		"last_test_at": d.LastTestAt, "last_test_ok": d.LastTestOK,
		"authorized_users": d.UserCount, "created_at": d.CreatedAt, "updated_at": d.UpdatedAt,
	}
}

func (s *Server) handleAdminListDS(w http.ResponseWriter, r *http.Request) {
	list, err := s.store.ListDatasources(r.Context())
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询数据源失败")
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, d := range list {
		out = append(out, dsAdminDTO(d))
	}
	writeData(w, map[string]any{"items": out})
}

func (s *Server) handleAdminGetDS(w http.ResponseWriter, r *http.Request) {
	d, err := s.store.GetDatasource(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if d == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	writeData(w, dsAdminDTO(d))
}

type dsPayload struct {
	Name     *string        `json:"name"`
	Driver   *string        `json:"driver"`
	Host     *string        `json:"host"`
	Port     *int           `json:"port"`
	Database *string        `json:"database"`
	Username *string        `json:"username"`
	Password *string        `json:"password"`
	Options  map[string]any `json:"options"`
	ReadOnly *bool          `json:"read_only"`
	Enabled  *bool          `json:"enabled"`
}

func normalizeOptions(opts map[string]any) (map[string]any, error) {
	out := map[string]any{}
	for k, v := range opts {
		key := strings.TrimSpace(k)
		if key == "" {
			continue
		}
		switch key {
		case "include_schemas", "exclude_schemas":
			switch x := v.(type) {
			case string:
				var list []string
				for _, p := range strings.Split(x, ",") {
					if p = strings.TrimSpace(p); p != "" {
						list = append(list, p)
					}
				}
				out[key] = list
			case []any:
				list := []string{}
				for _, it := range x {
					if str, ok := it.(string); ok && strings.TrimSpace(str) != "" {
						list = append(list, strings.TrimSpace(str))
					}
				}
				out[key] = list
			case nil:
			default:
				return nil, fmt.Errorf("选项 %s 格式无效", key)
			}
		case "oracle_compat":
			str := strings.ToLower(strings.TrimSpace(fmt.Sprint(v)))
			if str != "11g" && str != "12c" {
				return nil, fmt.Errorf("oracle_compat 仅支持 11g 或 12c")
			}
			out[key] = str
		case "oracle_conn":
			str := strings.ToLower(strings.TrimSpace(fmt.Sprint(v)))
			if str != "sid" && str != "service" {
				return nil, fmt.Errorf("oracle_conn 仅支持 sid 或 service")
			}
			out[key] = str
		case "sqlserver_compat":
			str := strings.TrimSpace(fmt.Sprint(v))
			if str != "2008" && str != "2012" {
				return nil, fmt.Errorf("sqlserver_compat 仅支持 2008 或 2012")
			}
			out[key] = str
		case "sslmode", "encrypt", "charset":
			if strings.TrimSpace(fmt.Sprint(v)) != "" {
				out[key] = strings.TrimSpace(fmt.Sprint(v))
			}
		case "ssl", "secure":
			switch x := v.(type) {
			case bool:
				out[key] = x
			case string:
				out[key] = strings.EqualFold(x, "true")
			}
		default:
			out[key] = v
		}
	}
	return out, nil
}

func validateDSFields(name, driver, host, database, username string, port int) string {
	if strings.TrimSpace(name) == "" {
		return "请填写数据源名称"
	}
	if len([]rune(name)) > 64 {
		return "数据源名称最多 64 个字符"
	}
	if !dbx.ValidDriver(driver) {
		return "不支持的数据库类型"
	}
	if strings.TrimSpace(host) == "" {
		return "请填写主机地址"
	}
	if port <= 0 || port > 65535 {
		return "端口号无效"
	}
	if strings.TrimSpace(database) == "" {
		return "请填写库名 / 服务名 / 模式名"
	}
	if strings.TrimSpace(username) == "" {
		return "请填写数据库用户名"
	}
	return ""
}

func (s *Server) handleCreateDS(w http.ResponseWriter, r *http.Request) {
	var req dsPayload
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	getS := func(p *string) string {
		if p == nil {
			return ""
		}
		return strings.TrimSpace(*p)
	}
	driver := strings.ToLower(getS(req.Driver))
	name, host, database, username := getS(req.Name), getS(req.Host), getS(req.Database), getS(req.Username)
	port := 0
	if req.Port != nil {
		port = *req.Port
	}
	if port == 0 {
		for _, di := range dbx.DriverList {
			if di.Value == driver {
				port = di.DefaultPort
			}
		}
	}
	if msg := validateDSFields(name, driver, host, database, username, port); msg != "" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", msg)
		return
	}
	if req.Password == nil || *req.Password == "" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "请填写数据库密码")
		return
	}
	opts, err := normalizeOptions(req.Options)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
		return
	}
	enc, err := cryptox.Encrypt(s.cfg.SecretKey, *req.Password)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "密码加密失败")
		return
	}
	ctx := r.Context()
	existing, err := s.store.GetDatasourceByName(ctx, name)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if existing != nil {
		writeErr(w, r, http.StatusConflict, "name_exists", "数据源名称已存在")
		return
	}
	d := &store.Datasource{Name: name, Driver: driver, Host: host, Port: port, Database: database, Username: username, PasswordEnc: enc, Options: opts,
		ReadOnly: req.ReadOnly != nil && *req.ReadOnly, Enabled: req.Enabled == nil || *req.Enabled}
	if err := s.store.CreateDatasource(ctx, d); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeErr(w, r, http.StatusConflict, "name_exists", "数据源名称已存在")
			return
		}
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "创建数据源失败")
		return
	}
	s.audit(r, store.AuditLog{Action: "datasource.create", DatasourceID: d.ID, Datasource: d.Name, Status: "ok", Message: "创建数据源（" + d.Driver + "）"})
	writeData(w, dsAdminDTO(d))
}

func (s *Server) handleUpdateDS(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	d, err := s.store.GetDatasource(ctx, r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if d == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	var req dsPayload
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	oldName := d.Name
	if req.Name != nil {
		d.Name = strings.TrimSpace(*req.Name)
	}
	if req.Driver != nil {
		d.Driver = strings.ToLower(strings.TrimSpace(*req.Driver))
	}
	if req.Host != nil {
		d.Host = strings.TrimSpace(*req.Host)
	}
	if req.Port != nil {
		d.Port = *req.Port
	}
	if req.Database != nil {
		d.Database = strings.TrimSpace(*req.Database)
	}
	if req.Username != nil {
		d.Username = strings.TrimSpace(*req.Username)
	}
	if req.ReadOnly != nil {
		d.ReadOnly = *req.ReadOnly
	}
	if req.Enabled != nil {
		d.Enabled = *req.Enabled
	}
	if req.Options != nil {
		opts, err := normalizeOptions(req.Options)
		if err != nil {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
			return
		}
		d.Options = opts
	}
	if msg := validateDSFields(d.Name, d.Driver, d.Host, d.Database, d.Username, d.Port); msg != "" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", msg)
		return
	}
	if req.Password != nil && *req.Password != "" {
		enc, err := cryptox.Encrypt(s.cfg.SecretKey, *req.Password)
		if err != nil {
			writeErr(w, r, http.StatusInternalServerError, "internal_error", "密码加密失败")
			return
		}
		d.PasswordEnc = enc
	}
	if d.Name != oldName {
		other, err := s.store.GetDatasourceByName(ctx, d.Name)
		if err != nil {
			writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			return
		}
		if other != nil && other.ID != d.ID {
			writeErr(w, r, http.StatusConflict, "name_exists", "数据源名称已存在")
			return
		}
	}
	if err := s.store.UpdateDatasource(ctx, d); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeErr(w, r, http.StatusConflict, "name_exists", "数据源名称已存在")
			return
		}
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "更新数据源失败")
		return
	}
	s.dbm.Evict(d.ID)
	s.audit(r, store.AuditLog{Action: "datasource.update", DatasourceID: d.ID, Datasource: d.Name, Status: "ok", Message: "更新数据源配置"})
	writeData(w, dsAdminDTO(d))
}

func (s *Server) handleDeleteDS(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	d, err := s.store.GetDatasource(ctx, r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if d == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	if err := s.store.DeleteDatasource(ctx, d.ID); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "删除数据源失败")
		return
	}
	s.dbm.Evict(d.ID)
	s.audit(r, store.AuditLog{Action: "datasource.delete", DatasourceID: d.ID, Datasource: d.Name, Status: "ok", Message: "删除数据源（" + d.Driver + "）及其权限、别名与敏感列规则"})
	writeData(w, map[string]any{"ok": true})
}

func (s *Server) handleTestDS(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID       string          `json:"id"`
		Driver   string          `json:"driver"`
		Host     string          `json:"host"`
		Port     int             `json:"port"`
		Database string          `json:"database"`
		Username string          `json:"username"`
		Password string          `json:"password"`
		Options  map[string]any  `json:"options"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	password := req.Password
	if password == "" && req.ID != "" {
		if stored, _ := s.store.GetDatasource(r.Context(), req.ID); stored != nil {
			if pw, err := cryptox.Decrypt(s.cfg.SecretKey, stored.PasswordEnc); err == nil {
				password = pw
			}
		}
	}
	driver := strings.ToLower(strings.TrimSpace(req.Driver))
	port := req.Port
	if port == 0 {
		for _, di := range dbx.DriverList {
			if di.Value == driver {
				port = di.DefaultPort
			}
		}
	}
	opts, err := normalizeOptions(req.Options)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", err.Error())
		return
	}
	if !dbx.ValidDriver(driver) || strings.TrimSpace(req.Host) == "" || port <= 0 || strings.TrimSpace(req.Database) == "" || strings.TrimSpace(req.Username) == "" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "请先完整填写连接信息（类型、主机、端口、库名、用户名）")
		return
	}
	cc := dbx.ConnConfig{Driver: driver, Host: strings.TrimSpace(req.Host), Port: port, Database: strings.TrimSpace(req.Database), Username: strings.TrimSpace(req.Username), Password: password, Options: opts}
	ms, err := s.dbm.TestConnection(r.Context(), cc)
	resp := map[string]any{"ok": err == nil, "elapsed_ms": ms}
	if err != nil {
		resp["error"] = errmap.Sanitize(err.Error())
	}
	if req.ID != "" {
		_ = s.store.UpdateDatasourceTest(r.Context(), req.ID, err == nil)
	}
	status := "ok"
	msg := "测试连接成功"
	if err != nil {
		status = "fail"
		msg = "测试连接失败: " + errmap.Sanitize(err.Error())
	}
	var dsName string
	if d, _ := s.store.GetDatasource(r.Context(), req.ID); d != nil {
		dsName = d.Name
	}
	s.audit(r, store.AuditLog{Action: "datasource.test", DatasourceID: req.ID, Datasource: dsName, Status: status, Message: msg})
	writeData(w, resp)
}

// ---------- Labels ----------

func (s *Server) handleGetLabels(w http.ResponseWriter, r *http.Request) {
	ds, err := s.store.GetDatasource(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if ds == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	labels, err := s.store.ListLabels(r.Context(), ds.ID)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询显示名失败")
		return
	}
	if labels == nil {
		labels = []*store.Label{}
	}
	writeData(w, map[string]any{"items": labels})
}

type labelInput struct {
	SchemaName string `json:"schema_name"`
	TableName  string `json:"table_name"`
	ColumnName string `json:"column_name"`
	Label      string `json:"label"`
}

func (s *Server) handlePutLabels(w http.ResponseWriter, r *http.Request) {
	ds, err := s.store.GetDatasource(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if ds == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	var req struct {
		Labels []labelInput `json:"labels"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	if len(req.Labels) > 5000 {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "别名数量过多（最多 5000 条）")
		return
	}
	seen := map[string]bool{}
	out := make([]store.Label, 0, len(req.Labels))
	for i, l := range req.Labels {
		l.SchemaName = strings.TrimSpace(l.SchemaName)
		l.TableName = strings.TrimSpace(l.TableName)
		l.ColumnName = strings.TrimSpace(l.ColumnName)
		l.Label = strings.TrimSpace(l.Label)
		if l.SchemaName == "" || l.TableName == "" {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", fmt.Sprintf("第 %d 条别名缺少模式名或表名", i+1))
			return
		}
		if l.Label == "" {
			continue
		}
		if len([]rune(l.Label)) > 128 {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", fmt.Sprintf("第 %d 条别名过长（最多 128 个字符）", i+1))
			return
		}
		key := l.SchemaName + "\x00" + l.TableName + "\x00" + l.ColumnName
		if seen[key] {
			for j := range out {
				if out[j].SchemaName == l.SchemaName && out[j].TableName == l.TableName && out[j].ColumnName == l.ColumnName {
					out[j].Label = l.Label
				}
			}
			continue
		}
		seen[key] = true
		out = append(out, store.Label{SchemaName: l.SchemaName, TableName: l.TableName, ColumnName: l.ColumnName, Label: l.Label})
	}
	if err := s.store.ReplaceLabels(r.Context(), ds.ID, out); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "保存显示名失败")
		return
	}
	s.audit(r, store.AuditLog{Action: "datasource.labels_update", DatasourceID: ds.ID, Datasource: ds.Name, Status: "ok",
		Message: fmt.Sprintf("更新显示名配置，共 %d 条", len(out))})
	writeData(w, map[string]any{"count": len(out)})
}

// ---------- Column rules ----------

func (s *Server) handleListRules(w http.ResponseWriter, r *http.Request) {
	ds, err := s.store.GetDatasource(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if ds == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	rules, err := s.store.ListRules(r.Context(), ds.ID)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询敏感列规则失败")
		return
	}
	if rules == nil {
		rules = []*store.ColumnRule{}
	}
	writeData(w, map[string]any{"items": rules})
}

func (s *Server) handleAddRule(w http.ResponseWriter, r *http.Request) {
	ds, err := s.store.GetDatasource(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	if ds == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	var req struct {
		SchemaPattern string `json:"schema_pattern"`
		TablePattern  string `json:"table_pattern"`
		ColumnPattern string `json:"column_pattern"`
		Mode          string `json:"mode"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	req.SchemaPattern = strings.TrimSpace(req.SchemaPattern)
	if req.SchemaPattern == "" {
		req.SchemaPattern = "*"
	}
	req.TablePattern = strings.TrimSpace(req.TablePattern)
	req.ColumnPattern = strings.TrimSpace(req.ColumnPattern)
	if req.TablePattern == "" || req.ColumnPattern == "" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "表名匹配与字段名匹配不能为空")
		return
	}
	if len(req.TablePattern) > 128 || len(req.ColumnPattern) > 128 || len(req.SchemaPattern) > 128 {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "匹配规则过长")
		return
	}
	if req.Mode != "hidden" && req.Mode != "masked" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "处理方式只能是隐藏或掩码")
		return
	}
	rule := &store.ColumnRule{DatasourceID: ds.ID, SchemaPattern: req.SchemaPattern, TablePattern: req.TablePattern, ColumnPattern: req.ColumnPattern, Mode: req.Mode}
	if err := s.store.AddRule(r.Context(), rule); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "保存敏感列规则失败")
		return
	}
	s.audit(r, store.AuditLog{Action: "datasource.rule_add", DatasourceID: ds.ID, Datasource: ds.Name, Status: "ok",
		Message: fmt.Sprintf("新增敏感列规则：%s.%s.%s → %s", rule.SchemaPattern, rule.TablePattern, rule.ColumnPattern, rule.Mode)})
	writeData(w, rule)
}

func (s *Server) handleDeleteRule(w http.ResponseWriter, r *http.Request) {
	ds, err := s.store.GetDatasource(r.Context(), r.PathValue("id"))
	if err != nil || ds == nil {
		writeErr(w, r, http.StatusNotFound, "datasource_not_found", "数据源不存在")
		return
	}
	ruleID, err := strconv.ParseInt(r.PathValue("ruleId"), 10, 64)
	if err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "规则编号无效")
		return
	}
	ok, err := s.store.DeleteRule(r.Context(), ds.ID, ruleID)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "删除敏感列规则失败")
		return
	}
	if !ok {
		writeErr(w, r, http.StatusNotFound, "rule_not_found", "规则不存在")
		return
	}
	s.audit(r, store.AuditLog{Action: "datasource.rule_delete", DatasourceID: ds.ID, Datasource: ds.Name, Status: "ok", Message: fmt.Sprintf("删除敏感列规则 #%d", ruleID)})
	writeData(w, map[string]any{"ok": true})
}

// testConnectionWithTimeout is a helper kept for tests.
func (s *Server) testConnectionWithTimeout(parent context.Context, cc dbx.ConnConfig) (int64, error) {
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	return s.dbm.TestConnection(ctx, cc)
}
