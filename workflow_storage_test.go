package agently

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/viant/agently-core/app/executor"
	wscfg "github.com/viant/agently-core/workspace/config"
)

func loadWorkflowTestSettings(t *testing.T, value string) (workflowSettings, error) {
	t.Helper()
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "config.yaml"), []byte(value), 0600))
	root, err := wscfg.Load(dir)
	require.NoError(t, err)
	return readWorkflowSettings(root)
}

func TestWorkflowConfiguration(t *testing.T) {
	t.Setenv("AGENTLY_DB_DRIVER", "mysql")
	t.Setenv("AGENTLY_DB_DSN", "invalid")
	t.Setenv("AGENTLY_DB_SECRETS", "do-not-load")
	dir := t.TempDir()
	ctx := t.Context()
	disabled, err := loadWorkflowTestSettings(t, "workflow: {enabled: false, connectorRef: missing}")
	require.NoError(t, err)
	require.False(t, disabled.enabled())
	enabled, err := loadWorkflowTestSettings(t, "workflow: {enabled: true}")
	require.NoError(t, err)
	require.True(t, enabled.enabled())
	_, err = enabled.registerWorkspaceWorkflow(ctx, &executor.Runtime{})
	require.ErrorContains(t, err, "authorities")
	pool, err := enabled.open(ctx, dir)
	require.NoError(t, err)
	require.FileExists(t, filepath.Join(dir, "db/workflows.db"))
	require.NoError(t, checkWorkflowSchema(ctx, pool))
	require.NoError(t, pool.Close())
	require.Error(t, pool.SQL.DB.PingContext(ctx))
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	_, err = enabled.open(canceled, dir)
	require.ErrorIs(t, err, context.Canceled)
}

func TestWorkflowExplicitStorageDoesNotFallBack(t *testing.T) {
	t.Setenv("AGENTLY_DB_DRIVER", "sqlite")
	t.Setenv("AGENTLY_DB_DSN", "file:example.db")
	t.Setenv("AGENTLY_DB_SECRETS", "")
	t.Setenv("MISSING_WORKFLOW_SETTING", "")
	for _, config := range []string{
		"workflow: {mode: remote}",
		"workflow: {enabled: true, connectorRef: missing}",
		"workflow: {connectorRef: agently}",
		"workflow: {connectorRef: '${MISSING_WORKFLOW_SETTING}'}",
		"workflow: {connectorRef: test}\nconnectors:\n  test: {driver: sqlite, dsn: private-value, secrets: '${MISSING_WORKFLOW_SETTING}'}",
		"workflow: {connectorRef: test}\nconnectors:\n  test: {driver: mysql, dsn: private-value}",
	} {
		dir := t.TempDir()
		settings, err := loadWorkflowTestSettings(t, config)
		if err == nil {
			pool, openErr := settings.open(t.Context(), dir)
			require.Nil(t, pool)
			err = openErr
		}
		require.Error(t, err)
		require.NotContains(t, err.Error(), "private-value")
		require.NoDirExists(t, filepath.Join(dir, "db"))
	}
}
