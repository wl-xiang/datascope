package server

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"datascope/internal/dbx"
	"datascope/internal/errmap"
	"datascope/internal/store"
)

var unsafeFileName = regexp.MustCompile(`[\\/:*?"<>|\r\n\t]+`)

func sanitizeFileNamePart(s string) string {
	s = strings.TrimSpace(unsafeFileName.ReplaceAllString(s, "_"))
	s = strings.ReplaceAll(s, " ", "_")
	if s == "" {
		s = "export"
	}
	return s
}

func csvCell(col dbx.Column, v any) string {
	if v == nil {
		return ""
	}
	switch x := v.(type) {
	case bool:
		if x {
			return "是"
		}
		return "否"
	case int64:
		return strconv.FormatInt(x, 10)
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case string:
		if col.Kind == "number" || col.Kind == "binary" {
			return x
		}
		return dbx.GuardCSVValue(x)
	default:
		return dbx.GuardCSVValue(fmt.Sprint(x))
	}
}

// filterSummaryZh 生成筛选条件的中文摘要，用于在导出文件中保留筛选条件说明。
func filterSummaryZh(filters []dbx.Filter) string {
	if len(filters) == 0 {
		return ""
	}
	labels := map[string]string{
		"eq": "等于", "ne": "不等于", "gt": "大于", "gte": "大于等于", "lt": "小于", "lte": "小于等于",
		"between": "区间", "is_null": "为空", "not_null": "不为空", "contains": "包含", "not_contains": "不包含",
		"starts_with": "开头是", "ends_with": "结尾是", "before": "早于", "after": "晚于",
	}
	parts := make([]string, 0, len(filters))
	for _, f := range filters {
		op := labels[f.Op]
		if op == "" {
			op = f.Op
		}
		switch f.Op {
		case "is_null", "not_null":
			parts = append(parts, fmt.Sprintf("%s %s", f.Column, op))
		case "between":
			parts = append(parts, fmt.Sprintf("%s %s %v ~ %v", f.Column, op, f.Value, f.Value2))
		default:
			parts = append(parts, fmt.Sprintf("%s %s %v", f.Column, op, f.Value))
		}
	}
	return strings.Join(parts, "，")
}

func (s *Server) handleExport(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, false, true)
	if !ok {
		return
	}
	schema, table := pathParam(r, "schema"), pathParam(r, "table")
	ctx := r.Context()
	meta, ae := s.loadTableMeta(ctx, a, schema, table)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	q := r.URL.Query()
	var filters []dbx.Filter
	if raw := strings.TrimSpace(q.Get("filters")); raw != "" && raw != "null" {
		if err := json.Unmarshal([]byte(raw), &filters); err != nil {
			writeErr(w, r, http.StatusBadRequest, "filter_invalid", "筛选条件格式无效")
			return
		}
	}
	var sorts []dbx.Sort
	if raw := strings.TrimSpace(q.Get("sorts")); raw != "" && raw != "null" {
		if err := json.Unmarshal([]byte(raw), &sorts); err != nil {
			writeErr(w, r, http.StatusBadRequest, "sort_invalid", "排序条件格式无效")
			return
		}
	}
	prepFilters, ae := s.prepareFilters(meta, filters, s.loc)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	prepSorts, ae := prepareSorts(meta, sorts)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	if len(prepSorts) == 0 {
		if pref, err := s.store.GetPref(ctx, a.user.ID, a.ds.ID, schema, table); err == nil && pref != nil && pref.DefaultSortColumn != "" {
			if col, ok := meta.ByName[pref.DefaultSortColumn]; ok && !col.Masked {
				dir := pref.DefaultSortDir
				if dir != "desc" {
					dir = "asc"
				}
				prepSorts = []dbx.Sort{{Column: pref.DefaultSortColumn, Dir: dir}}
			}
		}
	}
	cols := meta.Columns
	if q.Get("all_columns") != "1" {
		if pref, err := s.store.GetPref(ctx, a.user.ID, a.ds.ID, schema, table); err == nil && pref != nil && pref.ColumnsVisible != nil {
			vis := map[string]bool{}
			for _, c := range pref.ColumnsVisible {
				vis[c] = true
			}
			var sel []dbx.Column
			for _, c := range meta.Columns {
				if vis[c.Name] {
					sel = append(sel, c)
				}
			}
			if len(sel) > 0 {
				cols = sel
			}
		}
	}
	if len(cols) == 0 {
		writeErr(w, r, http.StatusBadRequest, "no_columns", "没有可导出的列")
		return
	}
	key := a.user.ID + "|" + a.ds.ID
	if !s.inflight.tryAcquire(key) {
		writeErr(w, r, http.StatusConflict, "query_busy", "请等待当前查询完成")
		return
	}
	defer s.inflight.release(key)

	names := make([]string, len(cols))
	for i, c := range cols {
		names[i] = c.Name
	}
	maxRows := s.cfg.ExportMaxRows
	pq := dbx.PageQuery{Schema: schema, Table: table, Columns: names, Filters: prepFilters, Sorts: prepSorts, Limit: maxRows, Offset: 0}
	sqlStr, args := a.dialect.BuildPageQuery(pq)
	qctx, cancel := context.WithTimeout(ctx, time.Duration(s.cfg.QueryTimeoutSeconds)*time.Second)
	defer cancel()
	rows, err := a.db.QueryContext(qctx, sqlStr, args...)
	if err != nil {
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "export")
		return
	}
	defer rows.Close()

	filename := fmt.Sprintf("%s_%s_%s.csv", sanitizeFileNamePart(a.ds.Name), sanitizeFileNamePart(table), time.Now().In(s.loc).Format("20060102_150405"))
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="export.csv"; filename*=UTF-8''%s`, url.PathEscape(filename)))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte{0xEF, 0xBB, 0xBF})
	cw := csv.NewWriter(w)
	cw.UseCRLF = true
	header := make([]string, len(cols))
	for i, c := range cols {
		header[i] = c.DisplayName
	}
	_ = cw.Write(header)

	rowVals := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range rowVals {
		ptrs[i] = &rowVals[i]
	}
	record := make([]string, len(cols))
	exported := 0
	for rows.Next() {
		if err := rows.Scan(ptrs...); err != nil {
			slog.Error("export scan error", "module", "export", "error", errmap.Sanitize(err.Error()))
			break
		}
		if exported >= maxRows {
			break
		}
		for i, c := range cols {
			v := dbx.FormatValue(c, rowVals[i], s.loc, s.cfg.MaskKeepPrefix, s.cfg.MaskKeepSuffix)
			record[i] = csvCell(c, v)
		}
		if err := cw.Write(record); err != nil {
			break
		}
		exported++
	}
	if err := rows.Err(); err != nil {
		slog.Error("export rows error", "module", "export", "error", errmap.Sanitize(err.Error()))
	}
	if exported >= maxRows {
		_ = cw.Write([]string{fmt.Sprintf("# 导出已达到上限 %d 行，后续数据未导出", maxRows)})
	}
	// 保留筛选条件：在导出文件末尾追加一行注释，记录本次导出的筛选条件
	if summary := filterSummaryZh(prepFilters); summary != "" {
		_ = cw.Write([]string{fmt.Sprintf("# 导出筛选条件：%s", summary)})
	}
	cw.Flush()
	filterSummary, _ := json.Marshal(filters)
	s.audit(r, store.AuditLog{
		Action: "export", DatasourceID: a.ds.ID, Datasource: a.ds.Name, SchemaName: schema, TableName: table,
		Status: "ok", Message: fmt.Sprintf("导出 CSV %d 行；筛选条件：%s", exported, string(filterSummary)),
	})
}
