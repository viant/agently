package agently

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"

	"github.com/viant/fluxor/workflow"
	identity "github.com/viant/forge/backend/resource"
	resources "github.com/viant/forge/backend/resourcehost"
)

// WorkflowCohort implements Fluxor admission using the host's admitted local
// Forge replica. AuthorizeStart binds the caller's account and the selected
// workflow to the policy reference enforced throughout the run.
type WorkflowCohort struct {
	Gateway        *resources.Gateway
	AuthorizeStart func(context.Context, workflow.Principal, identity.ResolvedResource) (string, error)
}
type workflowRoot struct {
	data        []byte
	pin         *identity.ResolvedResource
	version     string
	verify      func(context.Context) error
	fingerprint [sha256.Size]byte
}

func (c WorkflowCohort) root(ctx context.Context, uri, kind string) (*workflowRoot, error) {
	ref, err := identity.ParseResourceURI(uri)
	if err != nil || ref.Kind != kind || c.Gateway == nil {
		return nil, identity.ErrResource
	}
	val, err := resources.Load[json.RawMessage](ctx, c.Gateway, uri, resources.PublishedCodec[json.RawMessage]{
		ID: "agently.workflow.published.v1", CaptureVersion: true, FenceSnapshot: true,
		Decode: func(_ context.Context, _ string, raw json.RawMessage) (json.RawMessage, error) {
			return bytes.Clone(raw), nil
		},
		Clone: func(raw json.RawMessage) (json.RawMessage, error) { return bytes.Clone(raw), nil },
	})
	if err != nil {
		return nil, fmt.Errorf("read published %s %s: %w", kind, uri, err)
	}
	hash := sha256.Sum256(val.Value)
	if val.Resource == nil || val.Resource.URI != uri || val.Resource.ContentFingerprint != hex.EncodeToString(hash[:]) || val.Version == 0 || val.VerifySnapshot == nil {
		return nil, identity.ErrResourceStale
	}
	return &workflowRoot{data: val.Value, pin: val.Resource, version: strconv.FormatUint(val.Version, 10), verify: val.VerifySnapshot, fingerprint: hash}, nil
}

func (c WorkflowCohort) Admit(ctx context.Context, p workflow.Principal, req workflow.StartRequest) (*workflow.Revision, error) {
	if c.AuthorizeStart == nil {
		return nil, errors.New("workflow start authority required")
	}
	root, err := c.root(ctx, req.URI, "workflow")
	if err != nil {
		return nil, err
	}
	policy, err := c.AuthorizeStart(ctx, p, *root.pin)
	if err != nil {
		return nil, err
	}
	if policy == "" {
		return nil, identity.ErrResourceDenied
	}
	graph, err := workflow.DecodeDefinition(root.data)
	if err != nil {
		return nil, err
	}
	pins := make(map[string]workflow.ExecutorPin)
	// A workflow can reuse the same executor in several placements.
	dependencies := make(map[string]*workflowRoot)
	load := func(uri, kind string) (*workflowRoot, error) {
		if selected := dependencies[kind+" "+uri]; selected != nil {
			return selected, nil
		}
		selected, err := c.root(ctx, uri, kind)
		if err == nil {
			dependencies[kind+" "+uri] = selected
		}
		return selected, err
	}
	for node, step := range graph.Steps {
		if graph.Tasks[step.Task].Kind != "ai" {
			continue
		}
		agent, err := load(step.Performer.Ref, "agent")
		if err != nil {
			return nil, err
		}
		pin := workflow.ExecutorPin{AgentURI: agent.pin.URI, AgentRevision: agent.version, AgentProvider: agent.pin.ProviderIdentity, AgentHash: agent.pin.ContentFingerprint}
		if step.Performer.Playbook != "" {
			book, err := load(step.Performer.Playbook, "playbook")
			if err != nil {
				return nil, err
			}
			pin.PlaybookURI, pin.PlaybookRevision, pin.PlaybookHash, pin.PlaybookProvider = book.pin.URI, book.version, book.pin.ContentFingerprint, book.pin.ProviderIdentity
		}
		pins[node] = pin
	}
	for _, child := range dependencies {
		if err := child.verify(ctx); err != nil {
			return nil, err
		}
	}
	if err := root.verify(ctx); err != nil {
		return nil, err
	}
	return &workflow.Revision{URI: root.pin.URI, Provider: root.pin.ProviderIdentity, Revision: root.version, Document: root.data, Fingerprint: root.fingerprint, SnapshotRef: root.pin.URI + "@" + root.version, PolicyRef: policy, Executors: pins}, nil
}
