package dbx

import (
	"time"
	"reflect"
	"strings"
	"testing"
)

func TestDriverRegistry(t *testing.T) {
	want := []string{"mysql", "doris", "postgres", "vastbase", "oracle", "dm", "sqlserver", "clickhouse"}
	if len(DriverList) != len(want) {
		t.Fatalf("DriverList len = %d, want %d", len(DriverList), len(want))
	}
	for _, name := range want {
		if !ValidDriver(name) {
			t.Errorf("ValidDriver(%q) = false", name)
		}
		d, err := NewDialect(name, nil)
		if err != nil {
			t.Fatalf("NewDialect(%q): %v", name, err)
		}
		if d.Driver() != name {
			t.Errorf("dialect driver = %q, want %q", d.Driver(), name)
		}
		if d.Caps().DefaultPort == 0 || len(d.Caps().SystemSchemas) == 0 {
			t.Errorf("%s caps incomplete: %+v", name, d.Caps())
		}
	}
	if ValidDriver("sqlite3") {
		t.Fatal("unsupported driver accepted")
	}
	if _, err := NewDialect("unknown", nil); err == nil {
		t.Fatal("unknown driver should fail")
	}
	ch, _ := NewDialect("clickhouse", nil)
	if !ch.Caps().ReadOnly || ch.Caps().SupportsWrite {
		t.Error("clickhouse must be read-only")
	}
}

func TestQuotingAndPlaceholders(t *testing.T) {
	cases := []struct {
		driver string
		opts   map[string]any
		wantQ  string
		wantP  string
	}{
		{"mysql", nil, "`a``b`", "?"},
		{"doris", nil, "`a``b`", "?"},
		{"postgres", nil, `"a""b"`, "$7"},
		{"vastbase", nil, `"a""b"`, "$7"},
		{"oracle", map[string]any{"oracle_compat": "12c"}, `"a""b"`, ":7"},
		{"dm", nil, `"a""b"`, "?"},
		{"sqlserver", nil, "[a]]b]", "@p7"},
		{"clickhouse", nil, "`a``b`", "?"},
	}
	for _, c := range cases {
		d, err := NewDialect(c.driver, c.opts)
		if err != nil {
			t.Fatalf("%s: %v", c.driver, err)
		}
		if got := d.QuoteIdentifier("a`b"); c.driver == "mysql" || c.driver == "doris" || c.driver == "clickhouse" {
			if got != c.wantQ {
				t.Errorf("%s quote = %q, want %q", c.driver, got, c.wantQ)
			}
		} else if c.driver == "sqlserver" {
			if got := d.QuoteIdentifier("a]b"); got != c.wantQ {
				t.Errorf("%s quote = %q, want %q", c.driver, got, c.wantQ)
			}
		} else if got := d.QuoteIdentifier(`a"b`); got != c.wantQ {
			t.Errorf("%s quote = %q, want %q", c.driver, got, c.wantQ)
		}
		if got := d.Placeholder(7); got != c.wantP {
			t.Errorf("%s placeholder = %q, want %q", c.driver, got, c.wantP)
		}
	}
}

func TestBuildPageQueryModes(t *testing.T) {
	cols := []string{"id", "name"}
	filters := []Filter{
		{Column: "name", Op: "contains", Value: "50%_off"},
		{Column: "age", Op: "between", Value: 18, Value2: 30},
	}
	sorts := []Sort{{Column: "age", Dir: "desc"}, {Column: "id", Dir: "asc"}}

	pg, _ := NewDialect("postgres", nil)
	q, args := pg.BuildPageQuery(PageQuery{Schema: "public", Table: "t_user", Columns: cols, Filters: filters, Sorts: sorts, Limit: 20, Offset: 40})
	if !strings.HasPrefix(q, `SELECT "id", "name" FROM "public"."t_user"`) {
		t.Errorf("pg query prefix: %s", q)
	}
	if !strings.Contains(q, `WHERE "name" LIKE $1 ESCAPE '\' AND "age" BETWEEN $2 AND $3`) {
		t.Errorf("pg where: %s", q)
	}
	if !strings.Contains(q, `ORDER BY "age" DESC, "id" ASC LIMIT 20 OFFSET 40`) {
		t.Errorf("pg order/limit: %s", q)
	}
	wantArgs := []any{`%50\%\_off%`, 18, 30}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Errorf("pg args = %#v, want %#v", args, wantArgs)
	}

	my, _ := NewDialect("mysql", nil)
	q, args = my.BuildPageQuery(PageQuery{Schema: "shop", Table: "t_order", Columns: cols, Filters: filters, Sorts: sorts, Limit: 10, Offset: 0})
	if !strings.Contains(q, "FROM `shop`.`t_order`") || !strings.Contains(q, "LIMIT 10 OFFSET 0") {
		t.Errorf("mysql query: %s", q)
	}
	if !strings.Contains(q, "`name` LIKE ? ESCAPE '\\' AND `age` BETWEEN ? AND ?") {
		t.Errorf("mysql where: %s", q)
	}
	if len(args) != 3 {
		t.Errorf("mysql args len = %d", len(args))
	}

	ora11, _ := NewDialect("oracle", map[string]any{"oracle_compat": "11g"})
	q, args = ora11.BuildPageQuery(PageQuery{Schema: "HR", Table: "EMP", Columns: cols, Filters: filters, Sorts: sorts, Limit: 20, Offset: 40})
	for _, want := range []string{"ROWNUM", `FROM (SELECT "id", "name", ROWNUM AS "__ds_rn" FROM (SELECT "id", "name" FROM "HR"."EMP"`, `WHERE "__ds_rn" > 40`, `ROWNUM <= 60`, `ORDER BY "age" DESC, "id" ASC`} {
		if !strings.Contains(q, want) {
			t.Errorf("oracle 11g query missing %q:\n%s", want, q)
		}
	}
	if !strings.Contains(q, ":1") || !strings.Contains(q, ":3") || len(args) != 3 {
		t.Errorf("oracle 11g placeholders/args wrong: args=%v q=%s", args, q)
	}

	ora12, _ := NewDialect("oracle", map[string]any{"oracle_compat": "12c"})
	q, _ = ora12.BuildPageQuery(PageQuery{Schema: "HR", Table: "EMP", Columns: cols, Sorts: sorts, Limit: 20, Offset: 40})
	if !strings.Contains(q, "OFFSET 40 ROWS FETCH NEXT 20 ROWS ONLY") || !strings.Contains(q, `ORDER BY "age" DESC, "id" ASC`) {
		t.Errorf("oracle 12c query: %s", q)
	}
	// Oracle 12c requires ORDER BY for OFFSET/FETCH; without sorts it must be absent from SQL or default order if any.
	ora12NoSort, _ := NewDialect("oracle", map[string]any{"oracle_compat": "12c"})
	q, _ = ora12NoSort.BuildPageQuery(PageQuery{Schema: "HR", Table: "EMP", Columns: cols, Limit: 5, Offset: 0})
	if !strings.Contains(q, "OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY") {
		t.Errorf("oracle 12c no sort query: %s", q)
	}

	ms08, _ := NewDialect("sqlserver", map[string]any{"sqlserver_compat": "2008"})
	q, _ = ms08.BuildPageQuery(PageQuery{Schema: "dbo", Table: "users", Columns: cols, Sorts: sorts, Limit: 20, Offset: 40})
	for _, want := range []string{"ROW_NUMBER() OVER ([age] DESC, [id] ASC)", "FROM [dbo].[users]", "[__ds_rn] > 40 AND [__ds_rn] <= 60"} {
		if !strings.Contains(q, want) {
			t.Errorf("sqlserver 2008 query missing %q:\n%s", want, q)
		}
	}

	ms12, _ := NewDialect("sqlserver", nil)
	q, _ = ms12.BuildPageQuery(PageQuery{Schema: "dbo", Table: "users", Columns: cols, Filters: []Filter{{Column: "id", Op: "eq", Value: 5}}, Limit: 20, Offset: 40})
	if !strings.Contains(q, "WHERE [id] = @p1") || !strings.Contains(q, "ORDER BY (SELECT NULL) OFFSET 40 ROWS FETCH NEXT 20 ROWS ONLY") {
		t.Errorf("sqlserver 2012 query: %s", q)
	}

	dm, _ := NewDialect("dm", nil)
	q, _ = dm.BuildPageQuery(PageQuery{Schema: "SYSDBA", Table: "T", Columns: cols, Sorts: sorts, Limit: 5, Offset: 5})
	if !strings.Contains(q, `FROM "SYSDBA"."T"`) || !strings.Contains(q, `LIMIT 5 OFFSET 5`) {
		t.Errorf("dm query: %s", q)
	}
	ch, _ := NewDialect("clickhouse", nil)
	q, _ = ch.BuildPageQuery(PageQuery{Schema: "default", Table: "events", Columns: cols, Limit: 100, Offset: 0})
	if !strings.Contains(q, "FROM `default`.`events`") || !strings.Contains(q, "LIMIT 100 OFFSET 0") {
		t.Errorf("clickhouse query: %s", q)
	}
	// No columns => SELECT *
	q, _ = my.BuildPageQuery(PageQuery{Table: "t", Limit: 1})
	if !strings.HasPrefix(q, "SELECT * FROM `t` LIMIT 1 OFFSET 0") {
		t.Errorf("select star query: %s", q)
	}
	// Negative limit/offset are clamped.
	q, _ = my.BuildPageQuery(PageQuery{Table: "t", Columns: cols, Limit: -5, Offset: -1})
	if !strings.Contains(q, "LIMIT 0 OFFSET 0") {
		t.Errorf("negative pagination not clamped: %s", q)
	}
}

func TestBuildWhereOperators(t *testing.T) {
	d, _ := NewDialect("postgres", nil)
	tbl := TableRef{Schema: "public", Table: "t"}
	q, args := d.BuildCountQuery(tbl, []Filter{
		{Column: "a", Op: "is_null"},
		{Column: "b", Op: "not_null"},
		{Column: "c", Op: "starts_with", Value: "pre"},
		{Column: "d", Op: "ends_with", Value: "suf"},
		{Column: "e", Op: "not_contains", Value: "x_y"},
		{Column: "f", Op: "ne", Value: 1},
		{Column: "g", Op: "gte", Value: 2},
		{Column: "h", Op: "lte", Value: 3},
		{Column: "i", Op: "before", Value: "2024-01-01"},
		{Column: "j", Op: "after", Value: "2024-12-31"},
	})
	wantParts := []string{
		`"a" IS NULL`, `"b" IS NOT NULL`,
		`"c" LIKE $1 ESCAPE '\'`, `"d" LIKE $2 ESCAPE '\'`, `"e" NOT LIKE $3 ESCAPE '\'`,
		`"f" <> $4`, `"g" >= $5`, `"h" <= $6`, `"i" < $7`, `"j" > $8`,
	}
	for _, p := range wantParts {
		if !strings.Contains(q, p) {
			t.Errorf("count query missing %q:\n%s", p, q)
		}
	}
	wantArgs := []any{"pre%", "%suf", "%x\\_y%", 1, 2, 3, "2024-01-01", "2024-12-31"}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Errorf("count args = %#v, want %#v", args, wantArgs)
	}
	if !strings.HasPrefix(q, `SELECT COUNT(*) FROM "public"."t" WHERE `) {
		t.Errorf("count prefix: %s", q)
	}
	q, args = d.BuildCountQuery(tbl, nil)
	if q != `SELECT COUNT(*) FROM "public"."t"` || len(args) != 0 {
		t.Errorf("count without filters: %s %v", q, args)
	}
	// Unknown op is ignored but still joins WHERE; ensure no panic.
	_, _ = d.BuildCountQuery(tbl, []Filter{{Column: "x", Op: "bogus", Value: 1}})
}

func TestBuildUpdateAndDelete(t *testing.T) {
	pg, _ := NewDialect("postgres", nil)
	tbl := TableRef{Schema: "public", Table: "t_orders"}
	sqlStr, args := pg.BuildUpdate(tbl,
		map[string]any{"id": 5},
		map[string]any{"qty": 3, "customer_name": "李四", "remark": nil},
		map[string]any{"qty": 2, "customer_name": "张三", "remark": "old", "unused": "x"},
	)
	want := `UPDATE "public"."t_orders" SET "customer_name" = $1, "qty" = $2, "remark" = $3 WHERE "id" = $4 AND "customer_name" = $5 AND "qty" = $6 AND "remark" = $7`
	if sqlStr != want {
		t.Errorf("update SQL mismatch:\n got: %s\nwant: %s", sqlStr, want)
	}
	wantArgs := []any{"李四", 3, nil, 5, "张三", 2, "old"}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Errorf("update args = %#v, want %#v", args, wantArgs)
	}

	// NULL original value uses IS NULL and adds no placeholder.
	sqlStr, args = pg.BuildUpdate(tbl, map[string]any{"id": 9}, map[string]any{"remark": "new"}, map[string]any{"remark": nil})
	if !strings.Contains(sqlStr, `WHERE "id" = $2 AND "remark" IS NULL`) {
		t.Errorf("NULL optimistic lock SQL: %s", sqlStr)
	}
	if !reflect.DeepEqual(args, []any{"new", 9}) {
		t.Errorf("NULL lock args = %#v", args)
	}

	// Composite primary key.
	my, _ := NewDialect("mysql", nil)
	sqlStr, args = my.BuildUpdate(TableRef{Table: "t_comp"}, map[string]any{"b": 2, "a": 1}, map[string]any{"v": "x"}, nil)
	if sqlStr != "UPDATE `t_comp` SET `v` = ? WHERE `a` = ? AND `b` = ?" {
		t.Errorf("composite update SQL: %s", sqlStr)
	}
	if !reflect.DeepEqual(args, []any{"x", 1, 2}) {
		t.Errorf("composite update args = %#v", args)
	}
	delSQL, delArgs := my.BuildDelete(TableRef{Table: "t_comp"}, map[string]any{"b": 2, "a": 1})
	if delSQL != "DELETE FROM `t_comp` WHERE `a` = ? AND `b` = ?" {
		t.Errorf("delete SQL: %s", delSQL)
	}
	if !reflect.DeepEqual(delArgs, []any{1, 2}) {
		t.Errorf("delete args = %#v", delArgs)
	}
	ora, _ := NewDialect("oracle", nil)
	delSQL, _ = ora.BuildDelete(TableRef{Schema: "HR", Table: "EMP"}, map[string]any{"ID": 7})
	if delSQL != `DELETE FROM "HR"."EMP" WHERE "ID" = :1` {
		t.Errorf("oracle delete SQL: %s", delSQL)
	}
}

func TestOrderByAndQuotingHelpers(t *testing.T) {
	my, _ := NewDialect("mysql", nil)
	if got := quotedColumns(my, nil); got != "*" {
		t.Errorf("quotedColumns empty = %q", got)
	}
	if got := quotedColumns(my, []string{"a", "b"}); got != "`a`, `b`" {
		t.Errorf("quotedColumns = %q", got)
	}
	q, _ := my.BuildPageQuery(PageQuery{Table: "t", Columns: []string{"a"}, Sorts: []Sort{{Column: "a", Dir: "DESC"}}})
	if !strings.Contains(q, "ORDER BY `a` DESC") {
		t.Errorf("desc sort: %s", q)
	}
	q, _ = my.BuildPageQuery(PageQuery{Table: "t", Columns: []string{"a"}, Sorts: []Sort{{Column: "a", Dir: "weird"}}})
	if !strings.Contains(q, "ORDER BY `a` ASC") {
		t.Errorf("invalid sort dir should default asc: %s", q)
	}
}

func TestOracleValueConvertersAndRownumPagination(t *testing.T) {
	if oracleIntVal(nil) != 0 || oracleIntVal(int64(32)) != 32 || oracleIntVal([]byte("100")) != 100 || oracleIntVal(float64(10)) != 10 {
		t.Fatal("oracleIntVal conversion failed")
	}
	if oracleStrVal(nil) != "" || oracleStrVal([]byte("abc")) != "abc" || oracleStrVal("x") != "x" {
		t.Fatal("oracleStrVal conversion failed")
	}
	ora := newOracleDialect(map[string]any{"oracle_compat": "11g"})
	q := PageQuery{
		Schema: "DEV", Table: "T_TEST",
		Columns: []string{"ID", "NAME"},
		Filters: []Filter{{Column: "AGE", Op: "gte", Value: "18"}},
		Sorts:   []Sort{{Column: "ID", Dir: "asc"}},
		Limit:   20, Offset: 20,
	}
	sqlStr, args := buildPageQuery(ora, q)
	if !strings.Contains(sqlStr, "ROWNUM") || !strings.Contains(sqlStr, `"__ds_rn" > 20`) || strings.Contains(sqlStr, "OFFSET ") {
		t.Fatalf("unexpected 11g rownum pagination SQL: %s", sqlStr)
	}
	if len(args) != 1 {
		t.Fatalf("expected 1 bind arg, got %d (%s)", len(args), sqlStr)
	}
}

func TestWrapOracleTimeBinds(t *testing.T) {
	tm := time.Date(1990, 5, 20, 10, 20, 30, 0, time.UTC)
	inSQL := `SELECT * FROM "T" WHERE "D" >= :1 AND "N" = :2 AND "D2" = :3 AND "D3" = :99`
	// :1 和 :3 对应 time.Time 时替换
	args := []any{tm, 5, tm}
	outSQL, outArgs := wrapOracleTimeBinds(inSQL, args)
	if !strings.Contains(outSQL, `TO_TIMESTAMP(:1, 'YYYY-MM-DD HH24:MI:SS')`) || !strings.Contains(outSQL, `TO_TIMESTAMP(:3, 'YYYY-MM-DD HH24:MI:SS')`) || !strings.Contains(outSQL, `= :99`) {
		t.Fatalf("time binds not wrapped: %s", outSQL)
	}
	for i := range outArgs {
		if _, isTime := outArgs[i].(time.Time); isTime {
			t.Fatalf("outArgs[%d] still time.Time: %v", i, outArgs[i])
		}
	}
	if outArgs[0] != "1990-05-20 10:20:30" {
		t.Fatalf("unexpected formatted time arg: %v", outArgs[0])
	}
	// 默认兼容模式应为 11g rownum
	d := newOracleDialect(nil)
	if d.Caps().Pagination != "rownum" {
		t.Fatalf("default oracle pagination should be rownum, got %s", d.Caps().Pagination)
	}
}
