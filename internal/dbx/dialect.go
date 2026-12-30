package dbx

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
)

// Dialect abstracts all database-specific SQL and metadata differences.
type Dialect interface {
	Driver() string
	Caps() Caps
	Placeholder(idx int) string // idx starts at 1
	QuoteIdentifier(id string) string
	BuildPageQuery(q PageQuery) (string, []any)
	BuildCountQuery(tbl TableRef, filters []Filter) (string, []any)
	BuildUpdate(tbl TableRef, pk map[string]any, changes map[string]any, original map[string]any) (string, []any)
	BuildDelete(tbl TableRef, pk map[string]any) (string, []any)
	ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error)
	ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error)
	ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error)
	PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error)
}

// base provides shared SQL building on top of placeholder/quote/pagination hooks.
type base struct {
	d Dialect
}

func (b *base) Placeholder(idx int) string { return "?" }

func (b *base) BuildPageQuery(q PageQuery) (string, []any) { return buildPageQuery(b.d, q) }
func (b *base) BuildCountQuery(tbl TableRef, filters []Filter) (string, []any) {
	return buildCountQuery(b.d, tbl, filters)
}
func (b *base) BuildUpdate(tbl TableRef, pk map[string]any, changes map[string]any, original map[string]any) (string, []any) {
	return buildUpdate(b.d, tbl, pk, changes, original)
}
func (b *base) BuildDelete(tbl TableRef, pk map[string]any) (string, []any) {
	return buildDelete(b.d, tbl, pk)
}

func qualified(d Dialect, ref TableRef) string {
	if ref.Schema != "" {
		return d.QuoteIdentifier(ref.Schema) + "." + d.QuoteIdentifier(ref.Table)
	}
	return d.QuoteIdentifier(ref.Table)
}

func quotedColumns(d Dialect, cols []string) string {
	if len(cols) == 0 {
		return "*"
	}
	out := make([]string, len(cols))
	for i, c := range cols {
		out[i] = d.QuoteIdentifier(c)
	}
	return strings.Join(out, ", ")
}

func buildWhere(d Dialect, filters []Filter) (string, []any) {
	if len(filters) == 0 {
		return "", nil
	}
	var conds []string
	var args []any
	idx := 1
	for _, f := range filters {
		col := d.QuoteIdentifier(f.Column)
		switch f.Op {
		case "is_null":
			conds = append(conds, col+" IS NULL")
		case "not_null":
			conds = append(conds, col+" IS NOT NULL")
		case "starts_with", "ends_with", "contains", "not_contains":
			s, _ := f.Value.(string)
			esc := EscapeLike(s)
			var pat string
			switch f.Op {
			case "starts_with":
				pat = esc + "%"
			case "ends_with":
				pat = "%" + esc
			case "contains":
				pat = "%" + esc + "%"
			case "not_contains":
				pat = "%" + esc + "%"
			}
			op := "LIKE"
			if f.Op == "not_contains" {
				op = "NOT LIKE"
			}
			conds = append(conds, fmt.Sprintf("%s %s %s ESCAPE '\\'", col, op, d.Placeholder(idx)))
			args = append(args, pat)
			idx++
		case "eq", "ne", "gt", "gte", "lt", "lte", "before", "after":
			op := map[string]string{"eq": "=", "ne": "<>", "gt": ">", "gte": ">=", "lt": "<", "lte": "<=", "before": "<", "after": ">"}[f.Op]
			conds = append(conds, fmt.Sprintf("%s %s %s", col, op, d.Placeholder(idx)))
			args = append(args, f.Value)
			idx++
		case "between":
			conds = append(conds, fmt.Sprintf("%s BETWEEN %s AND %s", col, d.Placeholder(idx), d.Placeholder(idx+1)))
			args = append(args, f.Value, f.Value2)
			idx += 2
		}
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

func orderByClause(d Dialect, sorts []Sort, defaultOrder string) string {
	if len(sorts) == 0 {
		if defaultOrder != "" {
			return " ORDER BY " + defaultOrder
		}
		return ""
	}
	parts := make([]string, 0, len(sorts))
	for _, s := range sorts {
		dir := "ASC"
		if strings.EqualFold(s.Dir, "desc") {
			dir = "DESC"
		}
		parts = append(parts, d.QuoteIdentifier(s.Column)+" "+dir)
	}
	return " ORDER BY " + strings.Join(parts, ", ")
}

func buildPageQuery(d Dialect, q PageQuery) (string, []any) {
	cols := quotedColumns(d, q.Columns)
	from := " FROM " + qualified(d, TableRef{Schema: q.Schema, Table: q.Table})
	where, args := buildWhere(d, q.Filters)
	mode := d.Caps().Pagination
	limit := q.Limit
	if limit < 0 {
		limit = 0
	}
	offset := q.Offset
	if offset < 0 {
		offset = 0
	}
	switch mode {
	case "rownum": // Oracle 11g
		innerOrder := orderByClause(d, q.Sorts, "")
		innerCols := cols
		if len(q.Columns) == 0 {
			innerCols = "*"
		}
		end := offset + limit
		sqlStr := fmt.Sprintf(`SELECT %s FROM (SELECT %s, ROWNUM AS "__ds_rn" FROM (SELECT %s%s%s%s) "__ds_src" WHERE ROWNUM <= %d) "__ds_outer" WHERE "__ds_rn" > %d`,
			cols, innerCols, cols, from, where, innerOrder, end, offset)
		return sqlStr, args
	case "rownumber": // SQL Server 2005-2008
		order := orderByClause(d, q.Sorts, "(SELECT NULL)")
		end := offset + limit
		sqlStr := fmt.Sprintf(`SELECT %s FROM (SELECT %s, ROW_NUMBER() OVER (%s) AS [__ds_rn]%s%s) AS [__ds_t] WHERE [__ds_rn] > %d AND [__ds_rn] <= %d`,
			cols, cols, strings.TrimPrefix(order, " ORDER BY "), from, where, offset, end)
		return sqlStr, args
	case "offset_fetch": // Oracle 12c+ / SQL Server 2012+
		defOrder := ""
		if d.Driver() == "sqlserver" {
			defOrder = "(SELECT NULL)"
		}
		order := orderByClause(d, q.Sorts, defOrder)
		sqlStr := fmt.Sprintf("SELECT %s%s%s%s OFFSET %d ROWS FETCH NEXT %d ROWS ONLY", cols, from, where, order, offset, limit)
		return sqlStr, args
	default: // limit_offset (MySQL, Doris, PostgreSQL, Vastbase, DM, ClickHouse)
		order := orderByClause(d, q.Sorts, "")
		sqlStr := fmt.Sprintf("SELECT %s%s%s%s LIMIT %d OFFSET %d", cols, from, where, order, limit, offset)
		return sqlStr, args
	}
}

func buildCountQuery(d Dialect, tbl TableRef, filters []Filter) (string, []any) {
	where, args := buildWhere(d, filters)
	return "SELECT COUNT(*)" + " FROM " + qualified(d, tbl) + where, args
}

func buildUpdate(d Dialect, tbl TableRef, pk map[string]any, changes map[string]any, original map[string]any) (string, []any) {
	setCols := sortedKeys(changes)
	pkCols := sortedKeys(pk)
	var args []any
	var sets []string
	idx := 1
	for _, c := range setCols {
		sets = append(sets, fmt.Sprintf("%s = %s", d.QuoteIdentifier(c), d.Placeholder(idx)))
		args = append(args, changes[c])
		idx++
	}
	var conds []string
	for _, c := range pkCols {
		conds = append(conds, fmt.Sprintf("%s = %s", d.QuoteIdentifier(c), d.Placeholder(idx)))
		args = append(args, pk[c])
		idx++
	}
	// Optimistic lock: compare changed columns with their original values (FR-EDIT-09).
	for _, c := range setCols {
		if _, ok := original[c]; !ok {
			continue
		}
		if original[c] == nil {
			conds = append(conds, fmt.Sprintf("%s IS NULL", d.QuoteIdentifier(c)))
		} else {
			conds = append(conds, fmt.Sprintf("%s = %s", d.QuoteIdentifier(c), d.Placeholder(idx)))
			args = append(args, original[c])
			idx++
		}
	}
	sqlStr := fmt.Sprintf("UPDATE %s SET %s WHERE %s", qualified(d, tbl), strings.Join(sets, ", "), strings.Join(conds, " AND "))
	return sqlStr, args
}

func buildDelete(d Dialect, tbl TableRef, pk map[string]any) (string, []any) {
	pkCols := sortedKeys(pk)
	var conds []string
	var args []any
	for i, c := range pkCols {
		conds = append(conds, fmt.Sprintf("%s = %s", d.QuoteIdentifier(c), d.Placeholder(i+1)))
		args = append(args, pk[c])
	}
	return fmt.Sprintf("DELETE FROM %s WHERE %s", qualified(d, tbl), strings.Join(conds, " AND ")), args
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// ---------- Metadata scan helpers ----------

func ns(ns sql.NullString) string {
	if ns.Valid {
		return ns.String
	}
	return ""
}

func n64(n sql.NullInt64) int {
	if n.Valid {
		return int(n.Int64)
	}
	return 0
}

func buildColumn(name, dataType, comment string, nullable bool, length, precision, scale int, autoInc, computed bool) Column {
	dt := strings.TrimSpace(dataType)
	kind := MapKind(dt)
	col := Column{
		Name:          name,
		DataType:      dt,
		Kind:          kind,
		Nullable:      nullable,
		Length:        length,
		Precision:     precision,
		Scale:         scale,
		AutoIncrement: autoInc,
		Computed:      computed,
		Comment:       strings.TrimSpace(comment),
		HasTZ:         IsTZType(dt),
	}
	if kind == "datetime" && strings.HasPrefix(strings.ToLower(dt), "date") && !strings.Contains(strings.ToLower(dt), "datetime") {
		col.HasTZ = false
	}
	return col
}

func isSystemSchema(name string, sys []string) bool {
	low := strings.ToLower(name)
	for _, s := range sys {
		if low == strings.ToLower(s) {
			return true
		}
	}
	if strings.HasPrefix(low, "pg_toast") || strings.HasPrefix(low, "pg_temp_") || strings.HasPrefix(low, "pg_toast_temp_") {
		return true
	}
	return false
}

// FilterSchemas removes system schemas unless the user configured include/exclude.
func FilterSchemas(caps Caps, schemas []Schema, opts map[string]any) []Schema {
	include := optStringList(opts, "include_schemas")
	exclude := optStringList(opts, "exclude_schemas")
	includeSet := map[string]bool{}
	for _, s := range include {
		includeSet[strings.ToLower(s)] = true
	}
	excludeSet := map[string]bool{}
	for _, s := range exclude {
		excludeSet[strings.ToLower(s)] = true
	}
	out := make([]Schema, 0, len(schemas))
	for _, s := range schemas {
		low := strings.ToLower(s.Name)
		if includeSet[low] {
			out = append(out, s)
			continue
		}
		if excludeSet[low] {
			continue
		}
		if isSystemSchema(s.Name, caps.SystemSchemas) {
			continue
		}
		out = append(out, s)
	}
	return out
}

func optStringList(opts map[string]any, key string) []string {
	if opts == nil {
		return nil
	}
	v, ok := opts[key]
	if !ok || v == nil {
		return nil
	}
	switch x := v.(type) {
	case string:
		var out []string
		for _, p := range strings.Split(x, ",") {
			if p = strings.TrimSpace(p); p != "" {
				out = append(out, p)
			}
		}
		return out
	case []any:
		var out []string
		for _, it := range x {
			if s, ok := it.(string); ok && strings.TrimSpace(s) != "" {
				out = append(out, strings.TrimSpace(s))
			}
		}
		return out
	case []string:
		return x
	}
	return nil
}

func optString(opts map[string]any, key, def string) string {
	if opts == nil {
		return def
	}
	if v, ok := opts[key]; ok {
		if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
	}
	return def
}
