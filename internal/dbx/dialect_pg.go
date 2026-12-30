package dbx

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

type pgDialect struct {
	base
	driverName string
	caps       Caps
}

func newPGDialect(driver string) Dialect {
	caps := Caps{
		SupportsWrite: true,
		Pagination:    "limit_offset",
		DefaultPort:   5432,
		SystemSchemas: []string{"information_schema", "pg_catalog", "pg_toast", "dbe_perf", "snapshot", "oracle", "blockchain", "cstore", "sqladvisor", "dbe_pldeveloper", "pkg_service", "db4ai", "dbe_sql_util", "wms"},
	}
	d := &pgDialect{driverName: driver, caps: caps}
	d.base.d = d
	return d
}

func (d *pgDialect) Driver() string                   { return d.driverName }
func (d *pgDialect) Caps() Caps                       { return d.caps }
func (d *pgDialect) Placeholder(idx int) string       { return fmt.Sprintf("$%d", idx) }
func (d *pgDialect) QuoteIdentifier(id string) string { return `"` + strings.ReplaceAll(id, `"`, `""`) + `"` }

func (d *pgDialect) ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error) {
	rows, err := db.QueryContext(ctx, `SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname <> 'information_schema' ORDER BY nspname`)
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

func (d *pgDialect) ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.relname,
		CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'VIEW' ELSE 'TABLE' END AS ttype,
		COALESCE(obj_description(c.oid, 'pg_class'), ''),
		(SELECT COUNT(*) FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)
		FROM pg_catalog.pg_class c
		JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
		WHERE n.nspname=$1 AND c.relkind IN ('r','p','v','m','f')
		ORDER BY c.relname`, schema)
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

func (d *pgDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.column_name, c.data_type, c.udt_name, c.is_nullable,
		COALESCE(c.character_maximum_length,0), COALESCE(c.numeric_precision,0), COALESCE(c.numeric_scale,0), COALESCE(c.column_default,''),
		COALESCE((SELECT d.description FROM pg_catalog.pg_description d
			JOIN pg_catalog.pg_class cl ON cl.oid=d.objoid
			JOIN pg_catalog.pg_namespace ns ON ns.oid=cl.relnamespace
			JOIN pg_catalog.pg_attribute at ON at.attrelid=cl.oid AND at.attnum=d.objsubid
			WHERE ns.nspname=c.table_schema AND cl.relname=c.table_name AND at.attname=c.column_name LIMIT 1),'')
		FROM information_schema.columns c WHERE c.table_schema=$1 AND c.table_name=$2 ORDER BY c.ordinal_position`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, dataType, udt, nullable, def, comment string
		var length, precision, scale sql.NullInt64
		if err := rows.Scan(&name, &dataType, &udt, &nullable, &length, &precision, &scale, &def, &comment); err != nil {
			return nil, err
		}
		dt := dataType
		if strings.EqualFold(dataType, "USER-DEFINED") || strings.EqualFold(dataType, "ARRAY") {
			dt = udt
		}
		display := dt
		if n64(length) > 0 && (strings.Contains(strings.ToLower(dt), "char") || strings.EqualFold(dt, "varchar")) {
			display = fmt.Sprintf("%s(%d)", dt, n64(length))
		} else if strings.EqualFold(dt, "numeric") && n64(precision) > 0 {
			display = fmt.Sprintf("numeric(%d,%d)", n64(precision), n64(scale))
		}
		autoInc := strings.Contains(strings.ToLower(def), "nextval(") || strings.Contains(strings.ToLower(def), "identity")
		col := buildColumn(name, display, comment, strings.EqualFold(nullable, "YES"), n64(length), n64(precision), n64(scale), autoInc, false)
		out = append(out, col)
	}
	return out, rows.Err()
}

func (d *pgDialect) PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT kcu.column_name
		FROM information_schema.table_constraints tc
		JOIN information_schema.key_column_usage kcu
		  ON tc.constraint_name = kcu.constraint_name
		 AND tc.table_schema = kcu.table_schema
		 AND tc.table_name = kcu.table_name
		WHERE tc.constraint_type='PRIMARY KEY' AND tc.table_schema=$1 AND tc.table_name=$2
		ORDER BY kcu.ordinal_position`, schema, table)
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
