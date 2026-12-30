package agently

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/viant/agently-core/app/executor"
	"github.com/viant/agently-core/app/store/data"
	message "github.com/viant/agently-core/model/message"
	turn "github.com/viant/agently-core/model/turn"
	identity "github.com/viant/agently-core/protocol/resource"
	useruri "github.com/viant/agently-core/protocol/resource/user"
	"github.com/viant/agently-core/protocol/skill"
	agruntime "github.com/viant/agently-core/runtime"
	agentsvc "github.com/viant/agently-core/service/agent"
	"github.com/viant/agently-core/service/auth"
	"github.com/viant/agently-core/service/resource"
	"github.com/viant/agently-core/workspace"
	"github.com/viant/fluxor/schema"
	"github.com/viant/fluxor/workflow"
	workflowmcp "github.com/viant/fluxor/workflow/mcp"
	"github.com/viant/mcp/client/auth/link"
	_ "modernc.org/sqlite"
)

const localWorkflowURI = "workflow://default/feature-plan"

// The sample belongs to the local workspace. Managed installations continue
// to supply their own authorities and workflow store via WorkflowOptions.
type workspaceWorkflow struct {
	rt          *executor.Runtime
	workspaceID string
	definitions map[string]workspaceDefinition
}

type workspaceDefinition struct {
	title       string
	document    json.RawMessage
	graph       *workflow.Definition
	fingerprint [32]byte
}

func registerWorkspaceWorkflow(ctx context.Context, rt *executor.Runtime) (func(context.Context) error, error) {
	if rt.AuthConfig == nil || !rt.AuthConfig.IsLocalAuth() {
		return nil, nil
	}
	root := rt.Store.Root()
	// Each workspace runtime owns one immutable catalog. Its provider and
	// dispatch path share the same bytes and revision until the next restart.
	dir := filepath.Join(root, "workflows", "default")
	entries, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read default workflows: %w", err)
	}
	host := &workspaceWorkflow{rt: rt, workspaceID: fmt.Sprintf("%x", sha256.Sum256([]byte(root))), definitions: make(map[string]workspaceDefinition)}
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(entry.Name(), ".json")
		uri := "workflow://default/" + id
		raw, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", uri, err)
		}
		graph, err := workflow.DecodeDefinition(raw)
		if err != nil {
			return nil, fmt.Errorf("decode %s: %w", uri, err)
		}
		var meta struct {
			Title string `json:"title"`
		}
		if err = json.Unmarshal(raw, &meta); err != nil {
			return nil, fmt.Errorf("read title for %s: %w", uri, err)
		}
		if meta.Title == "" {
			meta.Title = strings.ReplaceAll(id, "-", " ")
		}
		host.definitions[uri] = workspaceDefinition{meta.Title, raw, graph, sha256.Sum256(raw)}
	}
	if len(host.definitions) == 0 {
		return nil, nil
	}
	if err = host.ensureLocalOwner(ctx); err != nil {
		return nil, fmt.Errorf("initialize local workspace owner: %w", err)
	}
	db, err := openWorkspaceWorkflowDB(ctx, workspace.RuntimeRoot())
	if err != nil {
		return nil, err
	}
	store, err := workflow.NewDatabase(ctx, db)
	if err != nil {
		db.Close()
		return nil, err
	}
	svc, err := workflow.NewService(store, host)
	if err != nil {
		store.Close(ctx)
		db.Close()
		return nil, err
	}
	workerCtx, cancel := context.WithCancel(ctx)
	server, err := workflowmcp.New(workerCtx, svc, host.principal)
	if err == nil {
		err = host.register(ctx, server)
	}
	if err != nil {
		cancel()
		svc.Close(ctx)
		db.Close()
		return nil, err
	}
	done := make(chan struct{})
	go runWorkflowWorker(workerCtx, svc, 5*time.Minute, time.Second, done)
	return func(closeCtx context.Context) error {
		cancel()
		<-done
		return errors.Join(svc.Close(closeCtx), db.Close())
	}, nil
}

// Use Fluxor's embedded schema on a private local SQLite file. A transaction
// serializes two hosts bootstrapping the same runtime directory.
func openWorkspaceWorkflowDB(ctx context.Context, root string) (*sql.DB, error) {
	dir := filepath.Join(root, "db")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	uri := url.URL{Scheme: "file", Path: filepath.Join(dir, "workflows.db"), RawQuery: "_txlock=immediate&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return nil, err
	}
	if err = initializeWorkflowSchema(ctx, db); err != nil {
		db.Close()
		return nil, fmt.Errorf("initialize local workflow storage: %w", err)
	}
	return db, nil
}

func initializeWorkflowSchema(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	switch version {
	case 0:
		if _, err = tx.ExecContext(ctx, schema.Workflow); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "PRAGMA user_version=1"); err != nil {
			return err
		}
	case 1:
	default:
		return fmt.Errorf("unsupported workflow schema version %d", version)
	}
	return tx.Commit()
}

func (h *workspaceWorkflow) principal(ctx context.Context) (workflow.Principal, error) {
	subject := auth.EffectiveUserID(ctx)
	if subject == "" || auth.VerifiedProvider(ctx) != "local" {
		return workflow.Principal{}, workflow.ErrRunDenied
	}
	tenant := auth.CanonicalUserID(ctx)
	if tenant == "" {
		return workflow.Principal{}, workflow.ErrRunDenied
	}
	return workflow.Principal{Subject: subject, Scope: workflow.Scope{
		Issuer: "local", Tenant: tenant, Account: subject, Workspace: h.workspaceID,
	}}, nil
}

// Auto-login can establish a local session before its backing user exists.
// Register the configured default with the same Datly user service as login.
// Never adopt an existing account from another provider.
func (h *workspaceWorkflow) ensureLocalOwner(ctx context.Context) error {
	name := strings.TrimSpace(h.rt.AuthConfig.DefaultUsername)
	if name == "" {
		return nil
	}
	users := auth.NewDatlyUserService(h.rt.Native)
	existing, err := users.GetByUsername(ctx, name)
	if err != nil {
		return err
	}
	if existing != nil {
		if existing.Provider != "local" || existing.Disabled || existing.Subject != "" && existing.Subject != name {
			return workflow.ErrRunDenied
		}
		if existing.Subject == name {
			return nil
		}
	}
	_, err = users.UpsertWithProvider(ctx, name, name, "", "local", name)
	return err
}

func (h *workspaceWorkflow) Admit(ctx context.Context, p workflow.Principal, req workflow.StartRequest) (*workflow.Revision, error) {
	definition, bundled := h.definitions[req.URI]
	raw, graph, fingerprint, provider := definition.document, definition.graph, definition.fingerprint, workflowProvider
	if bundled && req.URI == localWorkflowURI {
		if idea, ok := req.Inputs["idea"].(string); !ok || strings.TrimSpace(idea) == "" {
			return nil, fmt.Errorf("enter a feature idea")
		}
	} else if !bundled {
		uri, err := identity.ParseResourceURI(req.URI)
		if err != nil || uri.Kind != "workflow" || uri.Namespace != useruri.Namespace {
			return nil, workflow.ErrRunDenied
		}
		selected, err := resource.ResolveDefinition[json.RawMessage](ctx, h.rt.PrimitiveProviders, "workflow", req.URI, nil)
		if err != nil {
			return nil, fmt.Errorf("resolve personal workflow: %w", err)
		}
		raw, provider = selected.Definition, selected.ResolvedResource.ProviderIdentity
		graph, err = workflow.DecodeDefinition(raw)
		if err != nil {
			return nil, fmt.Errorf("decode personal workflow: %w", err)
		}
		fingerprint = sha256.Sum256(raw)
	}
	rev := hex.EncodeToString(fingerprint[:])
	result := &workflow.Revision{Provider: provider, URI: req.URI, Revision: rev, Fingerprint: fingerprint,
		Document: raw, SnapshotRef: req.URI + "@" + rev, PolicyRef: p.Subject, Executors: map[string]workflow.ExecutorPin{}}
	for id, step := range graph.Steps {
		switch graph.Tasks[step.Task].Kind {
		case "terminal":
			continue
		case "human":
			if step.Performer == nil || step.Performer.Kind != ownerRole.Kind || step.Performer.Ref != ownerRole.Key {
				return nil, fmt.Errorf("local human tasks require the owner role")
			}
			continue
		case "ai":
			task := graph.Tasks[step.Task]
			if step.Performer == nil || len(task.Outcomes) != 1 || task.Outcomes[0] != "done" {
				return nil, fmt.Errorf("local AI step %q needs a performer and the done outcome", id)
			}
			for _, kind := range task.Outputs {
				if kind != "string" && kind != "document" {
					return nil, fmt.Errorf("local AI step %q can only return text or documents", id)
				}
			}
			for _, key := range step.Inputs {
				if _, ok := req.Inputs[key]; !ok {
					return nil, fmt.Errorf("missing input %q for step %q", key, id)
				}
			}
		default:
			return nil, fmt.Errorf("unsupported local task kind %q", graph.Tasks[step.Task].Kind)
		}
		var skillURI string
		if key, ok := step.Inputs["skillURI"]; ok {
			skillURI, ok = req.Inputs[key].(string)
			if !ok || skillURI == "" {
				return nil, fmt.Errorf("missing skill URI input %q", key)
			}
		}
		if _, ok := step.InputsFromSteps["skillURI"]; ok {
			return nil, fmt.Errorf("skillURI must be selected at start")
		}
		pin, _, err := h.executor(ctx, step.Performer.Ref, step.Performer.Playbook, skillURI)
		if err != nil {
			return nil, fmt.Errorf("pin workflow step %q: %w", id, err)
		}
		result.Executors[id] = pin
	}
	return result, nil
}

func (h *workspaceWorkflow) executor(ctx context.Context, agentID, playbook, skillURI string) (workflow.ExecutorPin, *skill.ActivationContext, error) {
	agent, err := h.rt.Agent.Finder().Find(ctx, agentID)
	if err != nil {
		return workflow.ExecutorPin{}, nil, err
	}
	if playbook == "" {
		return workflow.ExecutorPin{}, nil, fmt.Errorf("a local AI step requires a playbook")
	}
	profile, err := resource.NewPlaybookReader(h.rt.PrimitiveProviders).Load(ctx, playbook)
	if err != nil {
		return workflow.ExecutorPin{}, nil, err
	}
	if profile.Execution == nil || !profile.Execution.DisableTools || !profile.Execution.DisableDelegation || len(profile.Bootstrap) != 0 {
		return workflow.ExecutorPin{}, nil, fmt.Errorf("local workflow playbooks must disable tools and delegation and omit bootstrap calls")
	}
	var active *skill.ActivationContext
	if skillURI != "" {
		ref, err := identity.ParseResourceURI(skillURI)
		if err != nil || ref.Kind != "skill" || (ref.Namespace != useruri.Namespace && ref.Namespace != "workspace") {
			return workflow.ExecutorPin{}, nil, identity.ErrResource
		}
		selector := skillURI
		if ref.Namespace == "workspace" {
			// Resolve bundled skills through the registered local skill service.
			selector = strings.TrimSuffix(ref.Name, "/SKILL.md")
			if strings.ContainsAny(selector, "/:") || selector == "" {
				return workflow.ExecutorPin{}, nil, identity.ErrResource
			}
		}
		item, err := h.rt.Skills.GetVisible(ctx, agent, selector)
		if err != nil {
			return workflow.ExecutorPin{}, nil, err
		}
		active = &skill.ActivationContext{Name: skillURI, Mode: "inline", Body: item.Body}
	}
	raw, err := json.Marshal([]any{agent, active})
	if err != nil {
		return workflow.ExecutorPin{}, nil, err
	}
	hash := fmt.Sprintf("%x", sha256.Sum256(raw))
	return workflow.ExecutorPin{AgentURI: agentID, AgentProvider: "workspace", AgentHash: hash, AgentRevision: hash,
		PlaybookURI: profile.ResourceURI, PlaybookProvider: profile.ResourceProviderIdentity, PlaybookHash: profile.ResourceFingerprint, PlaybookRevision: profile.ResourceFingerprint}, active, nil
}

func (h *workspaceWorkflow) AuthorizeRead(_ context.Context, p workflow.Principal, _ string, policy string) (workflow.RunAccess, error) {
	if p.Subject == "" || p.Subject != policy || p.Subject != p.Scope.Account || p.Scope.Workspace != h.workspaceID {
		return workflow.RunAccess{}, workflow.ErrRunDenied
	}
	return workflow.RunAccess{ReadPrivateAttachments: true}, nil
}

func (h *workspaceWorkflow) AuthorizeCancellation(ctx context.Context, p workflow.Principal, id, policy, owner string) (bool, error) {
	_, err := h.AuthorizeRead(ctx, p, id, policy)
	return p.Subject == owner, err
}

func (h *workspaceWorkflow) AuthorizeStepHistory(ctx context.Context, p workflow.Principal, step workflow.StepHistoryAccess) (workflow.StepHistoryGrant, error) {
	_, err := h.AuthorizeRead(ctx, p, step.RunID, step.RunPolicy)
	return workflow.StepHistoryGrant{Visible: err == nil, ReadOutcome: err == nil, ReadNote: err == nil}, err
}

var ownerRole = workflow.Assignee{Kind: "role", Key: "owner"}

func (h *workspaceWorkflow) AssignmentMemberships(_ context.Context, p workflow.Principal) ([]workflow.Assignee, error) {
	if p.Subject != p.Scope.Account {
		return nil, workflow.ErrRunDenied
	}
	return []workflow.Assignee{ownerRole}, nil
}

func (h *workspaceWorkflow) AuthorizeTask(ctx context.Context, p workflow.Principal, task workflow.TaskAccess) (bool, error) {
	_, err := h.AuthorizeRead(ctx, p, task.RunID, task.RunPolicy)
	return task.Assignee == ownerRole && task.StepPolicy == p.Subject, err
}

type workspaceDecisionKey struct{}

func (h *workspaceWorkflow) AuthorizeHumanDecision(ctx context.Context, p workflow.Principal, task workflow.TaskAccess) (bool, error) {
	if ctx.Value(workspaceDecisionKey{}) != true || auth.RuntimeUserFromContext(ctx) == nil {
		return false, nil
	}
	return h.AuthorizeTask(ctx, p, task)
}

// Only a direct same-origin browser POST to this one tool can carry the
// interaction marker. Agent calls and nested tool invocations have no marker.
func withWorkspaceDecision(next http.Handler, cookieName string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/v1/tools/workflow:workflow_respond/execute" && r.Header.Get("Sec-Fetch-Site") == "same-origin" && r.Header.Get("Authorization") == "" {
			if cookie, err := r.Cookie(cookieName); err == nil && cookie.Value != "" {
				r = r.WithContext(context.WithValue(r.Context(), workspaceDecisionKey{}, true))
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (h *workspaceWorkflow) AdmitAttachment(context.Context, workflow.Principal, *workflow.Revision, workflow.AttachmentInput) (*workflow.AdmittedAttachment, error) {
	return nil, workflow.ErrAttachment
}

func (h *workspaceWorkflow) AuthorizeAgentInput(ctx context.Context, a workflow.AgentInputAccess) (bool, error) {
	_, err := h.AuthorizeRead(ctx, a.Principal, a.RunID, a.RunPolicy)
	return a.Owner == a.Principal.Subject && a.ValuePolicy == a.RunPolicy, err
}

func (h *workspaceWorkflow) message(ctx context.Context, p workflow.Principal, id string) (*message.MessageView, error) {
	return h.rt.Data.GetMessage(ctx, id, nil, data.WithPrincipal(p.Subject))
}

func (h *workspaceWorkflow) AdmitAgentAttachment(ctx context.Context, a workflow.AgentExecution, in workflow.AttachmentInput) (*workflow.AdmittedAttachment, error) {
	msg, err := h.message(ctx, a.Principal, in.Target)
	if err != nil {
		return nil, err
	}
	if msg == nil || msg.Content == nil || msg.TurnId == nil || *msg.TurnId != a.DispatchID || in.Revision != a.DispatchID {
		return nil, workflow.ErrAttachment
	}
	return &workflow.AdmittedAttachment{Kind: "document", Target: msg.Id, Revision: a.DispatchID, Owner: a.Principal.Subject, PolicyRef: a.RunPolicy, Fingerprint: sha256.Sum256([]byte(*msg.Content))}, nil
}

func (h *workspaceWorkflow) AuthorizeReference(ctx context.Context, p workflow.Principal, access workflow.ReferenceAccess) (bool, error) {
	if access.Owner != p.Subject || access.ValuePolicy != p.Subject {
		return false, nil
	}
	msg, err := h.message(ctx, p, access.Reference.Target)
	if err != nil {
		return false, err
	}
	return msg != nil && msg.Content != nil && msg.TurnId != nil && *msg.TurnId == access.Reference.Revision && fmt.Sprintf("%x", sha256.Sum256([]byte(*msg.Content))) == access.Reference.Fingerprint, nil
}

func (h *workspaceWorkflow) LookupAgent(ctx context.Context, req workflow.AgentExecution) (*workflow.AgentResult, error) {
	owner := data.WithPrincipal(req.Principal.Subject)
	saved, err := h.rt.Data.GetTurnByID(ctx, &turn.TurnLookupInput{ID: req.DispatchID, Has: &turn.TurnLookupInputHas{ID: true}}, owner)
	if err != nil || saved == nil {
		return nil, err
	}
	if saved.RunId == nil || saved.AgentIdUsed == nil || *saved.AgentIdUsed != req.Executor.AgentURI {
		return nil, fmt.Errorf("workflow turn does not match executor")
	}
	result := &workflow.AgentResult{RunID: *saved.RunId, TurnID: saved.Id}
	if saved.Status == "running" || saved.Status == "queued" {
		result.Status = "running"
		return result, nil
	}
	if saved.Status != "succeeded" {
		result.Status = "failed"
		result.ErrorCode = "agent_turn_" + saved.Status
		return result, nil
	}
	page, err := h.rt.Data.GetMessagesPage(ctx, &message.MessageRowsInput{
		ConversationId: saved.ConversationId, TurnId: saved.Id, AssistantFinal: true,
		Has: &message.MessageRowsInputHas{ConversationId: true, TurnId: true, AssistantFinal: true},
	}, &data.PageInput{Limit: 2}, owner)
	if err != nil {
		return nil, err
	}
	if page == nil || len(page.Rows) != 1 || page.Rows[0].Content == nil {
		return nil, fmt.Errorf("missing final workflow message")
	}
	msg := page.Rows[0]
	result.Status, result.Outcome = "completed", "done"
	result.Outputs = make(map[string]json.RawMessage)
	for port, kind := range req.Outputs {
		var value any = *msg.Content
		if kind == "document" {
			value = map[string]string{"target": msg.Id, "revision": req.DispatchID, "visibility": "private"}
		}
		result.Outputs[port], err = json.Marshal(value)
		if err != nil {
			return nil, err
		}
	}
	return result, nil
}

func (h *workspaceWorkflow) EnsureAgent(ctx context.Context, req workflow.AgentExecution) (*workflow.AgentResult, error) {
	if _, err := h.AuthorizeRead(ctx, req.Principal, req.RunID, req.RunPolicy); err != nil {
		return nil, err
	}
	ctx = auth.InjectUser(ctx, req.Principal.Subject)
	// Scope comes from the authenticated admission. Re-check the local account
	// on dispatch, including after a restart. Never derive it from authored URIs.
	user, err := auth.NewDatlyUserService(h.rt.Native).GetBySubjectAndProvider(ctx, req.Principal.Subject, "local")
	if err != nil {
		return nil, fmt.Errorf("resolve workflow owner: %w", err)
	}
	if user == nil || user.Disabled || user.ID != req.Principal.Scope.Tenant {
		return nil, workflow.ErrRunDenied
	}
	ctx = link.WithCanonicalUserID(link.WithProvider(ctx, "local"), user.ID)
	var skillURI string
	if raw, ok := req.Inputs["skillURI"]; ok {
		if err := json.Unmarshal(raw, &skillURI); err != nil {
			return nil, err
		}
	}
	pin, active, err := h.executor(ctx, req.Executor.AgentURI, req.Executor.PlaybookURI, skillURI)
	if err != nil {
		return nil, err
	}
	if pin != req.Executor {
		return nil, workflow.ErrRevisionConflict
	}
	prompt, err := json.Marshal(req.Inputs)
	if err != nil {
		return nil, err
	}
	input := &agentsvc.QueryInput{AgentID: pin.AgentURI, PlaybookId: pin.PlaybookURI, MessageID: req.DispatchID,
		UserId: req.Principal.Subject, Query: string(prompt), ConversationTitle: "Workflow · " + pin.AgentURI}
	if active != nil {
		input.Runtime = &agruntime.Context{SkillActivation: active}
	}
	started := time.Now()
	var out agentsvc.QueryOutput
	if err = h.rt.Agent.Query(ctx, input, &out); err != nil {
		if ctx.Err() != nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return nil, fmt.Errorf("workflow agent query: %w", errors.Join(err, ctx.Err()))
		}
		log.Printf("workflow query failed run=%s dispatch=%s elapsed=%s cause=%T", req.RunID, req.DispatchID, time.Since(started), err)
		return &workflow.AgentResult{Status: "failed", RunID: req.RunID, TurnID: req.DispatchID, ErrorCode: "agent_query_failed"}, nil
	}
	return h.LookupAgent(ctx, req)
}
