package store

import (
	"context"
	"database/sql"
	"strings"
)

// PermScope represents one fine-grained authorization rule for a user on a datasource.
// ScopeType: "connection" (whole datasource), "schema" (all tables in schema), "table" (single table).
type PermScope struct {
	ID           string `json:"id"`
	UserID       string `json:"user_id"`
	DatasourceID string `json:"datasource_id"`
	ScopeType    string `json:"scope_type"`
	SchemaName   string `json:"schema_name"`
	TableName    string `json:"table_name"`
	Permission   string `json:"permission"`
	CanExport    bool   `json:"can_export"`
	UpdatedAt    string `json:"updated_at"`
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
	case "schema":
		p.TableName = ""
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

func scanPermScopes(rows interface {
	Next() bool
	Scan(...any) error
	Err() error
}) ([]*PermScope, error) {
	var out []*PermScope
	for rows.Next() {
		var p PermScope
		var ce int
		if err := rows.Scan(&p.ID, &p.UserID, &p.DatasourceID, &p.ScopeType, &p.SchemaName, &p.TableName, &p.Permission, &ce, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.CanExport = ce != 0
		out = append(out, &p)
	}
	return out, rows.Err()
}

// ListPermScopes returns all authorization scope rules.
func (s *Store) ListPermScopes(ctx context.Context) ([]*PermScope, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,user_id,datasource_id,scope_type,schema_name,table_name,permission,can_export,updated_at FROM permission_scopes ORDER BY user_id, datasource_id, scope_type, schema_name, table_name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPermScopes(rows)
}

// ListUserPermScopes returns all authorization scope rules of a single user.
func (s *Store) ListUserPermScopes(ctx context.Context, userID string) ([]*PermScope, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,user_id,datasource_id,scope_type,schema_name,table_name,permission,can_export,updated_at FROM permission_scopes WHERE user_id=? ORDER BY datasource_id, scope_type, schema_name, table_name`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPermScopes(rows)
}

// ListUserDatasourcePermScopes returns scope rules of one user on one datasource.
func (s *Store) ListUserDatasourcePermScopes(ctx context.Context, userID, dsID string) ([]*PermScope, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,user_id,datasource_id,scope_type,schema_name,table_name,permission,can_export,updated_at FROM permission_scopes WHERE user_id=? AND datasource_id=? ORDER BY scope_type, schema_name, table_name`, userID, dsID)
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
		_, err := tx.ExecContext(ctx, `INSERT INTO permission_scopes(id,user_id,datasource_id,scope_type,schema_name,table_name,permission,can_export,created_at,updated_at)
			VALUES(?,?,?,?,?,?,?,?,?,?)
			ON CONFLICT(user_id,datasource_id,scope_type,schema_name,table_name) DO UPDATE SET permission=excluded.permission, can_export=excluded.can_export, updated_at=excluded.updated_at`,
			NewID(), userID, dsID, sp.ScopeType, sp.SchemaName, sp.TableName, sp.Permission, boolInt(sp.CanExport), now, now)
		if err != nil {
			return err
		}
	}
	return nil
}
