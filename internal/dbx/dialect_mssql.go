package dbx

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

type mssqlDialect struct {
	base
	caps Caps
}

func newMSSQLDialect(opts map[string]any) Dialect {
	compat := optString(opts, "sqlserver_compat", "2012")
	pag := "offset_fetch"
	if compat == "2008" {
		pag = "rownumber"
	}
	caps := Caps{
		SupportsWrite: true,
		Pagination:    pag,
		DefaultPort:   1433,
		SystemSchemas: []string{"sys", "INFORMATION_SCHEMA", "guest", "db_owner", "db_accessadmin", "db_securityadmin", "db_ddladmin", "db_backupoperator", "db_datareader", "db_datawriter", "db_denydatareader", "db_denydatawriter"},
	}
	d := &mssqlDialect{caps: caps}
	d.base.d = d
	return d
}

func (d *mssqlDialect) Driver() string                 { return "sqlserver" }
func (d *mssqlDialect) Caps() Caps                     { return d.caps }
func (d *mssqlDialect) Placeholder(idx int) string     { return fmt.Sprintf("@p%d", idx) }
func (d *mssqlDialect) QuoteIdentifier(id string) string { return "[" + strings.ReplaceAll(id, "]", "]]") + "]" }

func (d *mssqlDialect) ListSchemas(ctx context.Context, db *sql.DB) ([]Schema, error) {
	rows, err := db.QueryContext(ctx, `SELECT name FROM sys.schemas ORDER BY name`)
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

func (d *mssqlDialect) ListTables(ctx context.Context, db *sql.DB, schema string) ([]Table, error) {
	rows, err := db.QueryContext(ctx, `SELECT t.TABLE_NAME, t.TABLE_TYPE, COALESCE(CAST(ep.value AS NVARCHAR(MAX)),''),
		(SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS c WHERE c.TABLE_SCHEMA=t.TABLE_SCHEMA AND c.TABLE_NAME=t.TABLE_NAME)
		FROM INFORMATION_SCHEMA.TABLES t
		LEFT JOIN sys.tables st ON st.name=t.TABLE_NAME
		LEFT JOIN sys.schemas ss ON ss.schema_id=st.schema_id AND ss.name=t.TABLE_SCHEMA
		LEFT JOIN sys.extended_properties ep ON ep.major_id=st.object_id AND ep.minor_id=0 AND ep.name='MS_Description'
		WHERE t.TABLE_SCHEMA=@p1 ORDER BY t.TABLE_NAME`, schema)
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

func (d *mssqlDialect) ListColumns(ctx context.Context, db *sql.DB, schema, table string) ([]Column, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.COLUMN_NAME, c.DATA_TYPE, c.IS_NULLABLE,
		COALESCE(c.CHARACTER_MAXIMUM_LENGTH,0), COALESCE(c.NUMERIC_PRECISION,0), COALESCE(c.NUMERIC_SCALE,0),
		COALESCE(c.COLUMN_DEFAULT,''),
		COLUMNPROPERTY(OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA)+'.'+QUOTENAME(c.TABLE_NAME)), c.COLUMN_NAME, 'IsIdentity'),
		COLUMNPROPERTY(OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA)+'.'+QUOTENAME(c.TABLE_NAME)), c.COLUMN_NAME, 'IsComputed'),
		COALESCE(CAST(ep.value AS NVARCHAR(MAX)),'')
		FROM INFORMATION_SCHEMA.COLUMNS c
		LEFT JOIN sys.columns sc ON sc.object_id = OBJECT_ID(QUOTENAME(c.TABLE_SCHEMA)+'.'+QUOTENAME(c.TABLE_NAME)) AND sc.name=c.COLUMN_NAME
		LEFT JOIN sys.extended_properties ep ON ep.major_id = sc.object_id AND ep.minor_id = sc.column_id AND ep.name='MS_Description' AND ep.class=1
		WHERE c.TABLE_SCHEMA=@p1 AND c.TABLE_NAME=@p2 ORDER BY c.ORDINAL_POSITION`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Column
	for rows.Next() {
		var name, dataType, nullable, def, comment string
		var length, precision, scale sql.NullInt64
		var isIdentity, isComputed sql.NullInt64
		if err := rows.Scan(&name, &dataType, &nullable, &length, &precision, &scale, &def, &isIdentity, &isComputed, &comment); err != nil {
			return nil, err
		}
		display := dataType
		low := strings.ToLower(dataType)
		if n64(length) > 0 && (low == "varchar" || low == "nvarchar" || low == "char" || low == "nchar" || low == "varbinary" || low == "binary") {
			display = fmt.Sprintf("%s(%d)", dataType, n64(length))
		} else if (low == "decimal" || low == "numeric") && n64(precision) > 0 {
			display = fmt.Sprintf("%s(%d,%d)", dataType, n64(precision), n64(scale))
		}
		col := buildColumn(name, display, comment, strings.EqualFold(nullable, "YES"), n64(length), n64(precision), n64(scale),
			n64(isIdentity) == 1, n64(isComputed) == 1)
		out = append(out, col)
	}
	return out, rows.Err()
}

func (d *mssqlDialect) PrimaryKey(ctx context.Context, db *sql.DB, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT kcu.COLUMN_NAME
		FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
		JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
		  ON tc.CONSTRAINT_NAME=kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA=kcu.TABLE_SCHEMA AND tc.TABLE_NAME=kcu.TABLE_NAME
		WHERE tc.CONSTRAINT_TYPE='PRIMARY KEY' AND tc.TABLE_SCHEMA=@p1 AND tc.TABLE_NAME=@p2
		ORDER BY kcu.ORDINAL_POSITION`, schema, table)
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
