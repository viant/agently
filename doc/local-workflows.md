# Personal workflows in the local workspace

Start Agently with a new workspace and credentials for a configured model.
Keep the local development server on loopback. Local login is intended for
development on a trusted machine.

```sh
go build -o ./bin/agently ./agently
./bin/agently serve -a 127.0.0.1:8080 -w "$(mktemp -d)"
```

## Create in chat

Choose **Create a workflow** or describe the result to Chatter. For example,

> Save a personal workflow called Shop Launch. Create a Launch Writer Agent
> and a Risk Check skill. Have Chatter use them to draft a launch brief from
> an idea. Let me approve it before Coder prepares the plan. Use the Feature
> planner example and keep its approval choices. Save without running.

An Agent here is a playbook performed by an existing runtime agent. A skill
contains reusable instructions. A workflow connects steps and their outputs.
Chatter uses the workflow-authoring skill and reads the bundled example.
Ask it to list, edit or copy your personal definitions later.

> Run Shop Launch with Risk Check. My idea is a CSV download of filtered orders.

Open **Feature planner** from the top bar. It opens a pending brief first.
Use **Next pending approval** to move between tasks or **Latest run** to
follow the most recent run. Approve to start Coder, reject to stop, or request
changes to end that run and revise the idea. Ask Chatter to rerun a personal
workflow by name. **Draft brief** always starts the built-in example.

## Runtime and limits

- Local Agently registers Fluxor in the existing MCP manager. It opens no
  additional listener. The existing authenticated tool execution API serves
  the browser. The optional externally mounted workflow endpoint requires
  explicit host configuration.
- The bundled graph is `workflow://default/feature-plan`. The personal
  provider owns `workflow://users/…`, `playbook://users/…` and
  `skill://users/…`. Chat uses `my_workspace:resource` to save these.
  A saved draft is checked against the Fluxor execution contract at start.
- Local AI steps return text or document ports and the outcome `done`.
  Use a playbook with tools and delegation disabled. Map a personal skill
  through the `skillURI` input. The runner pins the selected agent, inline
  skill content and playbook at admission. It checks the owner and revisions
  again at dispatch. See the bundled graph for the owner review step, names
  of the document ports and transitions understood by the window.
- Agent messages and personal definitions use the Agently store. Fluxor
  persists runs and tasks separately under the runtime root in
  `db/workflows.db`. A pending review survives restart with the same
  workspace, runtime root and identity.
- Bootstrap seeds new workspaces. Existing custom workspaces retain their
  own layout, agents and skills. The example needs local authentication,
  the default workspace assets and enabled background workers.

## Reproduce the checks

```sh
go test ./bootstrap
go test . -run 'Test(DefaultWorkflowWithHumanReview|WorkflowRuntimeRouteAndCohort)' -count=1
```

The Go test scripts the model and checks the prompts, native persistence,
restart, user isolation, agent denial, repeated approval and final message.
The browser script uses the running server and its configured model. It
creates data, approves the synthetic brief and can incur model charges.
Use a separate empty workspace and runtime root for each invocation, with
the UI dependencies and Playwright browser installed.

```sh
node ui/scripts/test-feature-plan-browser.mjs http://127.0.0.1:8080
node ui/scripts/test-feature-plan-browser.mjs http://127.0.0.1:8080 --author
```

## Review a PowerPoint

In a new local workspace, start with **Create a workflow** in chat, or open
**Workflows** and run **Document to PowerPoint**. Choose a UTF-8 text or
Markdown file up to 64 KB or paste the text. Add the audience and goals.
The configured models receive the text. Only use material those models are
allowed to process.

1. Chatter uses the Outline Writer playbook and presentation-outline skill.
   Read the numbered outline and choose **Approve outline** to start Coder.
2. Coder uses the Slide Writer playbook and presentation-writer skill. Review
   every slide. Choose **Accept slides** to enable **Download PowerPoint**.
   Export runs in the browser and creates an editable PowerPoint file.
3. **My Tasks** opens pending assignments. Choose **Completed** and open the
   slide acceptance to retrieve the presentation again. Reject and Request
   changes end the run. Revise the source or instructions and start a new run.

Use **My Agents** to edit saved playbooks and **Skills** for reusable
instructions. In **Workflows**, choose **Customize** to make a private copy of
a built-in workflow. **Edit** opens the Fluxor diagram for a personal workflow.
Save commits a draft. The local runtime checks supported tasks at start.
The diagram uses the Fluxor UI shipped in the same Go module as the runtime.

The default navigation and the lists of built-in items are defined under
`bootstrap/defaults/ui` and `bootstrap/defaults/extension/forge/windows`.
Personal definitions remain in the existing workspace store. To exercise both
reviews in a disposable workspace with a configured model, run
`node ui/scripts/test-presentation-review-browser.mjs http://127.0.0.1:8080`.
