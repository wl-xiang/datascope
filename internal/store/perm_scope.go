package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"sort"
	"strings"
)

// PermScope represents one fine-grained authorization rule for a user on a datasource.
// ScopeType: "connection" (whole datasource), "schema" (all tables in schema),
// "table" (single table), "columns" (single table restricted to a column subset).
type PermScope struct {
	ID           string   `json:"id"`
	UserID       string   `json:"user_id"`
	DatasourceID string   `json:"datasource_id"`
	ScopeType    string   `json:"scope_type"`
	SchemaName   string   `json:"schema_name"`
	TableName    string   `json:"table_name"`
	Columns      []string `json:"columns,omitempty"`
	Permission   string   `json:"permission"`
	CanExport    bool     `json:"can_export"`
	UpdatedAt    string   `json:"updated_at"`
}

// NormalizeScope cleans and normalizes a scope's target fields before persistence.
func (p *PermScope) NormalizeScope() {
	p.ScopeType = strings.TrimSpace(p.ScopeType)
	p.SchemaName = strings.TrimSpace(p.SchemaName)
	p.TableName = strings.TrimSpace(p.TableName)
	switch p.ScopeType {
	case "connection":
		p.SchemaName = ""
		p.TableName = ""
		p.Columns = nil
	case "schema":
		p.TableName = ""
		p.Columns = nil
	case "columns":
		p.Columns = NormalizeColumnList(p.Columns)
	}
	if p.Permission == "write" {
		// keep write
	} else {
		p.Permission = "read"
	}
	if p.Permission == "" {
		p.CanExport = false
	}
}

// NormalizeColumnList trims, drops empty names, removes duplicates and sorts the result.
func NormalizeColumnList(cols []string) []string {
	if len(cols) == 0 {
		return nil
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(cols))
	for _, c := range cols {
		c = strings.TrimSpace(c)
		if c == "" || seen[c] {
			continue
		}
		seen[c] = true
		out = append(out, c)
	}
	if len(out) == 0 {
		return nil
	}
	sort.Strings(out)
	return out
}

func marshalColumns(cols []string) string {
	if len(cols) == 0 {
		return "[]"
	}
	b, err := json.Marshal(cols)
	if err != nil {
		return "[]"
	}
	return string(b)
}

func unmarshalColumns(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "[]" {
		return nil
	}
	var out []string
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return NormalizeColumnList(out)
}

func scanPermScopes(rows interface {
	Next() bool
	Scan(...any) error
	Err() error
}) ([]*PermScope, error) {
	var out []*PermScope
	for rows.Next() {
		var p PermScope
		var ce int
		var colsJSON string
		if err := rows.Scan(&p.ID, &p.UserID, &p.DatasourceID, &p.ScopeType, &p.SchemaName, &p.TableName, &colsJSON, &p.Permission, &ce, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.CanExport = ce != 0
		p.Columns = unmarshalColumns(colsJSON)
		out = append(out, &p)
	}
	return out, rows.Err()
}

const permScopeColumns = `id,user_id,datasource_id,scope_type,schema_name,table_name,columns_json,permission,can_export,updated_at`

// ListPermScopes returns all authorization scope rules.
func (s *Store) ListPermScopes(ctx context.Context) ([]*PermScope, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+permScopeColumns+` FROM permission_scopes ORDER BY user_id, datasource_id, scope_type, schema_name, table_name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPermScopes(rows)
}

// ListUserPermScopes returns all authorization scope rules of a single user.
func (s *Store) ListUserPermScopes(ctx context.Context, userID string) ([]*PermScope, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+permScopeColumns+` FROM permission_scopes WHERE user_id=? ORDER BY datasource_id, scope_type, schema_name, table_name`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPermScopes(rows)
}

// ListUserDatasourcePermScopes returns scope rules of one user on one datasource.
func (s *Store) ListUserDatasourcePermScopes(ctx context.Context, userID, dsID string) ([]*PermScope, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+permScopeColumns+` FROM permission_scopes WHERE user_id=? AND datasource_id=? ORDER BY scope_type, schema_name, table_name`, userID, dsID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPermScopes(rows)
}

// ReplaceUserDatasourceScopesTx atomically replaces all scope rules of (userID, datasourceID).
// Empty scopes list revokes all access of this user to that datasource.
func ReplaceUserDatasourceScopesTx(ctx context.Context, tx *sql.Tx, userID, dsID string, scopes []*PermScope) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM permission_scopes WHERE user_id=? AND datasource_id=?`, userID, dsID); err != nil {
		return err
	}
	now := Now()
	for _, sp := range scopes {
		if sp == nil || strings.TrimSpace(sp.Permission) == "" {
			continue
		}
		sp.NormalizeScope()
		_, err := tx.ExecContext(ctx, `INSERT INTO permission_scopes(id,user_id,datasource_id,scope_type,schema_name,table_name,columns_json,permission,can_export,created_at,updated_at)
			VALUES(?,?,?,?,?,?,?,?,?,?,?)
			ON CONFLICT(user_id,datasource_id,scope_type,schema_name,table_name) DO UPDATE SET columns_json=excluded.columns_json, permission=excluded.permission, can_export=excluded.can_export, updated_at=excluded.updated_at`,
			NewID(), userID, dsID, sp.ScopeType, sp.SchemaName, sp.TableName, marshalColumns(sp.Columns), sp.Permission, boolInt(sp.CanExport), now, now)
		if err != nil {
			return err
		}
	}
	return nil
}
