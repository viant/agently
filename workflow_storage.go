package agently

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	wscfg "github.com/viant/agently-core/workspace/config"
	"github.com/viant/datly/bootstrap/connector"
	sqlconfig "github.com/viant/sqlx/io/config"
)

// An absent section preserves automatic local registration. A connector
// selects storage only. It never grants a workspace an execution authority.
type workflowSettings struct {
	Enabled      *bool   `yaml:"enabled"`
	Mode         string  `yaml:"mode"`
	ConnectorRef *string `yaml:"connectorRef"`
	config       *wscfg.Root
}

func readWorkflowSettings(root *wscfg.Root) (workflowSettings, error) {
	s := workflowSettings{config: root}
	if root == nil || root.WorkflowNode.IsZero() {
		return s, nil
	}
	if err := root.WorkflowNode.Decode(&s); err != nil {
		return s, fmt.Errorf("decode workflow configuration: %w", err)
	}
	if !s.enabled() {
		return s, nil
	}
	if s.Mode != "" && s.Mode != "embedded" {
		return s, fmt.Errorf("unsupported workflow mode %q", s.Mode)
	}
	if s.ConnectorRef != nil && strings.TrimSpace(*s.ConnectorRef) == "" {
		return s, errors.New("workflow.connectorRef cannot be blank")
	}
	return s, nil
}

func (s workflowSettings) enabled() bool { return s.Enabled == nil || *s.Enabled }
func (s workflowSettings) explicit() bool {
	return s.Enabled != nil || s.Mode != "" || s.ConnectorRef != nil
}

func (s workflowSettings) open(ctx context.Context, root string) (*connector.Set, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	var cfg connector.Config
	if s.ConnectorRef == nil {
		dir := filepath.Join(root, "db")
		if err := os.MkdirAll(dir, 0700); err != nil {
			return nil, err
		}
		uri := url.URL{Scheme: "file", Path: filepath.Join(dir, "workflows.db")}
		cfg = connector.Config{Name: "workflow", Driver: "sqlite", DSN: uri.String()}
	} else {
		var err error
		cfg, err = s.config.ResolveConnector(ctx, *s.ConnectorRef)
		if err != nil {
			return nil, fmt.Errorf("resolve workflow storage: %w", err)
		}
		if cfg.Name == "agently" && cfg.Driver != "mysql" {
			return nil, errors.New("workflow connector agently requires AGENTLY_DB_DRIVER=mysql and an explicit AGENTLY_DB_DSN")
		}
	}
	switch cfg.Driver {
	case "sqlite":
		separator := "?"
		if strings.Contains(cfg.DSN, "?") {
			separator = "&"
		}
		cfg.DSN += separator + "_txlock=immediate&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"
	case "mysql":
	default:
		return nil, fmt.Errorf("workflow connector %q requires sqlite or mysql", cfg.Name)
	}
	pool, err := connector.Open(ctx, []connector.Config{cfg}, cfg.Name)
	if err != nil {
		return nil, fmt.Errorf("open workflow connector %q: %w", cfg.Name, err)
	}
	if cfg.Driver == "sqlite" {
		err = initializeWorkflowSchema(ctx, pool.SQL.DB)
	} else {
		err = checkWorkflowSchema(ctx, pool)
	}
	if err != nil {
		return nil, errors.Join(fmt.Errorf("initialize workflow connector %q: %w", cfg.Name, err), pool.Close())
	}
	return pool, nil
}

// Use connector metadata to detect an unprovisioned MySQL schema before
// starting the worker. MySQL provisioning belongs to the deployment.
func checkWorkflowSchema(ctx context.Context, pool *connector.Set) error {
	dialect, err := pool.SQL.Dialect(ctx)
	if err != nil {
		return err
	}
	session, err := sqlconfig.Session(ctx, pool.SQL.DB, dialect)
	if err != nil {
		return err
	}
	columns, err := sqlconfig.Columns(ctx, session, pool.SQL.DB, "workflow_dispatch", dialect)
	if err != nil {
		return err
	}
	if len(columns) == 0 {
		return errors.New("workflow_dispatch is missing; provision Fluxor schema/workflow.sql")
	}
	return nil
}
