package errmap

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestSanitize(t *testing.T) {
	raw := "connect failed: postgres://user:supersecret@db.local:5432/app password=abc123\nnext line"
	out := Sanitize(raw)
	for _, leaked := range []string{"supersecret", "abc123", "\n"} {
		if strings.Contains(out, leaked) {
			t.Errorf("sanitized output still contains %q: %s", leaked, out)
		}
	}
	if !strings.Contains(out, "***") {
		t.Errorf("expected masked marker in %q", out)
	}
	long := strings.Repeat("错", 500)
	if got := Sanitize(long); len([]rune(got)) > 402 {
		t.Errorf("long error not truncated: %d runes", len([]rune(got)))
	}
}

func TestMap(t *testing.T) {
	cases := []struct {
		name string
		err  error
		code string
	}{
		{"nil", nil, "unknown"},
		{"deadline", context.DeadlineExceeded, "query_timeout"},
		{"msg timeout", errors.New("read tcp: i/o timeout"), "query_timeout"},
		{"canceled", context.Canceled, "query_canceled"},
		{"unreachable", errors.New("dial tcp 10.0.0.1:5432: connect: connection refused"), "datasource_unreachable"},
		{"permission", errors.New("ERROR: permission denied for table users"), "db_permission"},
		{"missing", errors.New("ERROR: relation \"t_x\" does not exist"), "object_missing"},
		{"syntax", errors.New("syntax error at or near \"SELEC\""), "syntax_error"},
		{"unique", errors.New("duplicate key value violates unique constraint"), "unique_violation"},
		{"notnull", errors.New("null value in column \"name\" violates not-null constraint"), "not_null_violation"},
		{"toolong", errors.New("value too long for type character varying(10)"), "value_too_long"},
		{"deadlock", errors.New("deadlock detected"), "lock_conflict"},
		{"fk", errors.New("violates foreign key constraint"), "fk_violation"},
		{"auth", errors.New("FATAL: password authentication failed for user \"ds\""), "auth_failed"},
		{"unknown", errors.New("something completely different"), "query_failed"},
	}
	for _, c := range cases {
		r := Map(c.err, 30)
		if r.Code != c.code {
			t.Errorf("%s: code = %q, want %q (message=%q)", c.name, r.Code, c.code, r.Message)
		}
		if r.Message == "" {
			t.Errorf("%s: empty message", c.name)
		}
	}
	if r := Map(context.DeadlineExceeded, 45); !strings.Contains(r.Message, "45") {
		t.Errorf("timeout message should include configured seconds, got %q", r.Message)
	}
}

func TestIsTimeout(t *testing.T) {
	if IsTimeout(nil) {
		t.Fatal("nil should not be timeout")
	}
	if !IsTimeout(context.DeadlineExceeded) {
		t.Fatal("DeadlineExceeded should be timeout")
	}
	if IsTimeout(errors.New("plain failure")) {
		t.Fatal("plain failure should not be timeout")
	}
}

func TestMapOracleSpecificCodes(t *testing.T) {
	cases := []struct{ raw, code string }{
		{`ORA-01407: cannot update ("DEV"."T"."NAME") to NULL`, "not_null_violation"},
		{`ORA-01438: value larger than specified precision allowed for this column`, "value_too_long"},
		{`ORA-01861: literal does not match format string`, "date_format_error"},
		{`ORA-00933: SQL command not properly ended`, "syntax_error"},
		{`ORA-01400: cannot insert NULL into ("DEV"."T"."NAME")`, "not_null_violation"},
		{`ORA-00001: unique constraint (DEV.PK_T) violated`, "unique_violation"},
		{`ORA-12899: value too large for column NAME (actual: 80, maximum: 50)`, "value_too_long"},
	}
	for _, c := range cases {
		r := Map(errors.New(c.raw), 30)
		if r.Code != c.code {
			t.Errorf("%s -> got code %q, want %q", c.raw, r.Code, c.code)
		}
	}
}
