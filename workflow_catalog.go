package agently

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strings"

	cfg "github.com/viant/agently-core/protocol/mcp/config"
	identity "github.com/viant/agently-core/protocol/resource"
	"github.com/viant/agently-core/service/resource"
	"github.com/viant/fluxor/workflow"
	"github.com/viant/mcp"
	"github.com/viant/mcp-protocol/schema"
	"github.com/viant/mcp/client"
	"github.com/viant/mcp/server"
)

const workflowProvider = "workspace-workflow"

// A registered local MCP connection is also a primitive discovery root.
// The native resource provider serves the same definition admitted by Fluxor.
func (h *workspaceWorkflow) register(ctx context.Context, transport *server.Server) error {
	bindings := make([]resource.LocalResourceBinding, 0, len(h.definitions))
	for key, definition := range h.definitions {
		uri, err := identity.ParseResourceURI(key)
		if err != nil {
			return err
		}
		bindings = append(bindings, resource.LocalResourceBinding{URI: key, Title: definition.title, FormatVersion: 1,
			Resolver: func(_ context.Context, actor identity.VerifiedActor, _ string) (*identity.ResourceResolver, error) {
				return &identity.ResourceResolver{ProviderIdentity: workflowProvider,
					Source: &identity.LocalResource{URI: uri, Load: func(context.Context) (json.RawMessage, error) { return definition.document, nil }},
					Policy: localWorkflowRevision{actor: actor, uri: key},
				}, nil
			}})
	}
	sort.Slice(bindings, func(i, j int) bool { return bindings[i].URI < bindings[j].URI })
	catalog, err := resource.NewLocalProvider(resource.LocalConfig{
		ProviderIdentity: workflowProvider, Actor: h.rt.PrimitiveProviders.Actor, Verify: h.rt.PrimitiveProviders.Verify,
		Authorize: func(ctx context.Context, _ identity.VerifiedActor, _ identity.ResourceURI, _ string) error {
			_, err := h.principal(ctx)
			return err
		},
		Validators: map[string]resource.LocalResourceValidator{"workflow": func(_ int64, raw json.RawMessage) error {
			_, err := workflow.DecodeDefinition(raw)
			return err
		}},
		Bindings: bindings,
	})
	if err != nil {
		return err
	}
	return h.rt.MCPManager.RegisterLocal(ctx, "workflow", &cfg.MCPClient{
		ClientOptions: &mcp.ClientOptions{}, PrimitiveProviderIdentity: workflowProvider, PrimitiveNamespaces: []string{"default"},
	}, func(callCtx context.Context) (client.Interface, error) {
		local, err := resource.NewLocalMCPClient(catalog)
		if err != nil {
			return nil, err
		}
		return &workspaceWorkflowClient{Interface: transport.AsClient(callCtx), catalog: local}, nil
	})
}

type localWorkflowRevision struct {
	actor identity.VerifiedActor
	uri   string
}

func (p localWorkflowRevision) SelectRevision(ctx context.Context, ref identity.ResourceRef, candidates []identity.ResourceCandidate) (identity.ResourceDecision, error) {
	if ref.URI != p.uri || len(candidates) != 1 || (ref.Revision != "" && ref.Revision != identity.WorkingCandidate) {
		return identity.ResourceDecision{}, identity.ErrResourceDenied
	}
	return identity.ResourceDecision{Candidate: candidates[0], AuthorityBinding: workflowProvider + ":" + p.actor.IdentityRevision, ValidUntil: p.actor.ValidUntil}, nil
}

type workspaceWorkflowClient struct {
	client.Interface
	catalog client.Interface
}

func (c *workspaceWorkflowClient) CallTool(ctx context.Context, params *schema.CallToolRequestParams, options ...client.RequestOption) (*schema.CallToolResult, error) {
	if params != nil && !strings.HasPrefix(params.Name, "workflow_") {
		return c.catalog.CallTool(ctx, params, options...)
	}
	return c.Interface.CallTool(ctx, params, options...)
}
func (c *workspaceWorkflowClient) Close() error {
	var err error
	for _, item := range []client.Interface{c.catalog, c.Interface} {
		if closer, ok := item.(interface{ Close() error }); ok {
			err = errors.Join(err, closer.Close())
		}
	}
	return err
}
