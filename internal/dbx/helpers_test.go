package dbx

import (
	"testing"
	"time"

	"datascope/internal/store"
)

func TestMapKind(t *testing.T) {
	cases := map[string]string{
		"int":                        "number",
		"bigint":                     "number",
		"numeric(18,2)":              "number",
		"number(10)":                 "number",
		"double precision":           "number",
		"varchar(255)":               "string",
		"varchar2(100)":              "string",
		"nvarchar(max)":              "string",
		"character varying(20)":      "string",
		"text":                       "string",
		"clob":                       "string",
		"timestamp with time zone":   "datetime",
		"timestamp without time zone": "datetime",
		"datetime2":                  "datetime",
		"date":                       "date",
		"boolean":                    "bool",
		"bit":                        "bool",
		"bytea":                      "binary",
		"varbinary(max)":             "binary",
		"jsonb":                      "json",
		"json":                       "json",
		"  INT UNSIGNED ":            "number",
		"blob":                       "binary",
		"weird_custom_type":          "unknown",
	}
	for in, want := range cases {
		if got := MapKind(in); got != want {
			t.Errorf("MapKind(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestMaskValue(t *testing.T) {
	cases := []struct {
		v      any
		prefix int
		suffix int
		want   any
	}{
		{"13800138000", 3, 4, "138****8000"},
		{"1234567", 3, 4, "*******"},
		{"12345678", 3, 4, "123*5678"},
		{"李四的小号手机", 1, 2, "李****手机"},
		{"", 3, 4, ""},
		{nil, 3, 4, nil},
		{1234567890, 3, 2, "123*****90"},
	}
	for _, c := range cases {
		if got := MaskValue(c.v, c.prefix, c.suffix); got != c.want {
			t.Errorf("MaskValue(%v,%d,%d) = %v, want %v", c.v, c.prefix, c.suffix, got, c.want)
		}
	}
}

func TestWildcardMatch(t *testing.T) {
	cases := []struct {
		pattern string
		s       string
		want    bool
	}{
		{"*", "anything", true},
		{"phone", "PHONE", true},
		{"*phone*", "user_phone_no", true},
		{"*_id", "user_id", true},
		{"*_id", "user_id_x", false},
		{"id", "user_id", false},
		{"a*b*c", "aXXbYYc", true},
		{"a*b*c", "aXXbYY", false},
		{"", "", true},
		{"", "x", false},
	}
	for _, c := range cases {
		if got := WildcardMatch(c.pattern, c.s); got != c.want {
			t.Errorf("WildcardMatch(%q,%q) = %v, want %v", c.pattern, c.s, got, c.want)
		}
	}
}

func TestRuleSetProtection(t *testing.T) {
	rs := RuleSet{
		&store.ColumnRule{SchemaPattern: "*", TablePattern: "t_user", ColumnPattern: "phone", Mode: "masked"},
		&store.ColumnRule{SchemaPattern: "public", TablePattern: "*", ColumnPattern: "*email*", Mode: "hidden"},
		&store.ColumnRule{SchemaPattern: "", TablePattern: "*", ColumnPattern: "*password*", Mode: "hidden"},
		// A later conflicting rule must not override the first matching rule.
		&store.ColumnRule{SchemaPattern: "*", TablePattern: "*", ColumnPattern: "phone", Mode: "hidden"},
	}
	if hidden, masked := rs.Protection("public", "t_user", "phone"); hidden || !masked {
		t.Errorf("phone protection = hidden:%v masked:%v, want masked", hidden, masked)
	}
	if hidden, masked := rs.Protection("public", "t_other", "email_addr"); !hidden || masked {
		t.Errorf("email protection = hidden:%v masked:%v, want hidden", hidden, masked)
	}
	if hidden, masked := rs.Protection("public", "t_other", "user_password_hash"); !hidden || masked {
		t.Errorf("password protection = hidden:%v masked:%v, want hidden", hidden, masked)
	}
	if hidden, masked := rs.Protection("public", "t_user", "name"); hidden || masked {
		t.Errorf("name should be unprotected, got hidden:%v masked:%v", hidden, masked)
	}
	if hidden, masked := (RuleSet{}).Protection("public", "t", "c"); hidden || masked {
		t.Error("empty ruleset should not protect")
	}
}

func TestGuardCSVValue(t *testing.T) {
	cases := map[string]string{
		"=1+1":     "'=1+1",
		"+SUM(A1)": "'+SUM(A1)",
		"-2+3":     "'-2+3",
		"@cmd":     "'@cmd",
		"\tx":      "'\tx",
		"\r\nx":    "'\r\nx",
		"normal":   "normal",
		"":         "",
		"1+1":      "1+1",
		"中文=值":     "中文=值",
	}
	for in, want := range cases {
		if got := GuardCSVValue(in); got != want {
			t.Errorf("GuardCSVValue(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestEscapeLike(t *testing.T) {
	if got := EscapeLike(`50%_a\b`); got != `50\%\_a\\b` {
		t.Errorf("EscapeLike = %q", got)
	}
	if got := EscapeLike("plain"); got != "plain" {
		t.Errorf("EscapeLike plain = %q", got)
	}
}

func TestFormatValue(t *testing.T) {
	loc, _ := time.LoadLocation("Asia/Shanghai")
	numCol := Column{Name: "n", Kind: "number", DataType: "int"}
	decCol := Column{Name: "d", Kind: "number", DataType: "numeric", Scale: 2}
	dateCol := Column{Name: "dt", Kind: "date", DataType: "date"}
	dtCol := Column{Name: "ts", Kind: "datetime", DataType: "timestamp"}
	tzCol := Column{Name: "tz", Kind: "datetime", DataType: "timestamptz", HasTZ: true}
	binCol := Column{Name: "b", Kind: "binary", DataType: "bytea"}
	maskedCol := Column{Name: "phone", Kind: "string", Masked: true}

	if got := FormatValue(numCol, int64(9007199254740992), loc, 3, 4); got != "9007199254740992" {
		t.Errorf("unsafe int should become string, got %#v", got)
	}
	if got := FormatValue(numCol, int64(42), loc, 3, 4); got != int64(42) {
		t.Errorf("safe int = %#v", got)
	}
	if got := FormatValue(numCol, true, loc, 3, 4); got != int64(1) {
		t.Errorf("bool in number column = %#v", got)
	}
	if got := FormatValue(decCol, 12.5, loc, 3, 4); got != "12.5" {
		t.Errorf("numeric decimal should be string, got %#v", got)
	}
	ts := time.Date(2024, 5, 6, 7, 8, 9, 0, time.UTC)
	if got := FormatValue(dateCol, ts, loc, 3, 4); got != "2024-05-06" {
		t.Errorf("date format = %#v", got)
	}
	if got := FormatValue(dtCol, ts, loc, 3, 4); got != "2024-05-06 07:08:09" {
		t.Errorf("datetime format = %#v", got)
	}
	if got := FormatValue(tzCol, ts, loc, 3, 4); got != "2024-05-06 15:08:09" {
		t.Errorf("timestamptz should convert to display tz, got %#v", got)
	}
	if got := FormatValue(binCol, []byte{1, 2, 3}, loc, 3, 4); got != "<binary, 3 bytes>" {
		t.Errorf("binary format = %#v", got)
	}
	if got := FormatValue(maskedCol, "13800138000", loc, 3, 4); got != "138****8000" {
		t.Errorf("masked format = %#v", got)
	}
	if got := FormatValue(numCol, nil, loc, 3, 4); got != nil {
		t.Errorf("nil format = %#v", got)
	}
	if got := FormatValue(numCol, []byte("123"), loc, 3, 4); got != "123" {
		t.Errorf("[]byte int should render as string, got %#v", got)
	}
}

func TestIsIntegerTypeAndFilterSchemas(t *testing.T) {
	if !IsIntegerType("int", 0) || !IsIntegerType("bigint", 0) || !IsIntegerType("numeric(10)", 0) {
		t.Error("integer types should be detected")
	}
	if IsIntegerType("numeric(10,2)", 2) || IsIntegerType("float", 0) || IsIntegerType("double", 0) {
		t.Error("decimal/float should not be integer")
	}
	if IsIntegerType("number", -1) {
		t.Error("Oracle NUMBER without scale must not be treated as plain integer")
	}
	caps := Caps{SystemSchemas: []string{"sys", "information_schema"}}
	schemas := []Schema{{Name: "sys"}, {Name: "public"}, {Name: "app"}, {Name: "information_schema"}}
	got := FilterSchemas(caps, schemas, nil)
	if len(got) != 2 || got[0].Name != "public" || got[1].Name != "app" {
		t.Errorf("FilterSchemas default = %+v", got)
	}
	// opts.include_schemas explicitly adds system schemas on top of non-system ones
	got = FilterSchemas(caps, schemas, map[string]any{"include_schemas": []any{"sys", "public"}})
	if len(got) != 3 || got[0].Name != "sys" || got[1].Name != "public" || got[2].Name != "app" {
		t.Errorf("FilterSchemas include = %+v", got)
	}
	got = FilterSchemas(caps, schemas, map[string]any{"exclude_schemas": []any{"app"}})
	if len(got) != 1 || got[0].Name != "public" {
		t.Errorf("FilterSchemas exclude = %+v", got)
	}
}
