package agently

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/viant/agently-core/app/executor"
	"github.com/viant/agently-core/service/auth"
	"github.com/viant/agently-core/workspace"
	"github.com/viant/fluxor/workflow"
	workflowmcp "github.com/viant/fluxor/workflow/mcp"
)

// WorkflowOptions binds Fluxor to a particular Agently deployment. Bind selects
// the initialized workflow database and its authorities from trusted host
// configuration. ResolveScope maps the authenticated user to the current account.
// With explicit workspace workflow settings, Bind may return a nil database
// to use the configured connector or dedicated SQLite default.
type WorkflowOptions struct {
	Bind         func(context.Context, *executor.Runtime) (*sql.DB, workflow.Host, error)
	ResolveScope func(context.Context, string) (workflow.Scope, error)
	// ExternalWorker leaves dispatches for a separate serverless worker.
	ExternalWorker bool
	LeaseDuration  time.Duration
	PollInterval   time.Duration
}

const workflowEndpoint = "/v1/workflow/mcp"

func (s workflowSettings) mountWorkflow(ctx context.Context, next http.Handler, rt *executor.Runtime, security *auth.Runtime, options WorkflowOptions, workers bool) (handler http.Handler, closeRuntime func(), err error) {
	if options.Bind == nil || options.ResolveScope == nil {
		return nil, nil, errors.New("workflow database, authorities and account resolver required")
	}
	ttl, poll := options.LeaseDuration, options.PollInterval
	if ttl == 0 {
		ttl = time.Minute
	}
	if poll == 0 {
		poll = time.Second
	}
	if ttl < time.Second || ttl%time.Second != 0 || poll <= 0 {
		return nil, nil, errors.New("invalid workflow poll interval or lease duration")
	}
	pool, host, err := options.Bind(ctx, rt)
	if err != nil {
		return nil, nil, err
	}
	var closePool func() error
	if pool == nil && s.explicit() {
		managed, openErr := s.open(ctx, workspace.RuntimeRoot())
		if openErr != nil {
			return nil, nil, openErr
		}
		pool, closePool = managed.SQL.DB, managed.Close
		defer func() {
			if err != nil {
				err = errors.Join(err, closePool())
			}
		}()
	} else if s.ConnectorRef != nil {
		return nil, nil, errors.New("workflow.connectorRef conflicts with a database supplied by WorkflowOptions.Bind")
	}
	store, err := workflow.NewDatabase(ctx, pool)
	if err != nil {
		return nil, nil, err
	}
	svc, err := workflow.NewService(store, host)
	if err != nil {
		_ = store.Close(ctx)
		return nil, nil, err
	}
	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	server, err := workflowmcp.New(workerCtx, svc, func(ctx context.Context) (workflow.Principal, error) {
		subject := auth.EffectiveUserID(ctx)
		if subject == "" {
			return workflow.Principal{}, errors.New("authentication required")
		}
		scope, err := options.ResolveScope(ctx, subject)
		if err != nil {
			return workflow.Principal{}, err
		}
		return workflow.Principal{Scope: scope, Subject: subject}, nil
	})
	if err != nil {
		cancel()
		_ = svc.Close(ctx)
		return nil, nil, err
	}
	transport := http.StripPrefix("/v1/workflow", server.HTTP(workerCtx, "").Handler)
	mux := http.NewServeMux()
	mux.Handle(workflowEndpoint, auth.WithAuthProtection(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if auth.EffectiveUserID(r.Context()) == "" {
			http.Error(w, "authentication required", http.StatusUnauthorized)
			return
		}
		transport.ServeHTTP(w, r)
	}), security))
	mux.Handle("/", next)
	if options.ExternalWorker || !workers {
		close(done)
	} else {
		go runWorkflowWorker(workerCtx, svc, ttl, poll, done)
	}
	return mux, func() {
		cancel()
		<-done
		shutdown, stop := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
		defer stop()
		err := svc.Close(shutdown)
		if closePool != nil {
			err = errors.Join(err, closePool())
		}
		if err != nil {
			log.Printf("close workflow service: %v", err)
		}
	}, nil
}

func runWorkflowWorker(workerCtx context.Context, svc *workflow.Service, ttl, poll time.Duration, done chan struct{}) {
	defer close(done)
	for workerCtx.Err() == nil {
		worked, err := svc.WorkNext(workerCtx, ttl)
		if err != nil && workerCtx.Err() == nil {
			log.Printf("workflow dispatch: %v", err)
		}
		if err == nil && worked {
			continue
		}
		timer := time.NewTimer(poll)
		select {
		case <-workerCtx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}
