# Embedded report composition

Local integration candidate. This is not a published application capability yet.

Agently registers `host.report` with Forge's existing container-renderer registry.
The container's existing `scope` and `dataField` binding selects an ordinary
window launch descriptor. The producer owns that selection and its parameters.
The host creates a real scoped native window and renders it with the existing
`WindowManager`, `WorkspaceWindowContent` and `ReportWindow`.

```yaml
id: selectedReport
kind: host.report
scope: windowForm
dataField: reportLaunch
sizingMode: fill
```

`reportLaunch` has the normal `windowKey`, `windowTitle` and `parameters` fields;
an original `resourceRef`, `providerIdentity`, `linkedRevision` or
`conversationId` is retained when present. It is a request, not an admitted
resource pin. The original ReportWindow service resolves the current actor's
resource and mounted window instance. No host-specific business schema,
validation, filter, export, cache or permission path is added.

The page composes native searchable selectors above the viewer. A row action
and the Report selector write the same launch binding. Clearing that binding
removes the viewer and returns to the retained chooser; changing the parent
scope clears it before discovering new choices. Loading, empty, denied, failed,
retry and revision-recovery states remain with their native owners. Inactive
viewers remain mounted and inert; selection changes dispose only their owned
scope. Unrelated windows and drafts are preserved.

The embedded composition omits the extra native tab rail. Its panel retains an
accessible report name without pointing to a missing tab. Searchable controls
retain the native arrow-key, Enter, Escape and focus-return behavior. Parent
layouts use the native responsive grid's `collapseAt`, and the viewer fills
the remaining content area with zero minimum width/height. Appearance comes
from the existing field, typography, report surface, border, focus and loading
roles; no theme identifier selects this interaction.

The native wrapper forwards the existing controlled `selectedId`/`onSelect`
panel contract through `workspaceRuntime`; omitting it retains global tab
selection. Embedded recovery calls the same native `reopenReportWindow` helper,
selects that new instance within its viewer, and restores the live outer
selection synchronously. Ordinary ReportWindow callers retain their original
default reopen behavior. Returning from another page therefore retains the
recovered report rather than falling back to the failed instance.

Coverage: `EmbeddedReport.render.test.jsx`, the existing report wire/lifecycle
suites and Forge's WorkspaceRuntimeSurface render suite. Fixtures are generic
local examples, not proof of a real account's data or access. Keep real producer
workflow verification separate from the component review.
