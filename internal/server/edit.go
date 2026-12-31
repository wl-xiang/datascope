package server

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"time"

	"datascope/internal/dbx"
	"datascope/internal/errmap"
	"datascope/internal/store"
)

type editUpdate struct {
	Index    int            `json:"index"`
	RowIndex int            `json:"row_index"`
	PK       map[string]any `json:"pk"`
	Changes  map[string]any `json:"changes"`
	Original map[string]any `json:"original"`
}

type editDelete struct {
	Index    int            `json:"index"`
	RowIndex int            `json:"row_index"`
	PK       map[string]any `json:"pk"`
}

type editRequest struct {
	Updates []editUpdate `json:"updates"`
	Deletes []editDelete `json:"deletes"`
}

type editIssue struct {
	Kind     string `json:"kind"`
	Index    int    `json:"index"`
	RowIndex int    `json:"row_index"`
	Column   string `json:"column,omitempty"`
	Code     string `json:"code"`
	Message  string `json:"message"`
}

type editResult struct {
	Kind     string `json:"kind"`
	Index    int    `json:"index"`
	RowIndex int    `json:"row_index"`
	Status   string `json:"status"` // ok | failed | rolled_back
	Code     string `json:"code,omitempty"`
	Message  string `json:"message,omitempty"`
}

func rawToDisplay(v any) string {
	if v == nil {
		return "NULL"
	}
	switch x := v.(type) {
	case string:
		return x
	default:
		b, _ := json.Marshal(x)
		return string(b)
	}
}

func (s *Server) handleEditRows(w http.ResponseWriter, r *http.Request) {
	a, ok := s.resolveData(w, r, true, false)
	if !ok {
		return
	}
	if a.ds.ReadOnly {
		writeErr(w, r, http.StatusForbidden, "datasource_readonly", "该数据源已设置为只读，禁止编辑")
		return
	}
	if !a.dialect.Caps().SupportsWrite {
		writeErr(w, r, http.StatusForbidden, "write_unsupported", "该数据库类型暂不支持在线编辑")
		return
	}
	schema, table := pathParam(r, "schema"), pathParam(r, "table")
	ctx := r.Context()
	meta, ae := s.loadTableMeta(ctx, a, schema, table)
	if ae != nil {
		writeAPIErr(w, r, ae)
		return
	}
	if len(meta.PK) == 0 {
		writeErr(w, r, http.StatusForbidden, "no_primary_key", "该表没有主键，不支持编辑（只读）")
		return
	}
	if !meta.Editable {
		writeErr(w, r, http.StatusForbidden, "read_only_table", "当前数据表为只读，无法编辑")
		return
	}
	var req editRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "请求格式无效")
		return
	}
	if len(req.Updates) == 0 && len(req.Deletes) == 0 {
		writeErr(w, r, http.StatusBadRequest, "bad_request", "没有需要提交的修改")
		return
	}
	if len(req.Deletes) > s.cfg.BatchDeleteMaxRows {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", fmt.Sprintf("单批最多删除 %d 行", s.cfg.BatchDeleteMaxRows))
		return
	}
	cellCount := 0
	for _, u := range req.Updates {
		cellCount += len(u.Changes)
	}
	if cellCount > s.cfg.BatchEditMaxCells {
		writeErr(w, r, http.StatusBadRequest, "validation_failed", fmt.Sprintf("单批最多修改 %d 个单元格", s.cfg.BatchEditMaxCells))
		return
	}

	rules, err := s.store.ListRules(ctx, a.ds.ID)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误")
		return
	}
	rs := dbx.RuleSet(rules)

	var issues []editIssue
	type preparedUpdate struct {
		req      editUpdate
		pkArgs   map[string]any
		changes  map[string]any
		original map[string]any
		protected map[string]bool
	}
	type preparedDelete struct {
		req    editDelete
		pkArgs map[string]any
	}
	var updates []preparedUpdate
	var deletes []preparedDelete

	parsePK := func(kind string, idx, rowIdx int, pk map[string]any) (map[string]any, bool) {
		okAll := true
		args := map[string]any{}
		for _, k := range meta.PK {
			col := meta.ByName[k]
			raw, exists := pk[k]
			if !exists || raw == nil {
				issues = append(issues, editIssue{Kind: kind, Index: idx, RowIndex: rowIdx, Column: k, Code: "pk_missing", Message: fmt.Sprintf("缺少主键字段 '%s'", col.DisplayName)})
				okAll = false
				continue
			}
			val, err := dbx.ParseEditValue(col, raw, s.loc)
			if err != nil {
				issues = append(issues, editIssue{Kind: kind, Index: idx, RowIndex: rowIdx, Column: k, Code: "pk_invalid", Message: fmt.Sprintf("主键 '%s' 无效：%s", col.DisplayName, err.Error())})
				okAll = false
				continue
			}
			args[k] = val
		}
		for k := range pk {
			if !meta.PKSet[k] {
				issues = append(issues, editIssue{Kind: kind, Index: idx, RowIndex: rowIdx, Column: k, Code: "pk_invalid", Message: fmt.Sprintf("未知的主键字段 '%s'", k)})
				okAll = false
			}
		}
		return args, okAll
	}

	for i, u := range req.Updates {
		label := i + 1
		if len(u.Changes) == 0 {
			issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Code: "empty_changes", Message: fmt.Sprintf("第 %d 项修改没有任何字段变更", label)})
			continue
		}
		pkArgs, pkOK := parsePK("update", i, u.RowIndex, u.PK)
		pu := preparedUpdate{req: u, pkArgs: pkArgs, changes: map[string]any{}, original: map[string]any{}, protected: map[string]bool{}}
		for _, colName := range sortedMapKeys(u.Changes) {
			col, exists := meta.ByName[colName]
			if !exists {
				issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Column: colName, Code: "column_not_found", Message: fmt.Sprintf("第 %d 项修改：字段不存在或不可见", label)})
				continue
			}
			hidden, masked := rs.Protection(schema, table, colName)
			if (hidden || masked) && !a.isAdmin {
				issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Column: colName, Code: "protected_column", Message: fmt.Sprintf("第 %d 项修改：'%s' 是敏感列，不可修改", label, col.DisplayName)})
				continue
			}
			pu.protected[colName] = hidden || masked
			if col.Masked || col.Computed || col.Kind == "binary" || col.AutoIncrement {
				issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Column: colName, Code: "column_readonly", Message: fmt.Sprintf("第 %d 项修改：'%s' 不可编辑", label, col.DisplayName)})
				continue
			}
			newVal, err := dbx.ParseEditValue(col, u.Changes[colName], s.loc)
			if err != nil {
				issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Column: colName, Code: "value_invalid", Message: fmt.Sprintf("第 %d 项修改：'%s' %s", label, col.DisplayName, err.Error())})
				continue
			}
			origRaw, hasOrig := u.Original[colName]
			if !hasOrig {
				issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Column: colName, Code: "original_missing", Message: fmt.Sprintf("第 %d 项修改：缺少 '%s' 的原始值，请刷新后重试", label, col.DisplayName)})
				continue
			}
			var origVal any
			if origRaw != nil {
				ov, err := dbx.ParseEditValue(col, origRaw, s.loc)
				if err != nil {
					issues = append(issues, editIssue{Kind: "update", Index: i, RowIndex: u.RowIndex, Column: colName, Code: "original_invalid", Message: fmt.Sprintf("第 %d 项修改：'%s' 的原始值无效，请刷新后重试", label, col.DisplayName)})
					continue
				}
				origVal = ov
			}
			pu.changes[colName] = newVal
			pu.original[colName] = origVal
		}
		if !pkOK {
			continue
		}
		updates = append(updates, pu)
	}
	for i, d := range req.Deletes {
		label := i + 1
		pkArgs, pkOK := parsePK("delete", i, d.RowIndex, d.PK)
		if !pkOK {
			continue
		}
		deletes = append(deletes, preparedDelete{req: d, pkArgs: pkArgs})
		_ = label
	}
	if len(issues) > 0 {
		// If only per-item issues existed, updates/deletes still contain partially valid items; reject whole request with all issues.
		writeErrDetails(w, r, http.StatusBadRequest, "validation_failed", "提交内容校验未通过，请修正后重试", issues)
		return
	}
	// If some items had issues above we already returned; but partial items that were appended before issues?
	if len(updates) != len(req.Updates) || len(deletes) != len(req.Deletes) {
		writeErrDetails(w, r, http.StatusBadRequest, "validation_failed", "提交内容校验未通过，请修正后重试", issues)
		return
	}

	tbl := dbx.TableRef{Schema: schema, Table: table}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "edit")
		return
	}
	tctx, cancel := context.WithTimeout(ctx, time.Duration(s.cfg.QueryTimeoutSeconds)*time.Second)
	defer cancel()
	results := make([]editResult, 0, len(updates)+len(deletes))
	for i, u := range updates {
		sqlStr, args := a.dialect.BuildUpdate(tbl, u.pkArgs, u.changes, u.original)
		res, err := tx.ExecContext(tctx, sqlStr, args...)
		if err != nil {
			_ = tx.Rollback()
			slog.Error("update exec failed", "module", "edit", "error", errmap.Sanitize(err.Error()))
			mapped := errmap.Map(err, s.cfg.QueryTimeoutSeconds)
			if mapped.Code == "query_failed" {
				mapped.Message = "数据库更新失败，请检查字段类型、精度或约束条件"
			}
			msg := fmt.Sprintf("第 %d 项修改失败：%s", i+1, mapped.Message)
			for j := range results {
				if results[j].Status == "ok" {
					results[j].Status = "rolled_back"
				}
			}
			results = append(results, editResult{Kind: "update", Index: u.req.Index, RowIndex: u.req.RowIndex, Status: "failed", Code: mapped.Code, Message: msg})
			writeErrDetails(w, r, http.StatusConflict, mapped.Code, msg+"（本次提交已整体回滚，未产生任何变更）", results)
			return
		}
		affected, _ := res.RowsAffected()
		if affected == 0 {
			rollbackWithErrf := func(kind string, idx, rowIdx int, code, msg string) {
				_ = tx.Rollback()
				for j := range results {
					if results[j].Status == "ok" {
						results[j].Status = "rolled_back"
					}
				}
				results = append(results, editResult{Kind: kind, Index: idx, RowIndex: rowIdx, Status: "failed", Code: code, Message: msg})
				writeErrDetails(w, r, http.StatusConflict, code, msg+"（本次提交已整体回滚，未产生任何变更）", results)
			}
			rollbackWithErrf("update", u.req.Index, u.req.RowIndex, "edit_conflict", fmt.Sprintf("第 %d 项修改失败：该行已被他人修改，请刷新后重试", i+1))
			return
		}
		results = append(results, editResult{Kind: "update", Index: u.req.Index, RowIndex: u.req.RowIndex, Status: "ok"})
	}
	for i, d := range deletes {
		sqlStr, args := a.dialect.BuildDelete(tbl, d.pkArgs)
		res, err := tx.ExecContext(tctx, sqlStr, args...)
		if err != nil {
			slog.Error("delete exec failed", "module", "edit", "error", errmap.Sanitize(err.Error()))
			mapped := errmap.Map(err, s.cfg.QueryTimeoutSeconds)
			if mapped.Code == "query_failed" {
				mapped.Message = "数据库删除失败，请检查关联约束或数据状态"
			}
			msg := fmt.Sprintf("第 %d 项删除失败：%s", i+1, mapped.Message)
			_ = tx.Rollback()
			for j := range results {
				if results[j].Status == "ok" {
					results[j].Status = "rolled_back"
				}
			}
			results = append(results, editResult{Kind: "delete", Index: d.req.Index, RowIndex: d.req.RowIndex, Status: "failed", Code: mapped.Code, Message: msg})
			writeErrDetails(w, r, http.StatusConflict, mapped.Code, msg+"（本次提交已整体回滚，未产生任何变更）", results)
			return
		}
		affected, _ := res.RowsAffected()
		if affected == 0 {
			_ = tx.Rollback()
			for j := range results {
				if results[j].Status == "ok" {
					results[j].Status = "rolled_back"
				}
			}
			msg := fmt.Sprintf("第 %d 项删除失败：该行已被他人删除或修改，请刷新后重试", i+1)
			results = append(results, editResult{Kind: "delete", Index: d.req.Index, RowIndex: d.req.RowIndex, Status: "failed", Code: "edit_conflict", Message: msg})
			writeErrDetails(w, r, http.StatusConflict, "edit_conflict", msg+"（本次提交已整体回滚，未产生任何变更）", results)
			return
		}
		results = append(results, editResult{Kind: "delete", Index: d.req.Index, RowIndex: d.req.RowIndex, Status: "ok"})
	}
	if err := tx.Commit(); err != nil {
		dbErrorToAPI(w, r, err, s.cfg.QueryTimeoutSeconds, "edit")
		return
	}
	cancel()

	// Audit successful changes: one entry per changed field / deleted row.
	for _, u := range updates {
		rowKey, _ := json.Marshal(u.req.PK)
		cols := sortedMapKeys(u.changes)
		for _, colName := range cols {
			col := meta.ByName[colName]
			oldV, newV := rawToDisplay(u.req.Original[colName]), rawToDisplay(u.req.Changes[colName])
			if u.protected[colName] {
				oldV, newV = "已修改", "已修改"
			}
			s.audit(r, store.AuditLog{
				Action: "data.update", DatasourceID: a.ds.ID, Datasource: a.ds.Name, SchemaName: schema, TableName: table,
				RowKey: string(rowKey), ColumnName: colName, OldValue: oldV, NewValue: newV, Status: "ok",
				Message: fmt.Sprintf("更新 '%s'", col.DisplayName),
			})
		}
	}
	for _, d := range deletes {
		rowKey, _ := json.Marshal(d.req.PK)
		s.audit(r, store.AuditLog{
			Action: "data.delete", DatasourceID: a.ds.ID, Datasource: a.ds.Name, SchemaName: schema, TableName: table,
			RowKey: string(rowKey), Status: "ok", Message: "删除行",
		})
	}
	// 数据发生变更后清空精确计数缓存，避免前端刷新仍拿到旧行数
	s.counts.clear()
	writeData(w, map[string]any{"applied_updates": len(updates), "applied_deletes": len(deletes), "results": results})
}

func sortedMapKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
