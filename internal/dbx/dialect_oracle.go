package dbx

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type oracleDialect struct {
	base
	caps      Caps
	compat11g bool
}

func newOracleDialect(opts map[string]any) Dialect {
	// 默认使用 11g ROWNUM 分页：该语法在 Oracle 11g / 12c / 19c 均通用，避免 11g 上误用 OFFSET/FETCH 报 ORA-00933。
	compat := optString(opts, "oracle_compat", "11g")
	pag := "offset_fetch"
	if strings.EqualFold(compat, "11g") {
		pag = "rownum"
	}
	caps := Caps{
		SupportsWrite: true,
		Pagination:    pag,
		DefaultPort:   1521,
		SystemSchemas: []string{"SYS", "SYSTEM", "OUTLN", "DBSNMP", "XDB", "CTXSYS", "MDSYS", "ORDSYS", "ORDDATA", "ORDPLUGINS", "WMSYS", "EXFSYS", "OLAPSYS", "FLOWS_FILES", "APEX_040000", "APEX_040200", "AUDSYS", "GSMADMIN_INTERNAL", "LBACSYS", "DVSYS", "OJVMSYS", "APPQOSSYS", "ORACLE_OCM", "XS$NULL", "DIP", "ANONYMOUS", "APEX_PUBLIC_USER", "FLOWS_FILES", "MDDATA", "SI_INFORMTN_SCHEMA", "SPATIAL_CSW_ADMIN_USR", "SPATIAL_WFS_ADMIN_USR"},
	}
	d := &oracleDialect{caps: caps, compat11g: pag == "rownum"}
	d.base.d = d
	return d
}

func (d *oracleDialect) Driver() string { return "oracle" }
func (d *oracleDialect) Caps() Caps     { return d.caps }
func (d *oracleDialect) Placeholder(idx int) string {
	return fmt.Sprintf(":%d", idx)
}
func (d *oracleDialect) QuoteIdentifier(id string) string {
	return `"` + strings.ReplaceAll(id, `"`, `""`) + `"`
}

var oracleBindRe = regexp.MustCompile(`:([0-9]+)`)

// oracleTimeBindPlaceholder 将 time.Time 参数包装为 TO_TIMESTAMP 字符串绑定。
// go-ora 默认把 time.Time 编码为 TIMESTAMP WITH TIME ZONE（Typ=181），Oracle 会用会话时区换算后与 DATE 列比较，
// 当 Go 时区含历史夏令时（如 1990 年 Asia/Shanghai 为 UTC+9）而会话为固定 +08:00 时会错位导致乐观锁误判冲突。
// 使用 TO_TIMESTAMP + 格式化字符串按纯墙上时间比较，对 DATE 和 TIMESTAMP 列均无时区偏差。
func wrapOracleTimeBinds(sqlStr string, args []any) (string, []any) {
	hasTime := false
	outArgs := append([]any(nil), args...)
	for i, a := range outArgs {
		if t, ok := a.(time.Time); ok {
			hasTime = true
			outArgs[i] = t.Format("2006-01-02 15:04:05")
		}
	}
	if !hasTime {
		return sqlStr, args
	}
	outSQL := oracleBindRe.ReplaceAllStringFunc(sqlStr, func(m string) string {
		idx, err := strconv.Atoi(m[1:])
		if err != nil || idx < 1 || idx > len(args) {
			return m
		}
		if _, ok := args[idx-1].(time.Time); ok {
			return "TO_TIMESTAMP(" + m + ", 'YYYY-MM-DD HH24:MI:SS')"
		}
		return m
	})
	return outSQL, outArgs
}

func (d *oracleDialect) BuildPageQuery(q PageQuery) (string, []any) {
	return wrapOracleTimeBinds(buildPageQuery(d, q))
}

func (d *oracleDialect) BuildCountQuery(tbl TableRef, filters []Filter) (string, []any) {
	return wrapOracleTimeBinds(buildCountQuery(d, tbl, filters))
}

func (d *oracleDialect) BuildUpdate(tbl TableRef, pk map[string]any, changes map[string]any, original map[string]any) (string, []any) {
	return wrapOracleTimeBinds(buildUpdate(d, tbl, pk, changes, original))
}

func (d *oracleDialect) BuildDelete(tbl TableRef, pk map[string]any) (string, []any) {
	return wrapOracleTimeBinds(buildDelete(d, tbl, pk))
}

func (d *oracleDialect) ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error) {
	rows, err := db.QueryContext(ctx, `SELECT username FROM all_users ORDER BY username`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Schema
	for rows.Next() {
		var s Schema
		if err := rows.Scan(&s.Name); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (d *oracleDialect) ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error) {
	// 注意：Oracle 中空字符串 '' 等价于 NULL，NVL(c.comments,'') 结果仍可能是 NULL，必须按 NullString 扫描。
	rows, err := db.QueryContext(ctx, `SELECT o.object_name, o.object_type, c.comments,
		(SELECT COUNT(*) FROM all_tab_columns tc WHERE tc.owner=o.owner AND tc.table_name=o.object_name)
		FROM all_objects o
		LEFT JOIN all_tab_comments c ON c.owner=o.owner AND c.table_name=o.object_name
		WHERE o.owner=:1 AND o.object_type IN ('TABLE','VIEW') AND o.object_name NOT LIKE 'BIN$%'
		ORDER BY o.object_name`, schema)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Table
	for rows.Next() {
		var t Table
		var ttype string
		var comment sql.NullString
		var cnt int
		if err := rows.Scan(&t.Name, &ttype, &comment, &cnt); err != nil {
			return nil, err
		}
		t.Schema = schema
		t.Type = normalizeTableType(ttype)
		t.Comment = strings.TrimSpace(comment.String)
		t.Columns = cnt
		out = append(out, t)
	}
	return out, rows.Err()
}

func (d *oracleDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	// data_default 在 Oracle 中是 LONG 类型，不能对其使用 NVL（可能报 ORA-00932）；comments 直接原样读取按 NullString 处理。
	rows, err := db.QueryContext(ctx, `SELECT c.column_name, c.data_type, c.nullable, c.data_length, c.data_precision, c.data_scale, c.data_default, m.comments, c.column_id
		FROM all_tab_columns c
		LEFT JOIN all_col_comments m ON m.owner=c.owner AND m.table_name=c.table_name AND m.column_name=c.column_name
		WHERE c.owner=:1 AND c.table_name=:2 ORDER BY c.column_id`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, dataType string
		var nullable sql.NullString
		var lengthV, precisionV, scaleV, defV, commentV any
		var colID int
		if err := rows.Scan(&name, &dataType, &nullable, &lengthV, &precisionV, &scaleV, &defV, &commentV, &colID); err != nil {
			return nil, err
		}
		length := oracleIntVal(lengthV)
		precision := oracleIntVal(precisionV)
		scale := oracleIntVal(scaleV)
		defStr := oracleStrVal(defV)
		comment := strings.TrimSpace(oracleStrVal(commentV))
		dt := strings.ToUpper(strings.TrimSpace(dataType))
		display := dt
		switch {
		case strings.Contains(dt, "CHAR") && length > 0:
			display = fmt.Sprintf("%s(%d)", dt, length)
		case (dt == "NUMBER" || dt == "NUMERIC" || dt == "DECIMAL") && precision > 0:
			display = fmt.Sprintf("%s(%d,%d)", dt, precision, scale)
		}
		col := buildColumn(name, display, comment, strings.EqualFold(nullable.String, "Y"), length, precision, scale,
			strings.Contains(strings.ToUpper(defStr), "SEQ"), false)
		if dt == "DATE" {
			col.Kind = "datetime" // Oracle DATE always contains a time component
			col.HasTZ = false
		}
		out = append(out, col)
	}
	return out, rows.Err()
}

func oracleIntVal(v any) int {
	switch x := v.(type) {
	case nil:
		return 0
	case int:
		return x
	case int64:
		return int(x)
	case float64:
		return int(x)
	case float32:
		return int(x)
	case []byte:
		n, _ := strconv.Atoi(strings.TrimSpace(string(x)))
		return n
	case string:
		n, _ := strconv.Atoi(strings.TrimSpace(x))
		return n
	}
	return 0
}

func oracleStrVal(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case []byte:
		return string(x)
	default:
		return fmt.Sprint(x)
	}
}

func (d *oracleDialect) PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT cc.column_name FROM all_constraints c
		JOIN all_cons_columns cc ON cc.owner=c.owner AND cc.constraint_name=c.constraint_name AND cc.table_name=c.table_name
		WHERE c.constraint_type='P' AND c.owner=:1 AND c.table_name=:2 ORDER BY cc.position`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var c string
		if err := rows.Scan(&c); err != nil {
			return nil, err
		}
		keys = append(keys, c)
	}
	return keys, rows.Err()
}

func atoiSafe(s string) int {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return 0
	}
	return n
}
