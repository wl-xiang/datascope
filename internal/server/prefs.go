package server

import (
	"encoding/json"
	"net/http"
	"strings"

	"datascope/internal/store"
)

func prefDTO(p *store.TablePref) map[string]any {
	if p == nil {
		return map[string]any{
			"default_sort_column": "", "default_sort_dir": "", "columns_visible": nil,
			"column_widths": map[string]int{}, "header_display": "default", "last_filters": nil,
		}
	}
	var lastFilters any
	if len(p.LastFilters) > 0 {
		var v any
		if json.Unmarshal(p.LastFilters, &v) == nil {
			lastFilters = v
		}
	}
	widths := p.ColumnWidths
	if widths == nil {
		widths = map[string]int{}
	}
	header := strings.TrimSpace(p.HeaderDisplay)
	if header == "" {
		header = "default"
	}
	return map[string]any{
		"default_sort_column": p.DefaultSortColumn, "default_sort_dir": p.DefaultSortDir,
		"columns_visible": p.ColumnsVisible, "column_widths": widths,
		"header_display": header, "last_filters": lastFilters,
	}
}

func (s *Server) handleGetPref(w http.ResponseWriter, r *http.Request) {
	dsID, schema, table := pathParam(r, "ds"), pathParam(r, "schema"), pathParam(r, "table")
	a, ae := s.resolveTableAccess(r, dsID, schema, table, false, false)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	p, err := s.store.GetPref(r.Context(), a.user.ID, a.ds.ID, schema, table)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "读取表偏好失败")
		return
	}
	writeData(w, prefDTO(p))
}

func (s *Server) handlePutPref(w http.ResponseWriter, r *http.Request) {
	dsID, schema, table := pathParam(r, "ds"), pathParam(r, "schema"), pathParam(r, "table")
	a, ae := s.resolveTableAccess(r, dsID, schema, table, false, false)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	var req struct {
		DefaultSortColumn string         `json:"default_sort_column"`
		DefaultSortDir    string         `json:"default_sort_dir"`
		ColumnsVisible    *[]string      `json:"columns_visible"`
		ColumnWidths      map[string]int `json:"column_widths"`
		HeaderDisplay     string         `json:"header_display"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	req.DefaultSortColumn = strings.TrimSpace(req.DefaultSortColumn)
	req.DefaultSortDir = strings.ToLower(strings.TrimSpace(req.DefaultSortDir))
	if req.DefaultSortDir != "" && req.DefaultSortDir != "asc" && req.DefaultSortDir != "desc" {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "默认排序方向只能是升序或降序")
		return
	}
	if req.DefaultSortColumn == "" {
		req.DefaultSortDir = ""
	} else if req.DefaultSortDir == "" {
		req.DefaultSortDir = "asc"
	}
	header, ok := normalizeHeaderDisplay(req.HeaderDisplay)
	if !ok {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", "表头显示配置无效（仅支持 name/comment/type 组合或 default）")
		return
	}
	ctx := r.Context()
	if req.DefaultSortColumn != "" {
		meta, ae := s.loadTableMeta(ctx, a, schema, table)
		if ae != nil {
			writeAPIErr(w, r, ae)
			return
		}
		col, exists := meta.ByName[req.DefaultSortColumn]
		if !exists {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "默认排序字段不存在或已隐藏")
			return
		}
		if col.Masked {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "受保护字段不能设置为默认排序")
			return
		}
	}
	for k, v := range req.ColumnWidths {
		if v < 40 || v > 2000 {
			writeErr(w, r, http.StatusBadRequest, "validation_failed", "列宽超出合理范围（40–2000）")
			return
		}
		_ = k
	}
	// Preserve existing values when fields are omitted (nil).
	p, err := s.store.GetPref(ctx, a.user.ID, a.ds.ID, schema, table)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "读取表偏好失败")
		return
	}
	if p == nil {
		p = &store.TablePref{UserID: a.user.ID, DatasourceID: a.ds.ID, SchemaName: schema, TableName: table}
	}
	p.DefaultSortColumn = req.DefaultSortColumn
	p.DefaultSortDir = req.DefaultSortDir
	p.HeaderDisplay = header
	if req.ColumnsVisible != nil {
		vis := dedupeStrings(*req.ColumnsVisible)
		p.ColumnsVisible = vis
	}
	if req.ColumnWidths != nil {
		p.ColumnWidths = req.ColumnWidths
	}
	if err := s.store.SavePrefFields(ctx, p); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "保存表偏好失败")
		return
	}
	writeData(w, map[string]any{"ok": true})
}

// normalizeHeaderDisplay 校验并规范化表头显示配置（name/comment/type 片段组合或 default）。
func normalizeHeaderDisplay(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || strings.EqualFold(raw, "default") {
		return "default", true
	}
	seen := map[string]bool{}
	out := make([]string, 0, 3)
	hasName, hasComment := false, false
	for _, part := range strings.Split(raw, ",") {
		part = strings.ToLower(strings.TrimSpace(part))
		switch part {
		case "name", "comment", "type":
		default:
			return "", false
		}
		if part == "name" {
			hasName = true
		}
		if part == "comment" {
			hasComment = true
		}
		if !seen[part] {
			seen[part] = true
			out = append(out, part)
		}
	}
	if len(out) == 0 {
		return "", false
	}
	// 字段名与字段注释至少保留一项
	if !hasName && !hasComment {
		return "", false
	}
	return strings.Join(out, ","), true
}

func dedupeStrings(in []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(in))
	for _, s := range in {
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}

// ---------- Sidebar state ----------

type sidebarTableRef struct {
	Schema string `json:"schema"`
	Table  string `json:"table"`
}

type sidebarState struct {
	CurrentDS           string                     `json:"current_ds"`
	Collapsed           bool                       `json:"collapsed"`
	ExpandedSchemas     map[string][]string        `json:"expanded_schemas"`
	ExpandedConnections []string                   `json:"expanded_connections"`
	CurrentTables       map[string]sidebarTableRef `json:"current_tables"`
	ShowTables          bool                       `json:"show_tables"`
}

func defaultSidebarState() sidebarState {
	return sidebarState{ExpandedSchemas: map[string][]string{}, ExpandedConnections: []string{}, CurrentTables: map[string]sidebarTableRef{}}
}

func (s *Server) handleGetSidebar(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	raw, ok, err := s.store.GetSetting(r.Context(), "ui:"+u.ID+":sidebar")
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "读取侧边栏状态失败")
		return
	}
	st := defaultSidebarState()
	if ok && raw != "" {
		_ = json.Unmarshal([]byte(raw), &st)
		if st.ExpandedSchemas == nil {
			st.ExpandedSchemas = map[string][]string{}
		}
		if st.CurrentTables == nil {
			st.CurrentTables = map[string]sidebarTableRef{}
		}
		if st.ExpandedConnections == nil {
			st.ExpandedConnections = []string{}
		}
	}
	writeData(w, st)
}

func (s *Server) handlePutSidebar(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	ctx := r.Context()
	var req sidebarState
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	vis, err := s.visibleDatasources(ctx, u)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	visSet := map[string]bool{}
	visScopes := map[string]*permScopeSet{}
	for _, d := range vis {
		visSet[d.ID] = true
		visScopes[d.ID] = d.Scopes
	}
	st := defaultSidebarState()
	if visSet[req.CurrentDS] {
		st.CurrentDS = req.CurrentDS
	}
	st.Collapsed = req.Collapsed
	st.ShowTables = req.ShowTables
	for dsID, schemas := range req.ExpandedSchemas {
		if visSet[dsID] {
			kept := make([]string, 0, len(schemas))
			for _, sc := range dedupeStrings(schemas) {
				if visScopes[dsID] == nil || visScopes[dsID].CanAccessSchema(sc) {
					kept = append(kept, sc)
				}
			}
			st.ExpandedSchemas[dsID] = kept
		}
	}
	for _, id := range req.ExpandedConnections {
		if visSet[id] {
			st.ExpandedConnections = append(st.ExpandedConnections, id)
		}
	}
	for dsID, ref := range req.CurrentTables {
		if visSet[dsID] && ref.Schema != "" && ref.Table != "" {
			if visScopes[dsID] != nil {
				if _, _, ok := visScopes[dsID].TablePermission(ref.Schema, ref.Table); !ok {
					continue
				}
			}
			st.CurrentTables[dsID] = ref
		}
	}
	b, err := json.Marshal(st)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "序列化失败")
		return
	}
	if err := s.store.SetSetting(ctx, "ui:"+u.ID+":sidebar", string(b)); err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "保存侧边栏状态失败")
		return
	}
	writeData(w, st)
}
