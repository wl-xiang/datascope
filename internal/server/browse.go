package server

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"datascope/internal/dbx"
	"datascope/internal/errmap"
)

func pathParam(r *http.Request, name string) string {
	v := r.PathValue(name)
	if dec, err := url.PathUnescape(v); err == nil {
		return dec
	}
	return v
}

func dbErrorToAPI(w http.ResponseWriter, r *http.Request, err error, timeoutSec int, module string) {
	slog.Error("database error", "module", module, "path", r.URL.Path, "error", errmap.Sanitize(err.Error()))
	mapped := errmap.Map(err, timeoutSec)
	writeErr(w, r, http.StatusInternalServerError, mapped.Code, mapped.Message)
}

// ---------- Metadata overlay ----------

type tableMeta struct {
	SchemaName string
	TableName  string
	Columns    []dbx.Column
	ByName     map[string]dbx.Column
	PK         []string
	PKSet      map[string]bool
	Editable   bool
	TableLabel string
}

func labelKey(schema, table, column string) string {
	return schema + "\x00" + table + "\x00" + column
}

func displayName(label, comment, name string) string {
	if label != "" {
		return label
	}
	if comment != "" {
		return comment
	}
	return name
}

func (s *Server) loadLabelMap(ctx context.Context, dsID string) (map[string]string, error) {
	labels, err := s.store.ListLabels(ctx, dsID)
	if err != nil {
		return nil, err
	}
	m := map[string]string{}
	for _, l := range labels {
		m[labelKey(l.SchemaName, l.TableName, l.ColumnName)] = l.Label
	}
	return m, nil
}

// checkSchemaAllowed ensures schema is in the filtered schema list for this datasource.
func (s *Server) checkSchemaAllowed(ctx context.Context, a *access, schema string) error {
	if !a.isAdmin && (a.scopes == nil || !a.scopes.CanAccessSchema(schema)) {
		return errSchemaNotFound
	}
	schemas, err := a.dialect.ListSchemas(ctx, a.db)
	if err != nil {
		return err
	}
	for _, sc := range dbx.FilterSchemas(a.dialect.Caps(), schemas, a.ds.Options) {
		if sc.Name == schema {
			return nil
		}
	}
	return errSchemaNotFound
}

var errSchemaNotFound = fmt.Errorf("schema not found")

// loadTableMeta loads column metadata, primary key, labels and sensitive-column overlay.
func (s *Server) loadTableMeta(ctx context.Context, a *access, schema, table string) (*tableMeta, *apiErr) {
	if !a.isAdmin {
		if a.scopes == nil {
			return nil, &apiErr{http.StatusNotFound, "datasource_not_found", "该连接不存在或无权访问", nil}
		}
		perm, canExport, ok := a.scopes.TablePermission(schema, table)
		if !ok {
			return nil, &apiErr{http.StatusNotFound, "table_not_found", "表不存在或未开放访问，请刷新后重试", nil}
		}
		a.perm = perm
		a.canExport = canExport
	}
	if err := s.checkSchemaAllowed(ctx, a, schema); err != nil {
		if err == errSchemaNotFound {
			return nil, &apiErr{http.StatusNotFound, "schema_not_found", "模式不存在或未开放访问，请刷新后重试", nil}
		}
		slog.Error("list schemas failed", "module", "meta", "error", errmap.Sanitize(err.Error()))
		m := errmap.Map(err, s.cfg.QueryTimeoutSeconds)
		return nil, &apiErr{http.StatusInternalServerError, m.Code, m.Message, nil}
	}
	cols, err := a.dialect.ListColumns(ctx, a.db, schema, table)
	if err != nil {
		slog.Error("list columns failed", "module", "meta", "error", errmap.Sanitize(err.Error()))
		m := errmap.Map(err, s.cfg.QueryTimeoutSeconds)
		return nil, &apiErr{http.StatusInternalServerError, m.Code, m.Message, nil}
	}
	if len(cols) == 0 {
		return nil, &apiErr{http.StatusNotFound, "table_not_found", "表不存在或已被删除，请刷新后重试", nil}
	}
	pk, err := a.dialect.PrimaryKey(ctx, a.db, schema, table)
	if err != nil {
		slog.Warn("primary key lookup failed", "module", "meta", "error", errmap.Sanitize(err.Error()))
		pk = nil
	}
	rules, err := s.store.ListRules(ctx, a.ds.ID)
	if err != nil {
		return nil, &apiErr{http.StatusInternalServerError, "internal_error", "服务器内部错误", nil}
	}
	// tableEditable is computed from raw metadata; per-column Editable is only kept when
	// every primary key column remains visible to this user (e.g. a masked PK makes the table read-only).
	tableEditable := a.perm == "write" && !a.ds.ReadOnly && a.dialect.Caps().SupportsWrite && len(pk) > 0
	rs := dbx.RuleSet(rules)
	labels, err := s.loadLabelMap(ctx, a.ds.ID)
	if err != nil {
		return nil, &apiErr{http.StatusInternalServerError, "internal_error", "服务器内部错误", nil}
	}
	pkOrd := map[string]int{}
	for i, k := range pk {
		pkOrd[k] = i + 1
	}
	meta := &tableMeta{SchemaName: schema, TableName: table, ByName: map[string]dbx.Column{}, PKSet: map[string]bool{}, Editable: tableEditable, TableLabel: labels[labelKey(schema, table, "")]}
	// 字段级授权：该表若仅通过“指定字段”规则开放，则裁剪掉未授权的字段
	allowedCols, colRestricted := a.scopes.VisibleColumns(schema, table)
	allowedSet := map[string]bool{}
	for _, c := range allowedCols {
		allowedSet[c] = true
	}
	for _, c := range cols {
		hidden, masked := rs.Protection(schema, table, c.Name)
		if hidden && !a.isAdmin {
			continue
		}
		if colRestricted && !allowedSet[c.Name] {
			continue
		}
		if a.isAdmin {
			masked = false
		}
		c.Masked = masked
		if ord, ok := pkOrd[c.Name]; ok {
			c.PrimaryKey = true
			c.PKOrdinal = ord
		}
		c.Label = labels[labelKey(schema, table, c.Name)]
		c.DisplayName = displayName(c.Label, c.Comment, c.Name)
		meta.Columns = append(meta.Columns, c)
		meta.ByName[c.Name] = c
	}
	for _, k := range pk {
		if _, ok := meta.ByName[k]; ok {
			meta.PK = append(meta.PK, k)
			meta.PKSet[k] = true
		}
	}
	if len(meta.PK) != len(pk) || len(pk) == 0 {
		// A primary key column is hidden/masked for this user: the table cannot be edited.
		tableEditable = false
		meta.Editable = false
	}
	for i := range meta.Columns {
		c := meta.Columns[i]
		if !tableEditable || c.Masked || c.Computed || c.Kind == "binary" || c.AutoIncrement {
			c.Editable = false
		} else {
			c.Editable = true
		}
		meta.Columns[i] = c
		meta.ByName[c.Name] = c
	}
	return meta, nil
}

// ---------- Datasource listing for workbench ----------

func (s *Server) handleListDatasources(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	list, err := s.visibleDatasources(ctx, userFrom(r))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询数据源失败")
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, d := range list {
		count := 0
		key := d.ID + "|" + d.UpdatedAt
		scopeFilter := func(sc string, tb string) bool { return true }
		if userFrom(r).Role != "admin" && d.Scopes != nil {
			key += "|u:" + userFrom(r).ID + "|" + d.Scopes.fingerprint()
			set := d.Scopes
			scopeFilter = func(sc, tb string) bool {
				if !set.CanAccessSchema(sc) {
					return false
				}
				_, _, ok := set.TablePermission(sc, tb)
				return ok
			}
		}
		if n, ok := s.tableCnt.get(key); ok {
			count = n
		} else if cc, err := s.cfgForDS(d.Datasource); err == nil {
			if db, dl, err := s.dbm.Get(d.ID, cc); err == nil {
				qctx, cancel := context.WithTimeout(ctx, 5*time.Second)
				if schemas, err := dl.ListSchemas(qctx, db); err == nil {
					for _, sc := range dbx.FilterSchemas(dl.Caps(), schemas, d.Options) {
						if userFrom(r).Role != "admin" && d.Scopes != nil && !d.Scopes.CanAccessSchema(sc.Name) {
							continue
						}
						if tables, err := dl.ListTables(qctx, db, sc.Name); err == nil {
							for _, t := range tables {
								if scopeFilter(sc.Name, t.Name) {
									count++
								}
							}
						}
					}
					s.tableCnt.set(key, count)
				}
				cancel()
			}
		}
		grantScope := "connection"
		if userFrom(r).Role != "admin" && (d.Scopes == nil || !d.Scopes.HasConnectionScope()) {
			grantScope = "partial"
		}
		out = append(out, map[string]any{
			"id": d.ID, "name": d.Name, "permission": d.Perm, "can_export": d.CanExport,
			"read_only": d.ReadOnly, "table_count": count, "grant_scope": grantScope,
		})
	}
	writeData(w, map[string]any{"items": out})
}

func (s *Server) resolveData(w http.ResponseWriter, r *http.Request, needWrite, needExport bool) (*access, bool) {
	dsID := pathParam(r, "id")
	schema, table := pathParam(r, "schema"), pathParam(r, "table")
	var a *access
	var ae *apiErr
	if schema != "" && table != "" {
		a, ae = s.resolveTableAccess(r, dsID, schema, table, needWrite, needExport)
	} else {
		a, ae = s.resolveAccess(r, dsID, needWrite, needExport)
	}
	if ae != nil {
		writeAPIErr(w, r, ae)
		return nil, false
	}
	return a, true
}

func (s *Server) handleSchemas(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, false, false)
	if !ok {
		return
	}
	schemas, err := a.dialect.ListSchemas(r.Context(), a.db)
	if err != nil {
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "meta")
		return
	}
	filtered := dbx.FilterSchemas(a.dialect.Caps(), schemas, a.ds.Options)
	out := make([]map[string]any, 0, len(filtered))
	for _, sc := range filtered {
		if !a.isAdmin && (a.scopes == nil || !a.scopes.CanAccessSchema(sc.Name)) {
			continue
		}
		out = append(out, map[string]any{"name": sc.Name, "display_name": displayName("", sc.Comment, sc.Name)})
	}
	writeData(w, map[string]any{"items": out})
}

func (s *Server) handleTables(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, false, false)
	if !ok {
		return
	}
	schema := r.URL.Query().Get("schema")
	if schema == "" {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "缺少 schema 参数")
		return
	}
	ctx := r.Context()
	if err := s.checkSchemaAllowed(ctx, a, schema); err != nil {
		if err == errSchemaNotFound {
			writeErr(w, r, http.StatusNotFound, "schema_not_found", "模式不存在或未开放访问，请刷新后重试")
			return
		}
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "meta")
		return
	}
	tables, err := a.dialect.ListTables(ctx, a.db, schema)
	if err != nil {
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "meta")
		return
	}
	labels, err := s.loadLabelMap(ctx, a.ds.ID)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	out := make([]map[string]any, 0, len(tables))
	for _, t := range tables {
		if !a.isAdmin {
			if a.scopes == nil {
				continue
			}
			if _, _, ok := a.scopes.TablePermission(schema, t.Name); !ok {
				continue
			}
		}
		if q != "" {
			label := labels[labelKey(schema, t.Name, "")]
			dn := displayName(label, t.Comment, t.Name)
			if !strings.Contains(strings.ToLower(t.Name), q) && !strings.Contains(strings.ToLower(dn), q) {
				continue
			}
		}
		pk, err := a.dialect.PrimaryKey(ctx, a.db, schema, t.Name)
		if err != nil || pk == nil {
			pk = []string{}
		}
		label := labels[labelKey(schema, t.Name, "")]
		dn := displayName(label, t.Comment, t.Name)
		out = append(out, map[string]any{
			"schema": schema, "name": t.Name, "type": t.Type, "comment": t.Comment, "columns": t.Columns,
			"primary_key": pk, "label": label, "display_name": dn,
		})
	}
	writeData(w, map[string]any{"items": out})
}

// handleSearchTables searches table names across every datasource visible to the current user.
// It powers the single search box at the top of the sidebar.
func (s *Server) handleSearchTables(w http.ResponseWriter, r *http.Request) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	if q == "" {
		writeData(w, map[string]any{"items": []any{}})
		return
	}
	ctx := r.Context()
	u := userFrom(r)
	list, err := s.visibleDatasources(ctx, u)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "查询数据源失败")
		return
	}
	const maxResults = 100
	items := make([]map[string]any, 0)
	for _, d := range list {
		if len(items) >= maxResults {
			break
		}
		cc, err := s.cfgForDS(d.Datasource)
		if err != nil {
			continue
		}
		db, dl, err := s.dbm.Get(d.ID, cc)
		if err != nil {
			continue
		}
		labels, _ := s.loadLabelMap(ctx, d.ID)
		qctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		schemas, err := dl.ListSchemas(qctx, db)
		if err != nil {
			cancel()
			continue
		}
		for _, sc := range dbx.FilterSchemas(dl.Caps(), schemas, d.Options) {
			if u.Role != "admin" && d.Scopes != nil && !d.Scopes.CanAccessSchema(sc.Name) {
				continue
			}
			tables, err := dl.ListTables(qctx, db, sc.Name)
			if err != nil {
				continue
			}
			for _, t := range tables {
				if u.Role != "admin" && d.Scopes != nil {
					if _, _, ok := d.Scopes.TablePermission(sc.Name, t.Name); !ok {
						continue
					}
				}
				label := labels[labelKey(sc.Name, t.Name, "")]
				dn := displayName(label, t.Comment, t.Name)
				if !strings.Contains(strings.ToLower(t.Name), q) && !strings.Contains(strings.ToLower(dn), q) {
					continue
				}
				items = append(items, map[string]any{
					"ds_id": d.ID, "ds_name": d.Name,
					"schema": sc.Name, "schema_display_name": displayName("", sc.Comment, sc.Name),
					"name": t.Name, "display_name": dn,
				})
				if len(items) >= maxResults {
					break
				}
			}
			if len(items) >= maxResults {
				break
			}
		}
		cancel()
	}
	writeData(w, map[string]any{"items": items})
}

func (s *Server) handleColumns(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, false, false)
	if !ok {
		return
	}
	schema, table := pathParam(r, "schema"), pathParam(r, "table")
	meta, ae := s.loadTableMeta(r.Context(), a, schema, table)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	writeData(w, map[string]any{
		"items": meta.Columns, "primary_key": meta.PK, "editable": meta.Editable,
		"can_export": a.canExport, "table_display_name": displayName(meta.TableLabel, "", table),
	})
}

// ---------- Query validation helpers ----------

func allowedOps(kind string) map[string]bool {
	switch kind {
	case "number":
		return map[string]bool{"eq": true, "ne": true, "gt": true, "gte": true, "lt": true, "lte": true, "between": true, "is_null": true, "not_null": true}
	case "date", "datetime":
		return map[string]bool{"eq": true, "ne": true, "before": true, "after": true, "gt": true, "lt": true, "gte": true, "lte": true, "between": true, "is_null": true, "not_null": true}
	case "bool":
		return map[string]bool{"eq": true, "ne": true, "is_null": true, "not_null": true}
	case "binary":
		return map[string]bool{}
	case "json":
		return map[string]bool{"starts_with": true, "ends_with": true, "contains": true, "not_contains": true, "eq": true, "ne": true, "is_null": true, "not_null": true}
	default:
		return map[string]bool{"starts_with": true, "ends_with": true, "contains": true, "not_contains": true, "eq": true, "ne": true, "is_null": true, "not_null": true}
	}
}

type filterValidationError struct {
	Row     int
	Message string
}

func (e *filterValidationError) Error() string {
	return fmt.Sprintf("第 %d 行：%s", e.Row, e.Message)
}

// prepareFilters validates filters against column metadata and converts values.
func (s *Server) prepareFilters(meta *tableMeta, filters []dbx.Filter, loc *time.Location) ([]dbx.Filter, *apiErr) {
	if len(filters) > 20 {
		return nil, &apiErr{http.StatusBadRequest, "filter_invalid", "筛选条件最多 20 个", nil}
	}
	out := make([]dbx.Filter, 0, len(filters))
	for i, f := range filters {
		row := i + 1
		col, ok := meta.ByName[f.Column]
		if !ok {
			return nil, &apiErr{http.StatusBadRequest, "filter_invalid", fmt.Sprintf("第 %d 行：字段不存在或已隐藏", row), nil}
		}
		if col.Masked {
			return nil, &apiErr{http.StatusBadRequest, "filter_invalid", fmt.Sprintf("第 %d 行：'%s' 是受保护字段，不能用于筛选", row, col.DisplayName), nil}
		}
		if !allowedOps(col.Kind)[f.Op] {
			return nil, &apiErr{http.StatusBadRequest, "filter_invalid", fmt.Sprintf("第 %d 行：'%s' 不支持该筛选条件", row, col.DisplayName), nil}
		}
		nf := dbx.Filter{Column: f.Column, Op: f.Op}
		if f.Op != "is_null" && f.Op != "not_null" {
			v, err := dbx.ParseFilterArg(col, f.Op, f.Value, loc)
			if err != nil {
				return nil, &apiErr{http.StatusBadRequest, "filter_invalid", fmt.Sprintf("第 %d 行：'%s' %s", row, col.DisplayName, err.Error()), nil}
			}
			nf.Value = v
			if f.Op == "between" {
				v2, err := dbx.ParseFilterArg(col, f.Op, f.Value2, loc)
				if err != nil {
					return nil, &apiErr{http.StatusBadRequest, "filter_invalid", fmt.Sprintf("第 %d 行：'%s' 的结束值%s", row, col.DisplayName, err.Error()), nil}
				}
				nf.Value2 = v2
			}
		}
		out = append(out, nf)
	}
	return out, nil
}

func prepareSorts(meta *tableMeta, sorts []dbx.Sort) ([]dbx.Sort, *apiErr) {
	if len(sorts) > 8 {
		return nil, &apiErr{http.StatusBadRequest, "sort_invalid", "排序字段最多 8 个", nil}
	}
	out := make([]dbx.Sort, 0, len(sorts))
	seen := map[string]bool{}
	for _, srt := range sorts {
		col, ok := meta.ByName[srt.Column]
		if !ok {
			return nil, &apiErr{http.StatusBadRequest, "sort_invalid", "排序字段不存在或已隐藏", nil}
		}
		if col.Masked {
			return nil, &apiErr{http.StatusBadRequest, "sort_invalid", fmt.Sprintf("'%s' 是受保护字段，不能用于排序", col.DisplayName), nil}
		}
		if seen[srt.Column] {
			continue
		}
		seen[srt.Column] = true
		dir := strings.ToLower(srt.Dir)
		if dir != "desc" {
			dir = "asc"
		}
		out = append(out, dbx.Sort{Column: srt.Column, Dir: dir})
	}
	return out, nil
}

// ---------- Query ----------

type queryRequest struct {
	Page          int          `json:"page"`
	PageSize      int          `json:"page_size"`
	Sorts         []dbx.Sort   `json:"sorts"`
	Filters       []dbx.Filter `json:"filters"`
	RowLimit      int          `json:"row_limit"`
	NoDefaultSort bool         `json:"no_default_sort"`
}

type queryPlan struct {
	meta           *tableMeta
	filters        []dbx.Filter // converted
	rawFilters     []dbx.Filter // as sent (for last_filters storage)
	sorts          []dbx.Sort
	page           int
	pageSize       int
	limit          int
	offset         int
	warnings       []string
	defaultSort    bool
	defaultSortBad bool
}

func (s *Server) planQuery(ctx context.Context, a *access, req *queryRequest, meta *tableMeta) (*queryPlan, *apiErr) {
	plan := &queryPlan{meta: meta, rawFilters: req.Filters, warnings: []string{}}
	if req.Page < 1 {
		req.Page = 1
	}
	if req.PageSize <= 0 {
		req.PageSize = 50
	}
	if req.PageSize > s.cfg.MaxPageSize {
		req.PageSize = s.cfg.MaxPageSize
	}
	filters, ae := s.prepareFilters(meta, req.Filters, s.loc)
	if ae != nil {
		return nil, ae
	}
	plan.filters = filters
	sorts := append([]dbx.Sort(nil), req.Sorts...)
	if len(sorts) == 0 && !req.NoDefaultSort {
		if pref, err := s.store.GetPref(ctx, a.user.ID, a.ds.ID, meta.SchemaName, meta.TableName); err == nil && pref != nil && pref.DefaultSortColumn != "" {
			col, ok := meta.ByName[pref.DefaultSortColumn]
			if ok && !col.Masked {
				dir := pref.DefaultSortDir
				if dir != "desc" {
					dir = "asc"
				}
				sorts = []dbx.Sort{{Column: pref.DefaultSortColumn, Dir: dir}}
				plan.defaultSort = true
			} else {
				plan.defaultSortBad = true
				plan.warnings = append(plan.warnings, "默认排序字段已失效，已回退为自然顺序")
			}
		}
	}
	prepared, ae := prepareSorts(meta, sorts)
	if ae != nil {
		return nil, ae
	}
	plan.sorts = prepared
	plan.page = req.Page
	plan.pageSize = req.PageSize
	plan.offset = (req.Page - 1) * req.PageSize
	limit := req.PageSize
	if req.RowLimit > 0 {
		remaining := req.RowLimit - plan.offset
		if remaining < 0 {
			remaining = 0
		}
		if limit > remaining {
			limit = remaining
		}
	}
	plan.limit = limit
	return plan, nil
}

func (s *Server) handleQuery(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, false, false)
	if !ok {
		return
	}
	var req queryRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	schema, table := pathParam(r, "schema"), pathParam(r, "table")
	ctx := r.Context()
	meta, ae := s.loadTableMeta(ctx, a, schema, table)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	plan, ae := s.planQuery(ctx, a, &req, meta)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	key := a.user.ID + "|" + a.ds.ID
	if !s.inflight.tryAcquire(key) {
		writeErr(w, r, http.StatusConflict, "query_busy", "请等待当前查询完成")
		return
	}
	defer s.inflight.release(key)

	cols := make([]string, len(meta.Columns))
	for i, c := range meta.Columns {
		cols[i] = c.Name
	}
	pq := dbx.PageQuery{Schema: schema, Table: table, Columns: cols, Filters: plan.filters, Sorts: plan.sorts, Limit: plan.limit, Offset: plan.offset}
	sqlStr, args := a.dialect.BuildPageQuery(pq)

	rowsOut := make([]map[string]any, 0)
	if plan.limit > 0 {
		qctx, cancel := context.WithTimeout(ctx, time.Duration(s.cfg.QueryTimeoutSeconds)*time.Second)
		defer cancel()
		rows, err := a.db.QueryContext(qctx, sqlStr, args...)
		if err != nil {
			dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "query")
			return
		}
		rowVals := make([]any, len(meta.Columns))
		ptrs := make([]any, len(meta.Columns))
		for i := range rowVals {
			ptrs[i] = &rowVals[i]
		}
		for rows.Next() {
			if err := rows.Scan(ptrs...); err != nil {
				rows.Close()
				dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "query")
				return
			}
			row := make(map[string]any, len(meta.Columns))
			for i, c := range meta.Columns {
				row[c.Name] = dbx.FormatValue(c, rowVals[i], s.loc, s.cfg.MaskKeepPrefix, s.cfg.MaskKeepSuffix)
			}
			rowsOut = append(rowsOut, row)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "query")
			return
		}
		rows.Close()
	}

	hasMore := len(rowsOut) == plan.limit && plan.limit == plan.pageSize
	if req.RowLimit > 0 {
		hasMore = len(rowsOut) == plan.limit && plan.offset+len(rowsOut) < req.RowLimit && len(rowsOut) > 0
	}
	if req.RowLimit > 0 && plan.limit == 0 {
		hasMore = false
	}

	// Remember the last non-empty filter set (FR-BROWSE-21); never overwrite with empty.
	if len(plan.rawFilters) > 0 {
		if b, err := json.Marshal(plan.rawFilters); err == nil {
			_ = s.store.SaveLastFilters(ctx, a.user.ID, a.ds.ID, schema, table, string(b))
		}
	}
	writeData(w, map[string]any{
		"columns": meta.Columns, "rows": rowsOut, "page": plan.page, "page_size": plan.pageSize,
		"offset": plan.offset, "has_more": hasMore, "sorts": plan.sorts, "filters": plan.rawFilters,
		"warnings": plan.warnings, "default_sort_applied": plan.defaultSort, "default_sort_invalid": plan.defaultSortBad,
		"editable": meta.Editable, "primary_key": meta.PK,
	})
}

func (s *Server) handleCount(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, false, false)
	if !ok {
		return
	}
	var req struct {
		Filters []dbx.Filter `json:"filters"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	schema, table := pathParam(r, "schema"), pathParam(r, "table")
	ctx := r.Context()
	meta, ae := s.loadTableMeta(ctx, a, schema, table)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	filters, ae := s.prepareFilters(meta, req.Filters, s.loc)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	rawKey, _ := json.Marshal(req.Filters)
	key := a.user.ID + "|" + a.ds.ID + "|" + schema + "|" + table + "|" + string(rawKey)
	if n, ok := s.counts.get(key); ok {
		writeData(w, map[string]any{"count": n, "cached": true})
		return
	}
	// 精确计数是轻量只读查询且独立缓存，不占用“同一用户/数据源 1 个在途查询”的名额，
	// 否则前端在切换筛选时并行发起的 query + count 会互相触发 query_busy。
	sqlStr, args := a.dialect.BuildCountQuery(dbx.TableRef{Schema: schema, Table: table}, filters)
	qctx, cancel := context.WithTimeout(ctx, time.Duration(s.cfg.QueryTimeoutSeconds)*time.Second)
	defer cancel()
	var n int64
	if err := a.db.QueryRowContext(qctx, sqlStr, args...).Scan(&n); err != nil {
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "count")
		return
	}
	s.counts.set(key, n)
	writeData(w, map[string]any{"count": n, "cached": false})
}
