package dbx

import (
	"context"
	"database/sql"
	"strings"
)

type mysqlDialect struct {
	base
	driverName string
	caps       Caps
}

func newMySQLDialect(driver string) Dialect {
	caps := Caps{
		SupportsWrite: true,
		Pagination:    "limit_offset",
		DefaultPort:   3306,
		SystemSchemas: []string{"information_schema", "mysql", "performance_schema", "sys"},
	}
	if driver == "doris" {
		caps.SystemSchemas = append(caps.SystemSchemas, "__internal_schema")
	}
	d := &mysqlDialect{driverName: driver, caps: caps}
	d.base.d = d
	return d
}

func (d *mysqlDialect) Driver() string                         { return d.driverName }
func (d *mysqlDialect) Caps() Caps                             { return d.caps }
func (d *mysqlDialect) Placeholder(idx int) string             { return "?" }
func (d *mysqlDialect) QuoteIdentifier(id string) string       { return "`" + strings.ReplaceAll(id, "`", "``") + "`" }

func (d *mysqlDialect) ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error) {
	rows, err := db.QueryContext(ctx, `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA ORDER BY SCHEMA_NAME`)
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

func (d *mysqlDialect) ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error) {
	rows, err := db.QueryContext(ctx, `SELECT t.TABLE_NAME, t.TABLE_TYPE, COALESCE(t.TABLE_COMMENT,''), COUNT(c.COLUMN_NAME)
		FROM information_schema.TABLES t
		LEFT JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA=t.TABLE_SCHEMA AND c.TABLE_NAME=t.TABLE_NAME
		WHERE t.TABLE_SCHEMA=?
		GROUP BY t.TABLE_NAME, t.TABLE_TYPE, t.TABLE_COMMENT
		ORDER BY t.TABLE_NAME`, schema)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Table
	for rows.Next() {
		var t Table
		var typ, comment string
		var cnt int
		if err := rows.Scan(&t.Name, &typ, &comment, &cnt); err != nil {
			return nil, err
		}
		t.Schema = schema
		t.Type = normalizeTableType(typ)
		t.Comment = strings.TrimSpace(comment)
		if t.Comment == "VIEW" && t.Type == "VIEW" {
			t.Comment = ""
		}
		t.Columns = cnt
		out = append(out, t)
	}
	return out, rows.Err()
}

func normalizeTableType(typ string) string {
	u := strings.ToUpper(typ)
	if strings.Contains(u, "VIEW") {
		return "VIEW"
	}
	return "TABLE"
}

func (d *mysqlDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	rows, err := db.QueryContext(ctx, `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(CHARACTER_MAXIMUM_LENGTH,0), COALESCE(NUMERIC_PRECISION,0), COALESCE(NUMERIC_SCALE,0), COALESCE(COLUMN_KEY,''), COALESCE(EXTRA,''), COALESCE(COLUMN_COMMENT,'')
		FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, dataType, nullable, key, extra, comment string
		var length, precision, scale sql.NullInt64
		if err := rows.Scan(&name, &dataType, &nullable, &length, &precision, &scale, &key, &extra, &comment); err != nil {
			return nil, err
		}
		lowExtra := strings.ToLower(extra)
		col := buildColumn(name, dataType, comment, strings.EqualFold(nullable, "YES"), n64(length), n64(precision), n64(scale),
			strings.Contains(lowExtra, "auto_increment"), strings.Contains(lowExtra, "generated") || strings.Contains(lowExtra, "virtual"))
		// tinyint(1) is treated as bool for convenience? Keep as number to preserve values.
		if strings.EqualFold(key, "PRI") {
			col.PrimaryKey = true
		}
		out = append(out, col)
	}
	return out, rows.Err()
}

func (d *mysqlDialect) PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
		WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND CONSTRAINT_NAME='PRIMARY' ORDER BY ORDINAL_POSITION`, schema, table)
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
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(keys) == 0 {
		// Doris and some MySQL-compatible engines expose the key via COLUMN_KEY.
		cols, err := d.ListColumns(ctx, db, schema, table)
		if err == nil {
			for _, c := range cols {
				if c.PrimaryKey {
					keys = append(keys, c.Name)
				}
			}
		}
	}
	return keys, nil
}
