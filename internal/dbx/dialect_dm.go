package dbx

import (
	"context"
	"database/sql"
	"strings"
)

type dmDialect struct {
	base
	caps Caps
}

func newDMDialect() Dialect {
	caps := Caps{
		SupportsWrite: true,
		Pagination:    "limit_offset",
		DefaultPort:   5236,
		SystemSchemas: []string{"SYS", "SYSAUDITOR", "SYSSSO", "SYSJOB", "CTISYS", "SYSGEO", "SYSGEO2", "SYSGIS"},
	}
	d := &dmDialect{caps: caps}
	d.base.d = d
	return d
}

func (d *dmDialect) Driver() string                   { return "dm" }
func (d *dmDialect) Caps() Caps                       { return d.caps }
func (d *dmDialect) QuoteIdentifier(id string) string { return `"` + strings.ReplaceAll(id, `"`, `""`) + `"` }

func (d *dmDialect) ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error) {
	queries := []string{
		`SELECT DISTINCT OWNER FROM ALL_TABLES ORDER BY OWNER`,
		`SELECT USERNAME FROM DBA_USERS ORDER BY USERNAME`,
		`SELECT USERNAME FROM ALL_USERS ORDER BY USERNAME`,
	}
	var lastErr error
	for _, q := range queries {
		rows, err := db.QueryContext(ctx, q)
		if err != nil {
			lastErr = err
			continue
		}
		var out []Schema
		for rows.Next() {
			var s Schema
			if err := rows.Scan(&s.Name); err != nil {
				rows.Close()
				return nil, err
			}
			out = append(out, s)
		}
		rows.Close()
		if rows.Err() == nil && len(out) > 0 {
			return out, nil
		}
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return nil, nil
}

func (d *dmDialect) ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error) {
	rows, err := db.QueryContext(ctx, `SELECT o.object_name, o.object_type,
		COALESCE(c.comments,''),
		(SELECT COUNT(*) FROM all_tab_columns tc WHERE tc.owner=o.owner AND tc.table_name=o.object_name)
		FROM all_objects o
		LEFT JOIN all_tab_comments c ON c.owner=o.owner AND c.table_name=o.object_name
		WHERE o.owner=? AND o.object_type IN ('TABLE','VIEW')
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

func (d *dmDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.column_name, c.data_type, c.nullable, COALESCE(c.data_length,0), COALESCE(c.data_precision,0), COALESCE(c.data_scale,0), COALESCE(c.data_default,' '), COALESCE(m.comments,'')
		FROM all_tab_columns c
		LEFT JOIN all_col_comments m ON m.owner=c.owner AND m.table_name=c.table_name AND m.column_name=c.column_name
		WHERE c.owner=? AND c.table_name=? ORDER BY c.column_id`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, dataType, nullable string
		var def, comment, lengthS, precisionS, scaleS sql.NullString
		if err := rows.Scan(&name, &dataType, &nullable, &lengthS, &precisionS, &scaleS, &def, &comment); err != nil {
			return nil, err
		}
		length, precision, scale := atoiSafe(ns(lengthS)), atoiSafe(ns(precisionS)), atoiSafe(ns(scaleS))
		col := buildColumn(name, dataType, comment.String, strings.EqualFold(nullable, "Y") || strings.EqualFold(nullable, "YES"), length, precision, scale,
			strings.Contains(strings.ToUpper(def.String), "IDENTITY") || strings.Contains(strings.ToLower(def.String), "auto_increment"), false)
		if strings.EqualFold(dataType, "DATE") && !strings.EqualFold(nullable, "DATE") {
			col.Kind = "datetime"
		}
		out = append(out, col)
	}
	return out, rows.Err()
}

func (d *dmDialect) PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT cc.column_name FROM all_constraints c
		JOIN all_cons_columns cc ON cc.owner=c.owner AND cc.constraint_name=c.constraint_name AND cc.table_name=c.table_name
		WHERE c.constraint_type='P' AND c.owner=? AND c.table_name=? ORDER BY cc.position`, schema, table)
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
