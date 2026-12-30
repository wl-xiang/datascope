package dbx

import (
	"context"
	"database/sql"
	"strings"
)

type clickhouseDialect struct {
	base
	caps Caps
}

func newClickHouseDialect() Dialect {
	caps := Caps{
		SupportsWrite: false,
		Pagination:    "limit_offset",
		DefaultPort:   8123,
		ReadOnly:      true,
		SystemSchemas: []string{"system", "INFORMATION_SCHEMA", "information_schema", "_temporary_and_external_tables"},
	}
	d := &clickhouseDialect{caps: caps}
	d.base.d = d
	return d
}

func (d *clickhouseDialect) Driver() string                   { return "clickhouse" }
func (d *clickhouseDialect) Caps() Caps                       { return d.caps }
func (d *clickhouseDialect) QuoteIdentifier(id string) string { return "`" + strings.ReplaceAll(id, "`", "``") + "`" }

func (d *clickhouseDialect) ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error) {
	rows, err := db.QueryContext(ctx, `SELECT name FROM system.databases ORDER BY name`)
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

func (d *clickhouseDialect) ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error) {
	rows, err := db.QueryContext(ctx, `SELECT name, if(engine IN ('View','MaterializedView'),'VIEW','TABLE') AS ttype, coalesce(comment,''),
		(SELECT count(*) FROM system.columns c WHERE c.database=t.database AND c.table=t.name)
		FROM system.tables t WHERE database=? ORDER BY name`, schema)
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

func (d *clickhouseDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	rows, err := db.QueryContext(ctx, `SELECT name, type, comment, is_in_primary_key, default_expression FROM system.columns WHERE database=? AND table=? ORDER BY position`, schema, table)
	if err != nil {
		// Older ClickHouse versions lack is_in_primary_key in system.columns.
		rows, err = db.QueryContext(ctx, `SELECT name, type, comment, 0, default_expression FROM system.columns WHERE database=? AND table=? ORDER BY position`, schema, table)
		if err != nil {
			return nil, err
		}
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, chType, comment, def string
		var isPK int
		if err := rows.Scan(&name, &chType, &comment, &isPK, &def); err != nil {
			return nil, err
		}
		base := chType
		nullable := false
		if strings.HasPrefix(base, "Nullable(") && strings.HasSuffix(base, ")") {
			nullable = true
			base = base[len("Nullable(") : len(base)-1]
		}
		if strings.HasPrefix(base, "LowCardinality(") && strings.HasSuffix(base, ")") {
			base = base[len("LowCardinality(") : len(base)-1]
		}
		hasTZ := strings.HasPrefix(base, "DateTime") && strings.Contains(base, "'")
		display := base
		col := buildColumn(name, display, comment, nullable, 0, 0, 0, strings.Contains(def, "now()"), false)
		col.HasTZ = hasTZ
		if isPK == 1 {
			col.PrimaryKey = true
		}
		out = append(out, col)
	}
	return out, rows.Err()
}

func (d *clickhouseDialect) PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT name FROM system.columns WHERE database=? AND table=? AND is_in_primary_key=1 ORDER BY position`, schema, table)
	if err != nil {
		return []string{}, nil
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
