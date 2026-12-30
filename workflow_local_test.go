package agently

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/viant/afs"
	"github.com/viant/agently-core/app/executor"
	appserver "github.com/viant/agently-core/app/server"
	"github.com/viant/agently-core/app/store/data"
	"github.com/viant/agently-core/genai/llm"
	"github.com/viant/agently-core/protocol/tool"
	"github.com/viant/agently-core/service/auth"
	"github.com/viant/agently-core/service/resource/provider/user"
	"github.com/viant/agently-core/workspace"
	wscfg "github.com/viant/agently-core/workspace/config"
	"github.com/viant/agently/bootstrap"
	"github.com/viant/fluxor/workflow"
	"github.com/viant/mcp-protocol/schema"
	"github.com/viant/mcp/client/auth/link"
)

type localPlanningModel struct {
	mu      sync.Mutex
	prompts []string
}

func (m *localPlanningModel) Find(context.Context, string) (llm.Model, error) { return m, nil }
func (m *localPlanningModel) Implements(string) bool                          { return false }
func (m *localPlanningModel) Generate(ctx context.Context, req *llm.GenerateRequest) (*llm.GenerateResponse, error) {
	body, err := json.Marshal(req.Messages)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.prompts = append(m.prompts, string(body))
	content := "Proposed brief for the export."
	if strings.Contains(string(body), "Plan a presentation for human review") {
		content = "1. Export scope 2. Rollout 3. Support"
	}
	if strings.Contains(string(body), "Write the final slides") {
		content = `{"title":"CSV export","slides":[{"title":"Scope","points":["Filter orders","Export the result"]},{"title":"Rollout","points":["Pilot","Evaluate"]},{"title":"Support","points":["Track errors","Resolve issues"]}]}`
	}
	if strings.Contains(string(body), "Review the feature brief against the original idea") {
		content = "Reviewed plan with tests for the export."
	}
	return &llm.GenerateResponse{Model: "fixture", Choices: []llm.Choice{{Message: llm.Message{Role: llm.RoleAssistant, Content: content}, FinishReason: "stop"}}}, nil
}
func (m *localPlanningModel) requests() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.prompts...)
}

func TestDefaultWorkflowWithHumanReview(t *testing.T) {
	t.Run("configured", func(t *testing.T) {
		exerciseLocalWorkflow(t, false, false, "sqlite")
	})
	t.Run("mysql", func(t *testing.T) {
		if os.Getenv("AGENTLY_TEST_WORKFLOW_MYSQL_DSN") == "" {
			t.Skip("requires isolated Core and Fluxor test database")
		}
		exerciseLocalWorkflow(t, false, false, "mysql")
	})
	t.Run("presentation", func(t *testing.T) { exerciseLocalWorkflow(t, false, true, "") })
	t.Run("bundled", func(t *testing.T) { exerciseLocalWorkflow(t, false, false, "") })
	t.Run("personal", func(t *testing.T) { exerciseLocalWorkflow(t, true, false, "") })
}

// Only the model is scripted. Exercise canonical local login, native personal
// authoring, Fluxor persistence, approval and the two real Core turns.
func exerciseLocalWorkflow(t *testing.T, personal, presentation bool, target string) {
	root := t.TempDir()
	old := workspace.Root()
	t.Setenv("AGENTLY_WORKSPACE", root)
	t.Setenv("AGENTLY_RUNTIME_ROOT", filepath.Join(root, "runtime"))
	t.Setenv("AGENTLY_STATE_PATH", filepath.Join(root, "runtime", "state"))
	t.Setenv("AGENTLY_DB_PATH", "")
	t.Setenv("AGENTLY_DB_DSN", "")
	t.Setenv("AGENTLY_DB_DRIVER", "")
	t.Setenv("AGENTLY_DB_SECRETS", "")
	if target == "mysql" {
		t.Setenv("AGENTLY_DB_DRIVER", "mysql")
		t.Setenv("AGENTLY_DB_DSN", os.Getenv("AGENTLY_TEST_WORKFLOW_MYSQL_DSN"))
		if os.Getenv("AGENTLY_TEST_WORKFLOW_MYSQL_SECRETS") != "" {
			t.Setenv("AGENTLY_DB_SECRETS", "${env.AGENTLY_TEST_WORKFLOW_MYSQL_SECRETS}")
		}
	}
	workspace.SetRoot(root)
	bootstrap.SetBootstrapHook()
	t.Cleanup(func() { workspace.SetBootstrapHook(nil); workspace.SetRoot(old) })
	workspace.EnsureDefault(afs.New())
	require.FileExists(t, filepath.Join(root, "workflows/default/feature-plan.json"))
	for _, path := range []string{"extension/forge/windows/featurePlan/shared/main.js", "extension/forge/windows/featurePlan/shared/main.yaml", "extension/forge/datasources/featurePlanForm.yaml", "ui/layout.yaml"} {
		require.FileExists(t, filepath.Join(root, path))
	}
	cfgPath := filepath.Join(root, "config.yaml")
	if target != "" {
		raw, err := os.ReadFile(cfgPath)
		require.NoError(t, err)
		extra := "\nworkflow: {enabled: true, connectorRef: agently}\n"
		if target == "sqlite" {
			t.Setenv("Example_Secret", filepath.Join(root, "example.json"))
			t.Setenv("TEST_WORKFLOW_DIR", root)
			require.NoError(t, os.WriteFile(os.Getenv("Example_Secret"), []byte(`{"Username":"fixture"}`), 0600))
			extra = `
workflow: {enabled: true, mode: embedded, connectorRef: example}
connectors:
  example:
    driver: sqlite
    dsn: 'file:${TEST_WORKFLOW_DIR}/${Username}.db'
    secrets: '${env.Example_Secret}'
`
		}
		require.NoError(t, os.WriteFile(cfgPath, append(raw, extra...), 0600))
	}
	model := &localPlanningModel{}
	build := func() *executor.Runtime {
		config, err := wscfg.Load(root)
		require.NoError(t, err)
		settings, err := readWorkflowSettings(config)
		require.NoError(t, err)
		rt, _, _, err := appserver.BuildWorkspaceRuntime(t.Context(), appserver.RuntimeOptions{WorkspaceRoot: root, SkipRegistryInitialize: true, ConfigureBuilder: func(ctx context.Context, b *executor.Builder) error {
			b.WithModelFinder(model).WithLocalMCPRegistration(settings.registerWorkspaceWorkflow)
			return nil
		}})
		require.NoError(t, err)
		require.True(t, rt.MCPManager.IsLocalClient("workflow"))
		return rt
	}
	rt := build()
	if target != "" {
		require.NoFileExists(t, filepath.Join(workspace.RuntimeRoot(), "db", "workflows.db"))
	}
	if target == "sqlite" {
		require.FileExists(t, filepath.Join(root, "fixture.db"))
	}
	t.Cleanup(func() { require.NoError(t, rt.Close(context.Background())) })
	authority, err := auth.NewRuntime(t.Context(), root, rt.Native)
	require.NoError(t, err)
	var ctx context.Context
	login := auth.WithAuthProtection(http.HandlerFunc(func(_ http.ResponseWriter, req *http.Request) { ctx = req.Context() }), authority)
	first := httptest.NewRecorder()
	login.ServeHTTP(first, httptest.NewRequest("GET", "/v1/workspace/layout", nil).WithContext(t.Context()))
	reqLogin := httptest.NewRequest("GET", "/v1/workspace/layout", nil).WithContext(t.Context())
	require.NotEmpty(t, first.Result().Cookies())
	reqLogin.AddCookie(first.Result().Cookies()[0])
	login.ServeHTTP(httptest.NewRecorder(), reqLogin)
	require.NotEmpty(t, auth.CanonicalUserID(ctx))
	require.Equal(t, "devuser", auth.EffectiveUserID(ctx))
	peer := link.WithCanonicalUserID(link.WithProvider(auth.InjectUser(t.Context(), "other"), "local"), "other-id")
	call := func(c context.Context, name string, args map[string]any, out any) error {
		cli, err := rt.MCPManager.Get(c, "", "workflow")
		if err != nil {
			return err
		}
		resp, err := cli.CallTool(c, &schema.CallToolRequestParams{Name: name, Arguments: args})
		if err != nil {
			return err
		}
		if resp.IsError != nil && *resp.IsError {
			return workflow.ErrRunDenied
		}
		raw, err := json.Marshal(resp.StructuredContent)
		if err != nil {
			return err
		}
		return json.Unmarshal(raw, out)
	}
	for _, binding := range []struct{ actor, book string }{{"chatter", "feature-brief"}, {"coder", "feature-review"}} {
		pin, _, err := (&workspaceWorkflow{rt: rt}).executor(ctx, binding.actor, "playbook://workspace/"+binding.book, "")
		require.NoError(t, err)
		require.NotEmpty(t, pin.PlaybookHash)
	}
	var run workflow.Summary
	args := map[string]any{"uri": localWorkflowURI, "inputs": map[string]any{"idea": "Export orders to CSV"}, "key": "first"}
	if presentation {
		args["uri"] = "workflow://default/presentation"
		args["inputs"] = map[string]any{"document": "Export orders to CSV", "brief": "Launch presentation", "outlineSkill": "skill://workspace/presentation-outline/SKILL.md", "slidesSkill": "skill://workspace/presentation-writer/SKILL.md"}
	}
	if personal {
		svc := auth.NewWorkspaceTools(authority)
		svc.Definitions = &user.DefinitionTools{Resources: rt.PersonalResources, Preferences: authority.WorkspacePreferences}
		require.NoError(t, tool.AddInternalService(rt.Registry, svc))
		manage := func(a map[string]any) user.DefinitionResponse {
			t.Helper()
			raw, err := rt.Registry.Execute(ctx, "my_workspace:resource", a)
			require.NoError(t, err)
			var out user.DefinitionResponse
			require.NoError(t, json.Unmarshal([]byte(raw), &out))
			return out
		}
		create := func(kind, title string, definition any) string {
			t.Helper()
			out := manage(map[string]any{"action": "create", "kind": kind, "title": title, "definition": definition, "idempotencyKey": kind + "-create"})
			require.NotNil(t, out.Resource)
			return out.Resource.URI
		}
		personalBook := create("playbook", "Launch Writer", map[string]any{"schemaVersion": 1, "profile": map[string]any{"id": "launch-writer", "instructions": "Draft a feature brief using the project name April Forecast.", "execution": map[string]bool{"disableTools": true, "disablePlanner": true, "disableDelegation": true}}})
		personalSkill := create("skill", "Risk Check", map[string]any{"schemaVersion": 1, "document": "---\nname: risk-check\ndescription: Include delivery risks.\n---\nInclude a Citrus Checklist section."})
		template := manage(map[string]any{"action": "get", "uri": localWorkflowURI})
		var graph workflow.Definition
		require.NoError(t, json.Unmarshal(template.Definition, &graph))
		graph.Steps["brief"].Performer.Playbook = personalBook
		graph.Steps["brief"].Inputs["skillURI"] = "skillURI"
		args["uri"] = create("workflow", "Shop Launch", graph)
		args["inputs"].(map[string]any)["skillURI"] = personalSkill
		require.Empty(t, model.requests())
		require.Error(t, call(peer, "workflow_start", args, &run))
	}
	require.Error(t, call(t.Context(), "workflow_start", args, &run))
	require.NoError(t, call(ctx, "workflow_start", args, &run))
	require.NotEmpty(t, run.ID)
	var page workflow.AssignmentPage
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		require.NoError(c, call(ctx, "workflow_list_assignments", map[string]any{}, &page))
		require.Len(c, page.Tasks, 1)
	}, 20*time.Second, 300*time.Millisecond)
	require.Len(t, model.requests(), 1)
	if presentation {
		require.Contains(t, model.requests()[0], "Plan a presentation for human review")
		require.Contains(t, model.requests()[0], "Write for the intended audience")
	} else {
		require.Contains(t, model.requests()[0], "Draft a feature brief")
	}
	require.Contains(t, model.requests()[0], "Export orders to CSV")
	if personal {
		require.Contains(t, model.requests()[0], "April Forecast")
		require.Contains(t, model.requests()[0], "Citrus Checklist")
	}
	require.NoError(t, rt.Close(t.Context()))
	rt = build()
	var other workflow.AssignmentCount
	require.NoError(t, call(peer, "workflow_count_assignments", map[string]any{}, &other))
	require.Zero(t, other.Count)
	var detail workflow.AssignmentDetail
	require.NoError(t, call(ctx, "workflow_get_assignment", map[string]any{"id": page.Tasks[0].ID}, &detail))
	require.Len(t, detail.References, 1)
	require.False(t, detail.ReviewIncomplete)
	response := map[string]any{"taskId": detail.ID, "key": "choice", "outcome": "approve", "reviewHash": detail.ReviewHash, "expectedStepVersion": detail.StepVersion}
	var receipt workflow.DecisionReceipt
	require.Error(t, call(ctx, "workflow_respond", response, &receipt))
	if presentation {
		require.Equal(t, "outline", detail.References[0].Port)
	}
	handler := withWorkspaceDecision(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.NoError(t, call(r.Context(), "workflow_respond", response, &receipt))
	}), "agently_session")
	req := httptest.NewRequest("POST", "/v1/tools/workflow:workflow_respond/execute", nil).WithContext(ctx)
	req.AddCookie(&http.Cookie{Name: "agently_session", Value: "synthetic"})
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	handler.ServeHTTP(httptest.NewRecorder(), req)
	require.Equal(t, run.ID, receipt.RunID)
	handler.ServeHTTP(httptest.NewRecorder(), req)
	if presentation {
		require.EventuallyWithT(t, func(c *assert.CollectT) {
			page = workflow.AssignmentPage{}
			require.NoError(c, call(ctx, "workflow_list_assignments", map[string]any{}, &page))
			require.Len(c, page.Tasks, 1)
			require.NotEqual(c, detail.ID, page.Tasks[0].ID)
		}, 20*time.Second, 300*time.Millisecond)
		require.Len(t, model.requests(), 2)
		require.Contains(t, model.requests()[1], "1. Export scope")
		require.Contains(t, model.requests()[1], "Keep the approved order")
		require.NoError(t, rt.Close(t.Context()))
		rt = build()
		var slides workflow.AssignmentDetail
		require.NoError(t, call(ctx, "workflow_get_assignment", map[string]any{"id": page.Tasks[0].ID}, &slides))
		require.Len(t, slides.References, 1)
		require.Equal(t, "slides", slides.References[0].Port)
		response = map[string]any{"taskId": slides.ID, "key": "accept", "outcome": "approve", "reviewHash": slides.ReviewHash, "expectedStepVersion": slides.StepVersion}
		require.Error(t, call(ctx, "workflow_respond", response, &receipt))
		require.Error(t, call(peer, "workflow_get_assignment", map[string]any{"id": slides.ID}, &detail))
		handler.ServeHTTP(httptest.NewRecorder(), req)
		handler.ServeHTTP(httptest.NewRecorder(), req)
	}
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		require.NoError(c, call(ctx, "workflow_get_run", map[string]any{"id": run.ID}, &run))
		require.Equal(c, "completed", run.Status)
	}, 20*time.Second, 300*time.Millisecond)
	if presentation {
		require.Equal(t, "deck_accepted", run.BusinessState)
		require.Len(t, model.requests(), 2)
		var completed workflow.AssignmentPage
		require.NoError(t, call(ctx, "workflow_list_assignments", map[string]any{"status": "completed"}, &completed))
		require.Len(t, completed.Tasks, 2)
		return
	}
	require.Equal(t, "plan_ready", run.BusinessState)
	require.Len(t, model.requests(), 2)
	require.Contains(t, model.requests()[1], "Review the feature brief")
	require.Contains(t, model.requests()[1], "Proposed brief for the export.")
	require.NoError(t, call(ctx, "workflow_count_assignments", map[string]any{}, &other))
	require.Zero(t, other.Count)
	for _, ref := range run.References {
		if ref.Port != "plan" {
			continue
		}
		msg, err := rt.Data.GetMessage(ctx, ref.Target, nil, data.WithPrincipal("devuser"))
		require.NoError(t, err)
		require.Contains(t, *msg.Content, "Reviewed plan")
		return
	}
	t.Fatal("plan was not linked to the completed workflow")
}
