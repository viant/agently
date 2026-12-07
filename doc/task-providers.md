# Optional MCP tasks in the approvals bell

With no configuration the bell only polls native tool approvals. To add tasks,
set `AGENTLY_TASK_PROVIDERS` to a trusted JS or JSX module when starting Vite or
building the UI. Relative paths resolve from the Agently UI directory. Rebuild
after changing providers.

For Fluxor, mount the authenticated workflow endpoint using
`ServeOptions.Workflow` and use a Fluxor version that serves
`ui://fluxor/assignments/v1`. For a local checkout use `go work use /path/to/fluxor`
in the Agently workspace. From Agently's `ui` directory run

```sh
AGENTLY_TASK_PROVIDERS=/path/to/fluxor/ui/src/taskProviders.jsx npm run build
```

The module's default export is an array. Combine multiple installed providers
by spreading their arrays into one export. Give each provider a unique `id`,
a fallback `label`, a same-origin MCP `endpoint`, a `resourceUri`, a
`countTool`, a `listTool`, a `viewTools` allowlist and a `views` object
mapping renderer names to React components. The default transport uses the
host session and single-request JSON MCP. A trusted host can supply
`request(endpoint, method, params, signal)` to return the decoded MCP result
through another transport.

The count tool receives an empty object and returns `{count}` in structured
content. The open bell reads a JSON resource and requests pages with
`{pageSize, cursor}`. The result contains an array of rows with string IDs
and an optional opaque `nextCursor`. For example, a ticket provider could
return this resource as `application/json` text at the configured URI.

```json
{"version":1,"label":"Tickets","renderer":"ticket","itemsField":"tickets","titleField":"summary","subtitleField":"project"}
```

The installed view receives `taskID`, `callTool(name, args)` and
`onDecision(receipt)`. Call the latter only after a confirmed decision.
Keep authorization, concurrency checks and idempotency in the provider.
Resources can select an installed view but cannot choose an endpoint, expand
the allowed tools, or inject code. Native approval decisions and workflow
decisions use separate handlers.
