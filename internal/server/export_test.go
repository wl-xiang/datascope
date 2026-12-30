package server

import (
	"testing"

	"datascope/internal/dbx"
)

func TestCSVCell(t *testing.T) {
	strCol := dbx.Column{Kind: "string"}
	numCol := dbx.Column{Kind: "number"}
	binCol := dbx.Column{Kind: "binary"}
	cases := []struct {
		col  dbx.Column
		v    any
		want string
	}{
		{strCol, nil, ""},
		{strCol, "hello", "hello"},
		{strCol, "=1+1", "'=1+1"},
		{strCol, "@cmd", "'@cmd"},
		{strCol, true, "是"},
		{strCol, false, "否"},
		{numCol, "=1+1", "=1+1"}, // numeric-looking values are not formula-guarded
		{numCol, int64(42), "42"},
		{numCol, float64(1.5), "1.5"},
		{binCol, "abc", "abc"},
	}
	for _, c := range cases {
		if got := csvCell(c.col, c.v); got != c.want {
			t.Errorf("csvCell(%v, %#v) = %q, want %q", c.col.Kind, c.v, got, c.want)
		}
	}
}

func TestSanitizeFileNamePart(t *testing.T) {
	cases := map[string]string{
		"订单库":             "订单库",
		"a/b:c*d?e":       "a_b_c_d_e",
		"  table  name ":  "table__name",
		"":                "export",
		"x\ny\tz":         "x_y_z",
	}
	for in, want := range cases {
		if got := sanitizeFileNamePart(in); got != want {
			t.Errorf("sanitizeFileNamePart(%q) = %q, want %q", in, got, want)
		}
	}
}
