# Workspace applications from MCP

Agently hosts the workspace shell. Configured MCP connections publish their
applications, navigation, windows, reports, and dependencies. The managing MCP
selects resources for the authenticated user and authorizes its data operations.
Application ordering is workspace presentation configuration.

In sections presentation, optional `left.navigation.groups` can order references
to menus from several admitted applications without reparenting their actions:

```yaml
left:
  navigation:
    enabled: true
    presentation: sections
    groups:
      - id: review
        title: Review
        icon: lucide:chart-no-axes-column
        items:
          - providerIdentity: example-catalog
            applicationId: library
            menuPath: [records, list]
            title: Record list
          - providerIdentity: example-catalog
            applicationId: library
            menuPath: [records, '*']
      - id: more
        title: More
        items:
          - providerIdentity: example-catalog
            applicationId: library
            menuPath: ['*']
```

The exact provider, application ID and complete original menu path identify an
entry. A missing provider identity matches only an empty native identity. Resolve
these references after native admission and personal application/menu visibility;
omit unavailable entries and empty groups. The original action, route, provider,
bindings, required context and scope remain authoritative. A display alias never
changes the original menu, and an explicit personal menu label wins. A newly
admitted application not mentioned in the configuration retains its own native
entry. Without groups the existing application presentation remains unchanged.

A final quoted `'*'` inserts the visible children of its parent in the order
supplied by the application. Use `['*']` for the application's unassigned
top-level entries. Explicit references take precedence across groups. In the
example, Record list appears once, followed by other visible Records items.
More contains new top-level destinations outside Records, including their
submenus. It disappears when no entries remain.

The sidebar reevaluates these references on the normal workspace layout and
catalog refresh, including focus and personal visibility changes. It makes no
additional requests. A withdrawn item disappears, and a disabled parent keeps
its children disabled. Existing hosts without expansion support continue to
resolve explicit paths. Keep explicit placements until the updated host ships.

Groups use the same Forge NavigationFlyout in every appearance profile. Pointer,
touch, keyboard, selected-route state, focus return and menu lifetime stay with
the existing component. The configured workspace controls titles, icons and
order; Agently contains no product-name list or additional access checks.

Configure the existing `ui/layout.yaml` with trusted application sources:

```yaml
applicationSources:
  - connection: example-catalog
    resource: navigation://example/main
    applicationId: example
includeUnlistedApplications: false
applications: []
```

Enable namespace-published MCP definitions through the existing trusted catalog
selection in workspace `config.yaml`:

```yaml
mcpCatalogs:
  - mcp://workspace/example-catalog
```

Each connection name refers to its normal workspace MCP definition. Applications
retain the published ID, title, icon, menu hierarchy, and window titles. Topbar,
history, sidebar sizing, and conversation behavior use the existing layout APIs.
Without application sources, the existing authored applications remain supported.

After sign-in the shared gateway discovers `namespaces/list`, lists navigation
with standard `resources/list`, and reads it with `resources/read`. Where the
server advertises filtering, the existing `io.viant/resources/filter` metadata
selects namespace and kind. Generic MCP servers retain unfiltered discovery.
`namespaces/get` is unnecessary for this application flow. The existing shared
connection pool and public/user/conversation caches remain in use; resource
notifications invalidate the corresponding cached entries.

Window list/get/open remain the primary host UI APIs. Their implementation uses
the same gateway as the navigation reader. Published windows render without an
additional host resource-access decision. Authored role and capability conditions
still control UI presentation; business authorization belongs to the managing MCP.
Namespace-published datasource and MCP definitions are consumed through the shared
readers and pool, preserving the selected window representation during dispatch.

A window action supplies `resourceUri: window://namespace/path` or the existing
local `windowKey`/optional `provider`. Relative links inside a published window
resolve within its namespace; explicit destination URIs remain explicit.
`parameters` supplies literal inputs. `parameterBindings` resolves explicitly
named active-window inputs, preserving types and arrays. Missing required inputs
disable the destination; optional bindings may be absent.

Report-builder windows use their published window URI and the normal reporting
engine. A `report://` reference is a report identity, not a window-key alias.

A `type: url` action opens its HTTPS destination with `noopener,noreferrer`;
plain HTTP is supported for loopback development hosts. Executable schemes, URL
credentials, relative URLs, and mixed window/URL actions are rejected.

Navigation discovery starts after the initial session probe settles or after an
`agently:authorized` event. Confirmed authentication denial clears navigation.
Transient probe failures preserve the optimistic shell and allow layout retry.
Credentials remain in the existing server-side authentication transport.

### Restoring a list record

The section shell retains the menu destination while a list opens a detail tab.
For a single numeric row identity, declare the same parameter on the Forge link
and in its identity list.

```yaml
id: name
type: link
link:
  kind: window
  windowKey: detail
  identityParameters: [EntityId]
  parameters:
    EntityId: {source: row, selector: id, wrap: array}
```

For the `items` table, opening record 52 adds the encoded `detail` value
`["items","name","EntityId",52]`. The URL carries only the table, column,
parameter name and positive integer. The selected menu and its admitted list
definition supply the target and provider. On reload the shell waits for the
normal list read, checks visibility, then invokes the same Forge link. The
destination still loads under the current session. Missing, ambiguous, denied
or malformed links cannot request a child. Back and Forward can reuse mounted
tabs for wrapped IDs. On a fresh detail URL the header Back button returns to
the list.

A result link that opens a fresh instance can declare a scalar row ID and
fixed string, boolean or numeric parameters.

```yaml
id: name
type: link
link:
  kind: window
  windowKey: result
  newInstance: true
  identityParameters: [EntityId]
  parameters:
    EntityId: {source: row, selector: id}
    mode: result
    executeOnOpen: true
```

The same four-field address applies. The current admitted link supplies
the fixed values on each visit. A repeated click or Forward opens a fresh
result even if a tab for that ID still exists. Additional row bindings,
context selectors, arrays and objects are ineligible for restoration.
