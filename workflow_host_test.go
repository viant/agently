package agently

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"

	"github.com/golang-jwt/jwt/v5"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/viant/agently-core/app/executor"
	"github.com/viant/agently-core/service/auth"
	"github.com/viant/authz"
	"github.com/viant/fluxor/schema"
	"github.com/viant/fluxor/workflow"
	"github.com/viant/forge/backend/artifactcohort"
	manager "github.com/viant/forge/backend/clientpool"
	identity "github.com/viant/forge/backend/resource"
	resources "github.com/viant/forge/backend/resourcehost"
	cfg "github.com/viant/mcp/client/config"
	_ "modernc.org/sqlite"
)

type workflowLocalProvider struct{}

func (workflowLocalProvider) Options(context.Context, string) (*cfg.MCPClient, error) {
	return nil, errors.New("unexpected remote connection")
}
func (workflowLocalProvider) Names(context.Context) ([]string, error) { return []string{"studio"}, nil }
func (workflowLocalProvider) CatalogNames(context.Context) ([]string, error) {
	return []string{"studio"}, nil
}

// The test implements the publisher connection and identity provider. Forge
// performs manifest synchronization, role admission and exact-root resolution.
type workflowCatalogFixture struct {
	*artifactcohort.Publisher
	actor identity.VerifiedActor
}

func (f workflowCatalogFixture) Discover(context.Context) (artifactcohort.Manifest, error) {
	return f.Snapshot()
}

func (f workflowCatalogFixture) Fetch(_ context.Context, input artifactcohort.FetchInput) (*artifactcohort.Artifact, error) {
	if input.Tenant != f.actor.TenantID {
		return nil, artifactcohort.ErrDenied
	}
	return f.Get(input.Root)
}

func (f workflowCatalogFixture) Resolve(ctx context.Context) (authz.Facts, error) {
	if auth.EffectiveUserID(ctx) != f.actor.Subject {
		return authz.Facts{}, authz.ErrDenied
	}
	return authz.Facts{Issuer: f.actor.Issuer, Tenant: f.actor.TenantID, Subject: f.actor.Subject, ValidUntil: f.actor.ValidUntil}, nil
}

type hostWorkflowFixture struct {
	WorkflowCohort
}

func (hostWorkflowFixture) AdmitAttachment(context.Context, workflow.Principal, *workflow.Revision, workflow.AttachmentInput) (*workflow.AdmittedAttachment, error) {
	return nil, errors.New("fixture has no files")
}
func (hostWorkflowFixture) AuthorizeRead(_ context.Context, p workflow.Principal, _ string, policy string) (workflow.RunAccess, error) {
	if p.Subject != "user" || p.Scope.Account != "account" || policy != "account-review" {
		return workflow.RunAccess{}, workflow.ErrRunDenied
	}
	return workflow.RunAccess{}, nil
}
func (hostWorkflowFixture) AuthorizeCancellation(_ context.Context, p workflow.Principal, _, policy, owner string) (bool, error) {
	return p.Subject == "user" && p.Subject == owner && policy == "account-review", nil
}

func (hostWorkflowFixture) AuthorizeStepHistory(_ context.Context, p workflow.Principal, step workflow.StepHistoryAccess) (workflow.StepHistoryGrant, error) {
	return workflow.StepHistoryGrant{Visible: p.Subject == "user" && step.StepPolicy == "account-review"}, nil
}
func (hostWorkflowFixture) AuthorizeReference(context.Context, workflow.Principal, workflow.ReferenceAccess) (bool, error) {
	return false, nil
}
func (hostWorkflowFixture) AssignmentMemberships(context.Context, workflow.Principal) ([]workflow.Assignee, error) {
	return nil, nil
}
func (hostWorkflowFixture) AuthorizeTask(context.Context, workflow.Principal, workflow.TaskAccess) (bool, error) {
	return false, nil
}

// Each run owns its verification key and workspace. Requests reach the host
// with the same bearer authentication middleware as a deployed workflow.
func workflowTestAuth(t *testing.T) (*auth.Runtime, func(string) string) {
	t.Helper()
	root := t.TempDir()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	public, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	require.NoError(t, err)
	path := filepath.Join(root, "workflow-public.pem")
	require.NoError(t, os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: public}), 0600))
	cfg := "auth:\n  enabled: true\n  jwt:\n    enabled: true\n    rsa:\n      - " + path + "\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "config.yaml"), []byte(cfg), 0600))
	security, err := auth.NewRuntime(t.Context(), root, nil)
	require.NoError(t, err)
	require.NotNil(t, security)
	return security, func(subject string) string {
		claims := jwt.RegisteredClaims{Subject: subject, ExpiresAt: jwt.NewNumericDate(time.Now().Add(5 * time.Minute))}
		token, err := jwt.NewWithClaims(jwt.SigningMethodRS256, claims).SignedString(key)
		require.NoError(t, err)
		return token
	}
}

func TestWorkflowRuntimeRouteAndCohort(t *testing.T) {
	ctx := auth.InjectUser(t.Context(), "user")
	db, err := sql.Open("sqlite", "file:"+t.TempDir()+"/workflow.db?_pragma=foreign_keys(1)")
	require.NoError(t, err)
	defer db.Close()
	_, err = db.Exec(schema.Workflow)
	require.NoError(t, err)
	actor := identity.VerifiedActor{Issuer: "issuer", Subject: "user", TenantID: "tenant", AccountID: "account", IdentityRevision: "1", ValidUntil: time.Now().Add(time.Hour)}
	mgr, err := manager.New(workflowLocalProvider{})
	require.NoError(t, err)
	defer mgr.CloseConversation("")
	gateway := resources.NewGateway(mgr, func(context.Context) (identity.VerifiedActor, error) { return actor, nil }, func(context.Context, identity.VerifiedActor) error { return nil }, "host")
	defer gateway.Close()
	publisher := workflowCatalogFixture{Publisher: artifactcohort.NewPublisher(), actor: actor}
	const doc = `{"schemaVersion":1,"start":"draft","tasks":{"prepare":{"kind":"ai","outcomes":["ready"]},"finish":{"kind":"terminal"}},"steps":{"draft":{"task":"prepare","performer":{"kind":"agent","ref":"agent://example/agent","playbook":"playbook://example/playbook"},"transitions":{"ready":{"to":"done"}}},"done":{"task":"finish"}}}`
	roots := map[string]artifactcohort.RootRef{}
	for _, asset := range []struct {
		kind    string
		version uint64
		raw     string
	}{
		{"workflow", 7, doc},
		{"agent", 3, `{"id":"reviewer"}`},
		{"playbook", 9, `{"title":"Review"}`},
	} {
		uri := asset.kind + "://example/" + asset.kind
		published, _, err := publisher.Publish(ctx, artifactcohort.RootRef{URI: uri, Kind: asset.kind, Version: asset.version}, json.RawMessage(asset.raw), func(context.Context, json.RawMessage) error { return nil })
		require.NoError(t, err, uri)
		roots[asset.kind] = published.Root
	}
	policy := authz.Resource{Tenant: actor.TenantID, Kind: "cohort", ID: "review-team", Version: "logical"}
	documents := []authz.Document{{Resource: policy, Revision: 1, Policies: map[string]authz.Policy{artifactcohort.PolicyAction: {Mode: "protected", Rule: &authz.Rule{Kind: "subject", Value: actor.Subject}}}}}
	activate := func(refs ...artifactcohort.RootRef) {
		t.Helper()
		_, err := publisher.ReplaceCatalog(ctx, documents, []artifactcohort.Cohort{{Tenant: actor.TenantID, Name: "review-team", PolicyResource: policy, Roots: refs}}, publisher.Generation())
		require.NoError(t, err)
	}
	activate(roots["workflow"], roots["agent"])
	replica, err := artifactcohort.NewReplica(artifactcohort.Config{Enabled: true, Source: "studio", Tenant: actor.TenantID, Account: actor.AccountID, Caller: publisher, Facts: publisher, SessionKey: func(ctx context.Context) (string, error) {
		subject := auth.EffectiveUserID(ctx)
		if subject == "" {
			return "", authz.ErrDenied
		}
		return subject, nil
	}})
	require.NoError(t, err)
	require.NoError(t, replica.Sync(ctx))
	source, err := artifactcohort.NewMetadataSource(replica, []string{"example"})
	require.NoError(t, err)
	require.NoError(t, gateway.RegisterPublishedMetadataSource(resources.Connection{Name: "studio", ProviderIdentity: "studio"}, []string{"example"}, source))
	cohort := WorkflowCohort{Gateway: gateway, AuthorizeStart: func(_ context.Context, p workflow.Principal, _ identity.ResolvedResource) (string, error) {
		if p.Subject != actor.Subject || p.Scope.Account != actor.AccountID {
			return "", identity.ErrResourceDenied
		}
		return "account-review", nil
	}}
	principal := workflow.Principal{Subject: actor.Subject, Scope: workflow.Scope{Issuer: actor.Issuer, Tenant: actor.TenantID, Account: actor.AccountID, Workspace: "workspace"}}
	request := workflow.StartRequest{URI: roots["workflow"].URI}
	unselected, err := cohort.Admit(ctx, principal, request)
	require.ErrorContains(t, err, "read published playbook "+roots["playbook"].URI)
	require.Nil(t, unselected)
	activate(roots["workflow"], roots["agent"], roots["playbook"])
	require.NoError(t, replica.Sync(ctx))
	rev, err := cohort.Admit(ctx, principal, request)
	require.NoError(t, err)
	require.Equal(t, "7", rev.Revision)
	pin := rev.Executors["draft"]
	require.Equal(t, roots["workflow"].Hash, artifactcohort.Hash(rev.Document))
	require.Equal(t, roots["agent"].Hash, pin.AgentHash)
	require.Equal(t, roots["playbook"].Hash, pin.PlaybookHash)
	options := WorkflowOptions{ExternalWorker: true, Bind: func(context.Context, *executor.Runtime) (*sql.DB, workflow.Host, error) {
		return db, hostWorkflowFixture{cohort}, nil
	}, ResolveScope: func(_ context.Context, subject string) (workflow.Scope, error) {
		if subject != actor.Subject {
			return workflow.Scope{}, authz.ErrDenied
		}
		return principal.Scope, nil
	}}
	security, sign := workflowTestAuth(t)
	settings, err := loadWorkflowTestSettings(t, "workflow: {enabled: true, connectorRef: test}\nconnectors:\n  test: {driver: sqlite, dsn: 'file:"+filepath.Join(t.TempDir(), "managed.db")+"'}")
	require.NoError(t, err)
	_, _, err = settings.mountWorkflow(t.Context(), http.NotFoundHandler(), nil, security, options, true)
	require.ErrorContains(t, err, "conflicts")
	managed := options
	managed.Bind = func(context.Context, *executor.Runtime) (*sql.DB, workflow.Host, error) {
		return nil, hostWorkflowFixture{cohort}, nil
	}
	_, stop, err := settings.mountWorkflow(t.Context(), http.NotFoundHandler(), nil, security, managed, true)
	require.NoError(t, err)
	stop()
	handler, closeRuntime, err := (workflowSettings{}).mountWorkflow(t.Context(), http.NotFoundHandler(), nil, security, options, true)
	require.NoError(t, err)
	defer closeRuntime()
	endpoint := httptest.NewServer(handler)
	defer endpoint.Close()
	call := func(bearer, method, name string, args any) (int, map[string]any) {
		params := map[string]any{"_meta": map[string]any{"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": map[string]any{}}}
		if name != "" {
			params["name"] = name
			params["arguments"] = args
		}
		raw, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": "test", "method": method, "params": params})
		require.NoError(t, err)
		r, err := http.NewRequestWithContext(t.Context(), http.MethodPost, endpoint.URL+workflowEndpoint, bytes.NewReader(raw))
		require.NoError(t, err)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Accept", "application/json")
		r.Header.Set("MCP-Protocol-Version", "2026-07-28")
		r.Header.Set("Mcp-Method", method)
		if name != "" {
			r.Header.Set("Mcp-Name", name)
		}
		if bearer != "" {
			r.Header.Set("Authorization", "Bearer "+bearer)
		}
		resp, err := endpoint.Client().Do(r)
		require.NoError(t, err)
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return resp.StatusCode, nil
		}
		var parsed map[string]any
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&parsed))
		return resp.StatusCode, parsed
	}
	status, _ := call("", "tools/list", "", nil)
	assert.Equal(t, 401, status)
	status, _ = call("invalid-token", "tools/list", "", nil)
	require.Equal(t, http.StatusUnauthorized, status)
	status, denied := call(sign("outside"), "tools/call", "workflow_list_runs", map[string]any{})
	require.Equal(t, http.StatusOK, status)
	require.Equal(t, float64(-32001), denied["error"].(map[string]any)["code"])
	token := sign(actor.Subject)
	status, inventory := call(token, "tools/list", "", nil)
	require.Equal(t, 200, status)
	require.NotNil(t, inventory["result"], "%v", inventory)
	var names []string
	for _, tool := range inventory["result"].(map[string]any)["tools"].([]any) {
		names = append(names, tool.(map[string]any)["name"].(string))
	}
	assert.ElementsMatch(t, []string{"workflow_start", "workflow_cancel", "workflow_get_run", "workflow_get_step_run", "workflow_list_runs", "workflow_list_assignments", "workflow_count_assignments", "workflow_get_assignment", "workflow_respond"}, names)
	_, inbox := call(token, "tools/call", "workflow_count_assignments", map[string]any{})
	require.Nil(t, inbox["error"], "%v", inbox)
	assert.Equal(t, map[string]any{"count": float64(0)}, inbox["result"].(map[string]any)["structuredContent"])
	_, result := call(token, "tools/call", "workflow_start", map[string]any{"uri": "workflow://example/workflow", "key": "once"})
	require.Nil(t, result["error"], "%v", result)
	_, listed := call(token, "tools/call", "workflow_list_runs", map[string]any{"uri": "workflow://example/workflow", "status": "running"})
	require.Nil(t, listed["error"], "%v", listed)
	rows := listed["result"].(map[string]any)["structuredContent"].(map[string]any)["runs"].([]any)
	require.Len(t, rows, 1)
	assert.Equal(t, result["result"].(map[string]any)["structuredContent"].(map[string]any)["id"], rows[0].(map[string]any)["id"])
	var revision, agent, playbook, visitID string
	require.NoError(t, db.QueryRow("SELECT r.definition_revision,s.executor_agent_revision,s.playbook_revision,s.visit_id FROM workflow_run r JOIN workflow_step_run s ON s.run_id=r.run_id").Scan(&revision, &agent, &playbook, &visitID))
	assert.Equal(t, []string{"7", "3", "9"}, []string{revision, agent, playbook})
	_, detail := call(token, "tools/call", "workflow_get_step_run", map[string]any{"runId": rows[0].(map[string]any)["id"], "visitId": visitID})
	require.Nil(t, detail["error"], "%v", detail)
	got := detail["result"].(map[string]any)["structuredContent"].(map[string]any)
	assert.Equal(t, []any{visitID, "draft", float64(1)}, []any{got["visitId"], got["step"], got["visit"]})
	assert.NotContains(t, got, "note")
	_, cancelled := call(token, "tools/call", "workflow_cancel", map[string]any{"runId": rows[0].(map[string]any)["id"], "expectedVersion": 1})
	require.Nil(t, cancelled["error"], "%v", cancelled)
	receipt := cancelled["result"].(map[string]any)["structuredContent"].(map[string]any)
	assert.Equal(t, []any{"cancelled", float64(2), []any{}}, []any{receipt["status"], receipt["version"], receipt["reconcile"]})
}
