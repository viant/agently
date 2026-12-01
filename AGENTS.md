# Design-system contributor entry point

## Theme-independent shared components (required)

- Apply this rule to all current and future UI work: components, interactions,
  behavior, responsive layouts, navigation, Chat, settings, reports and tables
  belong in the existing owning shared library. Forge owns reusable UI;
  Agently owns reusable host and Chat composition. AI Studio supplies authored
  page metadata and semantic appearance values, including brand colors,
  typography, registered fonts and brand artwork.
- Reuse the native component, API, state, callbacks and configuration first.
  Improve its owning implementation, documentation, examples and existing
  checks when needed. Do not copy components or state recipes into a new theme,
  page or customer fork. A missing framework capability still requires the
  explicit approval described below before implementation.
- A brand/profile ID and its token namespace must never select functionality,
  routes, editing capabilities, columns, save phases, loading/error behavior,
  permissions or a different component implementation. Declare common page
  behavior outside theme overrides. Keep producer-owned business rules, data
  access and server authorization in their existing owner.
- Themes map semantic appearance roles; shared components own anatomy,
  interaction states, accessibility, focus, portals and responsive behavior.
  Reuse the existing global component-system context independently of the
  selected brand. Do not introduce per-brand behavior flags or adapters.
- Preserve the approved current appearance and behavior. Validate light/dark,
  desktop/phone and a contrasting synthetic brand through the real shared path:
  the same actions, disabled states, save lifecycle, drafts and focus must remain
  intact while colors or typography change. Distinguish synthetic access tests
  from real account verification; never bypass or expand permissions for a demo.
- Review new changes for theme-name gates and duplicated state/layout recipes.
  Document existing unmarked legacy scope explicitly; do not extend it to new
  work. This rule supersedes older DS2-only wording for shared structure and
  behavior. Existing release, local-only and explicit-approval boundaries remain
  in force; these instructions do not authorize a push, publication or deploy.

## Capability reuse and explicit user approval

- Before adding any feature or mechanism, inspect the owning framework's existing APIs, configuration, documentation, implementation, tests, and callers at the exact version used by the application. Prove the relevant native behavior with an executable example before proposing an alternative.
- Trace the existing path across layers and identify its owner. Reuse that path; remove demonstrated duplication instead of adding parallel wrappers, adapters, fallback paths, caches, validation, permission checks, or configuration switches.
- Before implementing a new feature or framework extension, consult the user with the existing options, evidence of the remaining gap, the smallest proposed change and owning layer, and compatibility implications. Obtain explicit approval of that approach first. A request to fix a regression is not approval to invent a new mechanism. Agent or reviewer recommendations do not substitute for user approval.
- Keep validation, strict/lenient argument handling, authorization and contract enforcement in the framework or producer that already owns them. Do not silently replace native lenient behavior with stricter application, host, proxy or UI rejection.
- Passing tests does not justify a redundant feature. Preserve existing contracts and add regressions through the real native path. Do not introduce a new API, flag, gate, compatibility layer or workaround solely to make a test pass.
- Carry these requirements into delegated work. When the user has already approved the exact approach, continue within that authorization; ask again only if the proposed approach or scope changes.

Before changing UI or its theme contract, read [the canonical usage guide](doc/workspace-typography.md).
Reuse the documented shared components and semantic roles. Extend the owning
shared component with its usage example, states and existing checks when a
reusable capability is missing. Record remaining legacy scope in the change.

# Business-neutral host boundary

Business schemas, producer-specific tool names, and domain validation belong to data producers. Do not install business-specific report gates in the host or rename domain fields to disguise that coupling. Preserve MCP payloads through generic interfaces.
