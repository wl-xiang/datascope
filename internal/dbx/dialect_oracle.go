package dbx

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"strings"
)

type oracleDialect struct {
	base
	caps       Caps
	compat11g  bool
}

func newOracleDialect(opts map[string]any) Dialect {
	compat := optString(opts, "oracle_compat", "12c")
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
	rows, err := db.QueryContext(ctx, `SELECT o.object_name, o.object_type, NVL(c.comments,''),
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
		var ttype, comment string
		var cnt int
		if err := rows.Scan(&t.Name, &ttype, &comment, &cnt); err != nil {
			return nil, err
		}
		t.Schema = schema
		t.Type = normalizeTableType(ttype)
		t.Comment = strings.TrimSpace(comment)
		t.Columns = cnt
		out = append(out, t)
	}
	return out, rows.Err()
}

func (d *oracleDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.column_name, c.data_type, c.nullable, NVL(c.data_length,0), NVL(c.data_precision,0), NVL(c.data_scale,0), NVL(c.data_default,' '), NVL(m.comments,''), c.column_id
		FROM all_tab_columns c
		LEFT JOIN all_col_comments m ON m.owner=c.owner AND m.table_name=c.table_name AND m.column_name=c.column_name
		WHERE c.owner=:1 AND c.table_name=:2 ORDER BY c.column_id`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, dataType, nullable, def, comment string
		var lengthS, precisionS, scaleS string
		var colID int
		if err := rows.Scan(&name, &dataType, &nullable, &lengthS, &precisionS, &scaleS, &def, &comment, &colID); err != nil {
			return nil, err
		}
		length := atoiSafe(lengthS)
		precision := atoiSafe(precisionS)
		scale := atoiSafe(scaleS)
		dt := strings.ToUpper(strings.TrimSpace(dataType))
		display := dt
		switch {
		case strings.Contains(dt, "CHAR") && length > 0:
			display = fmt.Sprintf("%s(%d)", dt, length)
		case (dt == "NUMBER" || dt == "NUMERIC" || dt == "DECIMAL") && precision > 0:
			display = fmt.Sprintf("%s(%d,%d)", dt, precision, scale)
		}
		col := buildColumn(name, display, comment, strings.EqualFold(nullable, "Y"), length, precision, scale,
			strings.Contains(strings.ToUpper(def), "SEQ"), false)
		if dt == "DATE" {
			col.Kind = "datetime" // Oracle DATE always contains a time component
			col.HasTZ = false
		}
		out = append(out, col)
	}
	return out, rows.Err()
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
