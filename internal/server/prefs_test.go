package server

import "testing"

func TestNormalizeHeaderDisplay(t *testing.T) {
	cases := []struct {
		in    string
		want  string
		valid bool
	}{
		{"", "default", true},
		{"default", "default", true},
		{"DEFAULT", "default", true},
		{"name", "name", true},
		{"name,comment,type", "name,comment,type", true},
		{" type , name ", "type,name", true},
		{"name,name", "name", true},
		{"name,unknown", "", false},
		{"bogus", "", false},
		{"name,,", "", false},
		// 字段名与字段注释至少保留一项：仅类型非法
		{"type", "", false},
		{"type,type", "", false},
	}
	for _, c := range cases {
		got, ok := normalizeHeaderDisplay(c.in)
		if ok != c.valid {
			t.Errorf("normalizeHeaderDisplay(%q) valid = %v, want %v", c.in, ok, c.valid)
			continue
		}
		if ok && got != c.want {
			t.Errorf("normalizeHeaderDisplay(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestPrefDTOHeaderDisplay(t *testing.T) {
	empty := prefDTO(nil)
	if empty["header_display"] != "default" {
		t.Errorf("empty pref header_display = %v, want default", empty["header_display"])
	}
	filled := prefDTO(nil)
	filled["header_display"] = "name,type"
	if filled["header_display"] != "name,type" {
		t.Errorf("filled pref header_display = %v", filled["header_display"])
	}
}
