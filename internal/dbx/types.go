// Package dbx contains the database dialect abstraction, metadata queries,
// driver registry/connection pools and value conversion/masking helpers.
package dbx

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"datascope/internal/store"
)

// Caps describes dialect capabilities.
type Caps struct {
	SupportsWrite bool
	Pagination    string // limit_offset | offset_fetch | rownum | rownumber
	DefaultPort   int
	SystemSchemas []string
	ReadOnly      bool
}

type Schema struct {
	Name        string `json:"name"`
	DisplayName string `json:"display_name,omitempty"`
	Comment     string `json:"comment,omitempty"`
}

type Table struct {
	Schema      string   `json:"schema"`
	Name        string   `json:"name"`
	Type        string   `json:"type"` // TABLE | VIEW
	Comment     string   `json:"comment"`
	Columns     int      `json:"columns"`
	PrimaryKey  []string `json:"primary_key"`
	Label       string   `json:"label,omitempty"`
	DisplayName string   `json:"display_name,omitempty"`
}

type Column struct {
	Name          string `json:"name"`
	DataType      string `json:"data_type"`
	Kind          string `json:"kind"` // string | number | bool | date | datetime | binary | json | unknown
	Nullable      bool   `json:"nullable"`
	Length        int    `json:"length"`
	Precision     int    `json:"precision"`
	Scale         int    `json:"scale"`
	PrimaryKey    bool   `json:"primary_key"`
	PKOrdinal     int    `json:"pk_ordinal,omitempty"`
	AutoIncrement bool   `json:"auto_increment,omitempty"`
	Computed      bool   `json:"computed,omitempty"`
	Comment       string `json:"comment"`
	Label         string `json:"label,omitempty"`
	DisplayName   string `json:"display_name,omitempty"`
	Masked        bool   `json:"masked,omitempty"`
	Editable      bool   `json:"editable"`
	HasTZ         bool   `json:"has_tz,omitempty"`
}

// IsNumeric reports whether the column kind is numeric.
func (c Column) IsNumeric() bool { return c.Kind == "number" }

// IsTemporal reports whether the column kind is date or datetime.
func (c Column) IsTemporal() bool { return c.Kind == "date" || c.Kind == "datetime" }

type Filter struct {
	Column string `json:"column"`
	Op     string `json:"op"`
	Value  any    `json:"value,omitempty"`
	Value2 any    `json:"value2,omitempty"`
}

type Sort struct {
	Column string `json:"column"`
	Dir    string `json:"dir"` // asc | desc
}

type TableRef struct {
	Schema string
	Table  string
}

type PageQuery struct {
	Schema  string
	Table   string
	Columns []string
	Filters []Filter
	Sorts   []Sort
	Limit   int
	Offset  int
}

// Querier is satisfied by *sql.DB and *sql.Tx.
type Querier interface {
	QueryContext(ctx interface{ Done() <-chan struct{} }, query string, args ...any) (Rows, error)
}

// RowScanner abstracts *sql.Rows enough for metadata scanning.
type Rows interface {
	Next() bool
	Scan(dest ...any) error
	Close() error
	Err() error
}

// ---------- Type/kind helpers ----------

var (
	reInt   = regexp.MustCompile(`^-?\d+$`)
	reDec   = regexp.MustCompile(`^-?\d+(\.\d+)?$`)
	reTime  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}:\d{2}(\.\d+)?)?$`)
	reDate  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// MapKind maps a raw database type name into a generic kind.
func MapKind(dbType string) string {
	t := strings.ToLower(strings.TrimSpace(dbType))
	if i := strings.Index(t, "("); i > 0 {
		t = strings.TrimSpace(t[:i])
	}
	canonical := strings.Join(strings.Fields(t), " ")
	// Multi-word SQL standard type names.
	switch {
	case strings.HasPrefix(canonical, "timestamp with time zone"),
		strings.HasPrefix(canonical, "timestamp with local time zone"),
		strings.HasPrefix(canonical, "timestamp without time zone"):
		return "datetime"
	case strings.HasPrefix(canonical, "double precision"):
		return "number"
	case strings.HasPrefix(canonical, "character varying"):
		return "string"
	}
	t = canonical
	switch t {
	case "bool", "boolean", "bit":
		return "bool"
	case "date":
		return "date"
	case "datetime", "datetime2", "smalldatetime", "timestamp", "timestamptz", "datetimeoffset", "datetime64":
		return "datetime"
	case "time", "timetz", "year":
		return "string"
	case "tinyint", "smallint", "mediumint", "int", "integer", "bigint", "int2", "int4", "int8", "serial", "bigserial", "smallserial",
		"number", "numeric", "decimal", "dec", "float", "double", "real", "float4", "float8", "money", "smallmoney",
		"int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64", "float32", "float64", "decimal32", "decimal64", "decimal128":
		return "number"
	case "blob", "tinyblob", "mediumblob", "longblob", "binary", "varbinary", "bytea", "raw", "image", "long raw":
		return "binary"
	case "json", "jsonb":
		return "json"
	case "char", "varchar", "varchar2", "nvarchar", "nvarchar2", "nchar", "text", "tinytext", "mediumtext", "longtext", "clob", "nclob", "ntext",
		"uuid", "uniqueidentifier", "enum", "set", "fixedstring", "string", "xml", "name", "bpchar", "citext", "inet", "cidr", "macaddr", "interval":
		return "string"
	}
	// Containment fallback
	switch {
	case strings.Contains(t, "char"), strings.Contains(t, "text"), strings.Contains(t, "clob"), strings.Contains(t, "string"):
		return "string"
	case strings.Contains(t, "int") || strings.Contains(t, "numeric") || strings.Contains(t, "decimal") || strings.Contains(t, "float") || strings.Contains(t, "double") || strings.Contains(t, "number"):
		return "number"
	case strings.Contains(t, "time"):
		return "datetime"
	case strings.Contains(t, "bin"), strings.Contains(t, "blob"), strings.Contains(t, "bytea"):
		return "binary"
	case strings.Contains(t, "json"):
		return "json"
	case strings.Contains(t, "bool"):
		return "bool"
	}
	return "unknown"
}

func IsTZType(dbType string) bool {
	t := strings.ToLower(dbType)
	return strings.Contains(t, "with time zone") || strings.Contains(t, "with local time zone") || strings.HasPrefix(t, "timestamptz") || strings.HasPrefix(t, "datetimeoffset")
}

func IsIntegerType(dbType string, scale int) bool {
	t := strings.ToLower(strings.TrimSpace(dbType))
	if i := strings.Index(t, "("); i > 0 {
		t = t[:i]
	}
	switch t {
	case "tinyint", "smallint", "mediumint", "int", "integer", "bigint", "int2", "int4", "int8", "serial", "bigserial", "smallserial",
		"int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64":
		return true
	case "number", "numeric", "decimal", "dec":
		return scale == 0
	}
	return false
}

// ---------- Value formatting for JSON output (NFR-DATA-01 / NFR-DATA-02) ----------

const maxSafeInt = int64(9007199254740991) // 2^53 - 1

// FormatValue converts a raw scanned value into a JSON-safe display value.
func FormatValue(col Column, v any, loc *time.Location, prefix, suffix int) any {
	out := formatRaw(col, v, loc)
	if col.Masked {
		return MaskValue(out, prefix, suffix)
	}
	return out
}

func formatRaw(col Column, v any, loc *time.Location) any {
	if v == nil {
		return nil
	}
	switch x := v.(type) {
	case []byte:
		if col.Kind == "binary" {
			return fmt.Sprintf("<binary, %d bytes>", len(x))
		}
		// Some drivers return text/number as []byte.
		return formatRaw(col, string(x), loc)
	case string:
		if col.Kind == "binary" {
			return fmt.Sprintf("<binary, %d bytes>", len(x))
		}
		if col.Kind == "number" && !IsIntegerType(col.DataType, col.Scale) {
			// decimal from driver as string: normalize exponent-free
			return strings.TrimSpace(x)
		}
		return x
	case bool:
		if col.Kind == "number" {
			if x {
				return int64(1)
			}
			return int64(0)
		}
		return x
	case int:
		return formatInt(int64(x))
	case int8:
		return formatInt(int64(x))
	case int16:
		return formatInt(int64(x))
	case int32:
		return formatInt(int64(x))
	case int64:
		return formatInt(x)
	case uint:
		return formatUint(uint64(x))
	case uint8:
		return formatUint(uint64(x))
	case uint16:
		return formatUint(uint64(x))
	case uint32:
		return formatUint(uint64(x))
	case uint64:
		return formatUint(x)
	case float32:
		return formatFloat(float64(x), col)
	case float64:
		return formatFloat(x, col)
	case time.Time:
		return formatTime(col, x, loc)
	case fmt.Stringer:
		return x.String()
	default:
		return fmt.Sprint(x)
	}
}

func formatInt(n int64) any {
	if n > maxSafeInt || n < -maxSafeInt {
		return strconv.FormatInt(n, 10)
	}
	return n
}

func formatUint(n uint64) any {
	if n > uint64(maxSafeInt) {
		return strconv.FormatUint(n, 10)
	}
	return int64(n)
}

func formatFloat(f float64, col Column) any {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return fmt.Sprint(f)
	}
	// Decimal-ish types (Oracle NUMBER without scale, PG numeric) must stay strings
	if col.Kind == "number" && !IsIntegerType(col.DataType, col.Scale) && col.Scale >= 0 && isDecimalTypeName(col.DataType) {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	return f
}

func isDecimalTypeName(dbType string) bool {
	t := strings.ToLower(strings.TrimSpace(dbType))
	if i := strings.Index(t, "("); i > 0 {
		t = t[:i]
	}
	switch t {
	case "number", "numeric", "decimal", "dec", "money", "smallmoney":
		return true
	}
	return false
}

func formatTime(col Column, t time.Time, loc *time.Location) string {
	switch col.Kind {
	case "date":
		return t.Format("2006-01-02")
	case "datetime":
		if col.HasTZ {
			if loc == nil {
				loc = time.UTC
			}
			return t.In(loc).Format("2006-01-02 15:04:05")
		}
		return t.Format("2006-01-02 15:04:05")
	default:
		if t.Hour() == 0 && t.Minute() == 0 && t.Second() == 0 && t.Nanosecond() == 0 {
			return t.Format("2006-01-02")
		}
		return t.Format("2006-01-02 15:04:05")
	}
}

// ---------- Input parsing for filters and edits ----------

// ParseFilterArg validates and converts a filter value for the given column.
func ParseFilterArg(col Column, op string, raw any, loc *time.Location) (any, error) {
	switch op {
	case "is_null", "not_null":
		return nil, nil
	}
	if raw == nil {
		return nil, fmt.Errorf("请填写查询值")
	}
	switch op {
	case "starts_with", "ends_with", "contains", "not_contains", "eq", "ne", "gt", "gte", "lt", "lte", "between", "before", "after":
	default:
		return nil, fmt.Errorf("不支持的筛选条件")
	}
	if col.Kind == "binary" {
		return nil, fmt.Errorf("二进制字段不支持筛选")
	}
	switch col.Kind {
	case "number":
		if IsIntegerType(col.DataType, col.Scale) {
			if s, ok := raw.(string); ok {
				s = strings.TrimSpace(s)
				if !reInt.MatchString(s) {
					return nil, fmt.Errorf("需要填写整数")
				}
				if n, err := strconv.ParseInt(s, 10, 64); err == nil {
					return n, nil
				}
				return s, nil
			}
			if f, ok := raw.(float64); ok {
				if f != math.Trunc(f) {
					return nil, fmt.Errorf("需要填写整数")
				}
				return int64(f), nil
			}
			return nil, fmt.Errorf("需要填写数字")
		}
		var s string
		switch v := raw.(type) {
		case string:
			s = strings.TrimSpace(v)
		case float64:
			s = strconv.FormatFloat(v, 'f', -1, 64)
		default:
			return nil, fmt.Errorf("需要填写数字")
		}
		if !reDec.MatchString(s) {
			return nil, fmt.Errorf("需要填写数字")
		}
		if strings.Contains(s, ".") {
			if f, err := strconv.ParseFloat(s, 64); err == nil {
				return f, nil
			}
		} else if n, err := strconv.ParseInt(s, 10, 64); err == nil {
			return n, nil
		}
		return s, nil
	case "date":
		s, ok := raw.(string)
		if !ok {
			return nil, fmt.Errorf("请填写合法日期（YYYY-MM-DD）")
		}
		s = strings.TrimSpace(s)
		if len(s) >= 10 {
			s = s[:10]
		}
		if !reDate.MatchString(s) {
			return nil, fmt.Errorf("请填写合法日期（YYYY-MM-DD）")
		}
		if _, err := time.Parse("2006-01-02", s); err != nil {
			return nil, fmt.Errorf("请填写合法日期（YYYY-MM-DD）")
		}
		return s, nil
	case "datetime":
		t, err := parseDateTime(raw, col.HasTZ, loc)
		if err != nil {
			return nil, err
		}
		return t, nil
	case "bool":
		switch v := raw.(type) {
		case bool:
			return v, nil
		case string:
			switch strings.ToLower(strings.TrimSpace(v)) {
			case "true", "1", "是", "yes":
				return true, nil
			case "false", "0", "否", "no":
				return false, nil
			}
		}
		return nil, fmt.Errorf("请选择是或否")
	case "json", "string", "unknown":
		if s, ok := raw.(string); ok {
			return s, nil
		}
		return fmt.Sprint(raw), nil
	}
	return raw, nil
}

func parseDateTime(raw any, hasTZ bool, loc *time.Location) (time.Time, error) {
	s, ok := raw.(string)
	if !ok {
		return time.Time{}, fmt.Errorf("请填写合法日期时间")
	}
	s = strings.TrimSpace(s)
	if loc == nil {
		loc = time.UTC
	}
	if s == "" {
		return time.Time{}, fmt.Errorf("请填写合法日期时间")
	}
	// Explicit offset values (RFC3339)
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		if hasTZ {
			return t.In(loc), nil
		}
		return t.In(loc), nil
	}
	layouts := []string{"2006-01-02 15:04:05", "2006-01-02T15:04:05", "2006-01-02 15:04", "2006-01-02T15:04", "2006-01-02"}
	for _, l := range layouts {
		if t, err := time.ParseInLocation(l, s, loc); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("请填写合法日期时间（YYYY-MM-DD HH:mm:ss）")
}

// ParseEditValue validates/converts a cell edit input per column constraints (NFR-DATA-04).
func ParseEditValue(col Column, raw any, loc *time.Location) (any, error) {
	if col.Computed {
		return nil, fmt.Errorf("计算列不可编辑")
	}
	if col.Kind == "binary" {
		return nil, fmt.Errorf("二进制字段不可编辑")
	}
	if raw == nil {
		if !col.Nullable {
			return nil, fmt.Errorf("该字段不可为空")
		}
		return nil, nil
	}
	switch col.Kind {
	case "number":
		var s string
		switch v := raw.(type) {
		case string:
			s = strings.TrimSpace(v)
		case float64:
			s = strconv.FormatFloat(v, 'f', -1, 64)
		case bool:
			return nil, fmt.Errorf("需要填写数字")
		default:
			s = strings.TrimSpace(fmt.Sprint(v))
		}
		if s == "" {
			return nil, fmt.Errorf("需要填写数字")
		}
		if IsIntegerType(col.DataType, col.Scale) {
			if !reInt.MatchString(s) {
				return nil, fmt.Errorf("需要填写整数")
			}
			if err := checkNumericPrecision(col, s); err != nil {
				return nil, err
			}
			if n, err := strconv.ParseInt(s, 10, 64); err == nil {
				return n, nil
			}
			return s, nil
		}
		if !reDec.MatchString(s) {
			return nil, fmt.Errorf("需要填写数字")
		}
		if err := checkNumericPrecision(col, s); err != nil {
			return nil, err
		}
		return s, nil
	case "date":
		s, ok := raw.(string)
		if !ok {
			return nil, fmt.Errorf("请填写合法日期（YYYY-MM-DD）")
		}
		s = strings.TrimSpace(s)
		if !reDate.MatchString(s) {
			return nil, fmt.Errorf("请填写合法日期（YYYY-MM-DD）")
		}
		if _, err := time.Parse("2006-01-02", s); err != nil {
			return nil, fmt.Errorf("请填写合法日期（YYYY-MM-DD）")
		}
		return s, nil
	case "datetime":
		t, err := parseDateTime(raw, col.HasTZ, loc)
		if err != nil {
			return nil, err
		}
		return t, nil
	case "bool":
		switch v := raw.(type) {
		case bool:
			return v, nil
		case string:
			switch strings.ToLower(strings.TrimSpace(v)) {
			case "true", "1", "是", "yes":
				return true, nil
			case "false", "0", "否", "no":
				return false, nil
			}
		}
		return nil, fmt.Errorf("请选择是或否")
	default:
		var s string
		switch v := raw.(type) {
		case string:
			s = v
		case float64:
			s = strconv.FormatFloat(v, 'f', -1, 64)
		default:
			s = fmt.Sprint(v)
		}
		if col.Length > 0 && utf8.RuneCountInString(s) > col.Length {
			return nil, fmt.Errorf("长度超出限制（最多 %d 个字符）", col.Length)
		}
		return s, nil
	}
}

func checkNumericPrecision(col Column, s string) error {
	neg := strings.HasPrefix(s, "-")
	if neg {
		s = s[1:]
	}
	intPart, fracPart := s, ""
	if i := strings.Index(s, "."); i >= 0 {
		intPart, fracPart = s[:i], s[i+1:]
	}
	// strip leading zeros for integer digits count
	trimmed := strings.TrimLeft(intPart, "0")
	if trimmed == "" {
		trimmed = "0"
	}
	digits := len(trimmed) + len(fracPart)
	if col.Scale > 0 && len(fracPart) > col.Scale {
		return fmt.Errorf("小数位超出限制（最多 %d 位小数）", col.Scale)
	}
	if col.Precision > 0 && digits > col.Precision {
		return fmt.Errorf("数值超出精度限制（最多 %d 位有效数字）", col.Precision)
	}
	if strings.TrimRight(fracPart, "0") != "" && col.Scale == 0 && strings.Contains(s, ".") && col.Precision == 0 {
		return nil
	}
	return nil
}

// ---------- Masking & rules ----------

// MaskValue keeps the first prefix and last suffix characters and fills the
// middle with '*'. Values shorter than prefix+suffix+1 are fully masked (A16).
func MaskValue(v any, prefix, suffix int) any {
	if v == nil {
		return nil
	}
	s := fmt.Sprint(v)
	r := []rune(s)
	if len(r) == 0 {
		return s
	}
	if len(r) <= prefix+suffix {
		return strings.Repeat("*", len(r))
	}
	return string(r[:prefix]) + strings.Repeat("*", len(r)-prefix-suffix) + string(r[len(r)-suffix:])
}

// WildcardMatch matches s against pattern where '*' matches any sequence.
// Matching is case-insensitive so Oracle/DM upper-case identifiers and
// PostgreSQL lower-case identifiers both match patterns written in either case.
func WildcardMatch(pattern, s string) bool {
	p := strings.ToLower(pattern)
	t := strings.ToLower(s)
	parts := strings.Split(p, "*")
	if len(parts) == 1 {
		return p == t
	}
	if !strings.HasPrefix(t, parts[0]) {
		return false
	}
	t = t[len(parts[0]):]
	for i := 1; i < len(parts)-1; i++ {
		idx := strings.Index(t, parts[i])
		if idx < 0 {
			return false
		}
		t = t[idx+len(parts[i]):]
	}
	last := parts[len(parts)-1]
	return strings.HasSuffix(t, last)
}

// RuleSet is an ordered list of column rules.
type RuleSet []*store.ColumnRule

// Protection returns (hidden, masked) for the first matching rule.
func (rs RuleSet) Protection(schema, table, column string) (bool, bool) {
	for _, r := range rs {
		schemaPat := r.SchemaPattern
		if schemaPat == "" {
			schemaPat = "*"
		}
		if WildcardMatch(schemaPat, schema) && WildcardMatch(r.TablePattern, table) && WildcardMatch(r.ColumnPattern, column) {
			switch r.Mode {
			case "hidden":
				return true, false
			case "masked":
				return false, true
			}
		}
	}
	return false, false
}

// ---------- CSV formula injection guard ----------

// GuardCSVValue prefixes text values starting with = + - @ tab or CR with a single quote.
func GuardCSVValue(s string) string {
	if s == "" {
		return s
	}
	switch s[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + s
	}
	return s
}

// EscapeLike escapes LIKE wildcards using backslash as escape char.
func EscapeLike(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return s
}
