# Workspace design-system foundation

## Appearance profiles in source

`ui/src/styles/shell.css` holds the application structure and neutral defaults.
`ui/src/styles/shared-components.css` maps the shared shell, menus and conversation
to the loaded semantic appearance roles. The trusted global style package selects
the shared component system once; each brand supplies its colors, typography and
fonts through the existing catalog. Component structure and interactions do not
branch on the selected brand. The published catalog currently offers Design
System 2.0 in Light/Dark mode. Unmarked legacy packages retain their prior
compatibility behavior.

The document header holds a steady 54px height on desktop and 56px at the
compact breakpoint. The viewer uses the same inset 1px divider in workspace,
split and full-screen layouts. Keep the conversation header’s 380px desktop
width and Chat options position while switching between split and full-screen
views. Preserve the chosen Chat side in the header so returning to either split
layout keeps navigation and tabs stationary. The inset divider owns the header
seam, including with older managed styles. Only the
tab strip scrolls horizontally, so the saved-output menu can open below it.

Window and output tabs place Expand before Close. In full screen the same
button restores the split view. Closing the active output restores full-width
Chat, where Saved outputs reopens earlier results.
The existing navigation specimen and typography browser check cover this behavior.
The standalone specimen maps Forge's border role to the host border role because
it does not load the full application stylesheet.

## Workspaces search header

Workspaces centers the shared Forge Global Search field. The compact sidebar
launcher remains in the workspace body. Chat continues to use the conversation
header and its output tabs.

The host resolves the configured search action from the active layout. The
published window owns search admission, the query and category controls, the
results, and native result actions. The shared field renders only after that
window is admitted. Results open in the current Workspaces pane and its page
breadcrumbs remain the navigation within the result.

## Sidebar brand artwork

Workspace branding uses the existing `appIconRef` metadata. Sidebar logos keep
their intrinsic aspect ratio at the shared spacing-5 height (20px fallback),
so horizontal wordmarks remain readable beside the application name. Keep brand
artwork in the owning workspace; do not package workspace logos in the host.

The collapsed shared launch actions read "Overlay Chat" and "Split Chat". The
existing footer spacing is retained. Opening either action preserves the existing
conversation and draft. Unmarked legacy packages keep their prior controls.

## Consistent action states and icons

Quiet shell actions use a semantic hover background without an added border or
shadow ring. Active/selected state remains distinct, disabled controls remain
unavailable, and keyboard focus keeps its visible semantic ring. Do not combine
hover and focus selectors when adding an outline. The existing browser proof
checks both Forge ghost and Blueprint minimal controls in Light/Dark.

Shell, chat, starter cards and table controls use Forge Icon, backed by the
installed Lucide React package. Preserve accessible action names and use
explicit `lucide:` names for new controls. Existing known action names resolve
to Lucide in Forge; unrecognized producer metadata retains its compatibility
fallback and needs an explicit mapping review. Do not introduce direct
Blueprint/Phosphor icon imports or hand-drawn replacement control glyphs.

## Notification placement

Host notices use the existing `notifications.show(message, options)` service.
For a confirmation reviewed at the bottom center of the viewport, pass
`placement: 'bottom-center'` on that call. Omitted placement uses the default
notification stack. Both placements share the host's timeout, deduplication,
and dismissal behavior.

## Shell semantic color adoption

The navigation, account menus, chat/composer, tabs, execution details, lookup
surfaces and file/diff views consume the existing `--app-*`,
`--agently-theme-*` and `--forge-*` roles. Components must not select a private
brand color, font or token namespace. Workspace-owned styles map these roles to
their semantic tokens through the existing style publication and theme provider.
Keep light/dark selection at that provider; do not add component mode checks.
Neutral root defaults and `var()` fallbacks preserve unthemed hosts. Intent and
feedback states retain their existing semantic meaning.

New component paint should use the same roles, including hover, active,
disabled and focus states. The existing typography contract rejects direct
component color literals in the migrated shell styles. The browser proof resolves
CSS calculations before checking type roles and tests propagation at application,
presentation and workspace boundaries. Local workspace proof fixtures may load
an external compiled catalog without embedding private brand data in this repo.
The conversation flex container keeps the empty split composer visible.

## Inline search from a published picker

A named Chat starter can use the existing Forge searchable dropdown with a
source embedded in its published picker window. Declare the picker window in
the lookup library, set `named.queryInput`, and bind that query with the
ordinary window parameter mapping. For example, for a source called `records`
with an input called `Name`, use `from: ":query"`, `to: "records:query"`, and
`name: Name`. This binding uses a single input mapping and no output mappings.
Keep `lookup.dataSource` for lookups that use a standalone resource.

Agently opens the selected picker through the normal authenticated window
route before requesting options. The browser checks the published picker
version and uses the same window-scoped datasource route as the existing
dialog. An unavailable or changed picker leaves the field unresolved. The
starter check covers selection, changed bindings, and rejected stale roots.

## Execution step inspector

Document execution rows use quiet divided geometry, shared model/tool icons,
label/metadata roles and the shared button primitive. The host's DetailPanel
keeps Overview, Request and Response in one inspector; model steps additionally
expose Stream, Provider request and Provider response. Selecting a data view
replaces its content, never opens another dialog. The existing Blueprint frame
owns focus containment, Escape and return focus. Its visible heading labels the
dialog. Forge WorkspaceRuntimeTabs owns arrow/Home/End navigation.

Document styling uses registered theme colors, spacing and typography with the
shared neutral fallbacks. The inspector fits the phone viewport; its header and
tabs remain above a scrollable read-only CodeMirror viewer. Loading, unavailable
data, errors/retry and clipboard feedback remain inline. Exact-step hydration,
payload references, accounting and linked review/conversation actions are kept.
Absent metadata is labeled Not recorded, without inferred provider/model data.

ExecutionDetailsSpecimen mounts the real component with neutral inline model
and tool data. The existing required typography browser runner verifies one
dialog across every view, desktop/phone fit, long-data scrolling, live code-role
propagation, light/dark theme inheritance, keyboard selection and Escape/focus
return. DetailPanel.render.test.jsx covers deferred loading, stale fetches,
retry, copy and false/zero data; the existing helper suite retains hydration and
accounting checks. No new token, dependency or CI workflow is introduced.

## Contained execution activity

Document chat forwards TurnProgressStatus through IterationRowBlock's progress
slot to IterationBlock. RunActivity is a borderless region with one compact
progress/disclosure row, plus notices or required review. Ordinary work is44px
tall; completion replaces it with a muted Worked for duration disclosure,32px on
desktop and44px for touch. Do not add another Execution details header,
completion message, return-later subtitle or card. Final prose, reports, Tool
Feeds and feedback stay outside this boundary.

The live progress component is retained through completion so the disclosure
button and focus remain stable. Preserve an explicit expansion. Public document
users can expand recorded step names/status/duration inline; model narration,
payload bodies and raw Details actions are excluded. Developer mode keeps the
existing inspector actions. Do not repeat final response Markdown in history.
Unknown historical duration is not inferred from the current time; watched
requests freeze elapsed time at observed completion.

Keep that disclosure clickable after Stop as well as successful completion.
Retain recorded execution groups if the terminal update omits them, scoped to
the same conversation/request and filtered through the current privacy rules.
This history must not feed cached prose into the final reply. Never carry it to
another request or manufacture steps from an empty active state. A watched
request with no recorded steps opens an explicit empty state.

Use the existing label/metadata, spacing, color and focus roles, shared icons and
button primitive. The disclosure has aria-expanded, aria-controls and Enter/Space
support. Stop belongs in the composer Send position, through its existing
showAbort/onAbort binding, and is not supplied to document TurnProgressStatus. Expanded groups use normal chat scrolling,
without an inner height cap or automatic inner scrolling. The legacy
presentation retains its visual treatment and scroll behavior.

RequestLifecycleSpecimen composes the actual IterationBlock and RunProgressView
with six neutral steps. The existing required public-task render suite covers
output separation, completion, privacy, retained button identity and legacy
fallback. Existing typography browser checks cover compact dimensions, inline
steps, semantic roles, keyboard behavior and desktop/phone containment. No new
token, dependency or CI workflow is required.

## Progress Markdown

Document and legacy turn-progress narration use the existing SDK
`renderMarkdownBlock`, shared `app-rich-prose` treatment and document body role.
Headings, lists, emphasis, code and links render as content. Raw HTML remains
escaped, unsupported link schemes are rejected and report fences remain code.
The standalone execution disclosure keeps a single-line text preview through its
existing `plainText` helper, with readable tooltip text and no nested links.
Contained progress omits that duplicate preview. Explicit caller-supplied
narration appears only while expanded and active; document turn status does
not repeat result prose there.
No theme tokens, report generation rules or lifecycle behavior change.

RequestLifecycleSpecimen demonstrates Markdown with the real RunProgressView.
The existing typography browser runner checks semantic structure at desktop and
phone sizes; existing required TurnProgressStatus and public-task render suites
cover both progress variants, unsafe input and the mounted execution header.

## Document summary spacing

Native rich messages consume their ordered canonical `renderedContent.parts`,
including retained Forge sources. The public text projection may contain only
an interactive-content placeholder; it is not the rich rendering input. Keep
standalone message identity when its typed content arrives during later work.
Use the existing document report runtime and neutral info panel for compact
authored result cards. Business guidance and copy remain workspace-owned.

For an interactive structured result, use Forge's `dashboard.guidedResult`.
Its status/checks, example and evidence remain producer-authored. The shared
component's one action passes a plain-language prompt to the existing chat
submission path. This path loads only when the action is invoked; passive
foreign backends never mount it. Guided results and embedded report runtimes
do not receive the legacy dashboard HTML-download toolbar. Canonical full
reports keep their native PDF export action.

Assistant Markdown uses normal HTML whitespace so the renderer's line-break
elements do not combine with preserved source newlines. User-authored line breaks
and fenced code keep their existing behavior. Empty rich content emits no text
placeholder, and a report-only response's first output card has no extra top
margin. The existing OutputHandoffSpecimen and document-chat browser check cover
separate summary/report messages, measured text/card gaps and user whitespace at
desktop and phone sizes. Report contents and workflow semantics are unchanged.

Agently and Forge are shared open-source owners. Runtime behavior, semantic APIs,
neutral defaults and examples stay generic. Workspace-owned configuration supplies
brand colors, fonts, reviewed values, business content and variant selection.

The local proof now also renders Forge ChartSpecimen: all existing families,
seven data states, metric/two-axis choices, shared selectors and keyboard point
selection. An external fixture can supply authored report charts and reference
assertions. The harness uses their real builder-to-chart translation and records
sample selection locally. No report query or business mutation is executed.
The host loader test also verifies the document/small-multiples metadata survives
serialization. These local changes require an approved new Forge frontend and Go
revision before submission; current remote pins predate them.
See Forge's canonical doc/typography.md for its full foundation/component map.

The shared optional v1 contract is defined by Agently Core's
`protocol/ui/theme`. Agently validates the same role names, families and numeric
bounds. Forge owns the reusable Typography implementation and canonical neutral
fallbacks. Workspace assets own the family and reviewed values. Settings uses
`typographyProps` from `forge/components` on the actual heading, prose, label,
select and metadata elements when the active profile supplies a role weight.
Legacy profiles retain the original settings declarations. No global shell
migration or vendor-font dependency is introduced.

`npm run test:typography` retains the original family/inheritance proof and adds
`typography-components-proof.html`. That proof uses the real style manager,
WorkspaceStyleProvider, WorkspaceAppearanceSettings, Forge theme boundary,
Foundation and Typography specimens, WidgetRenderer, and Chart. By default it reads the shared
Core fixture. Optional `AGENTLY_TYPOGRAPHY_WORKSPACE_PROOF` points at bytes exported
by Core's actual workspace style service test. Optional
`AGENTLY_TYPOGRAPHY_PILOT_JSON` supplies an external workspace's container metadata,
sample values, theme, font expectation and element/action checks. Shared proof
code contains no customer-specific names or palette. It uses the real widgets,
form bindings and Toolbar. Handlers record local test events only.

The proof verifies role propagation across application/renderer boundaries at
1440px and 390px, loaded workspace family, authored identity roles, and page
containment. Screenshots are optional via `AGENTLY_TYPOGRAPHY_SCREENSHOTS` and
must stay out of product source submissions when they contain private material.
The style manager keeps its existing immutable-asset and cascade behavior.

Swift and Kotlin validators now accept and validate optional role/foundation
fields and workspace-primary/monospace names. Native rendering keeps its existing
system fallback. This is catalog compatibility, not native UI migration.

## UX1 adoption inventory

Source scan on October 22, 2026. Counts are declarations without a variable or
inherit/normal value, not a defect count; documented legacy defaults are valid.

| Stylesheet | Size | Weight | Leading | Tracking |
| --- | ---: | ---: | ---: | ---: |
| shell.css | 137 | 79 | 51 | 26 |
| rich-content.css | 14 | 7 | 6 | 4 |
| ui-settings.css | 6 | 4 | 3 | 0 |
| execution-workspace.css | 10 | 5 | 1 | 2 |

UX1 maps brand and major section headings to section; ordinary history rows,
search, composer, Send and prose to body; structural controls to label; timestamps,
status, pagination and supporting scope to metadata; compact copy to small;
technical examples to code. Chat title appearance uses heading only where it is
a page title. Markdown h1/h2 semantics remain independently correct. Selected
states should use the existing surface/color/border roles rather than adding a
new weight scale. Inline component styles and rich-content payloads also need
review in the touched scope. Do not remove unrelated legacy declarations as a
bulk cleanup or call these counts resolved by passing a font test.

The design-system workflow runs these checks. Making its status merge-required
still needs a repository administrator before the migration gate can close.


## Contributing and extending

The versioned root README and AGENTS.md point to this guide. Compose supported
components before adding a new pattern. A shared extension includes its API,
variants, keyboard/focus and data states, specimen, product consumer, migration
limit and existing contract/component checks in the same change. PR evidence
identifies those items for the existing shared-component owner's review. Never
silently enlarge a legacy allowance or move canonical values into a page.

The repository now supplies versioned entry points for Codex, Claude Code and
Cursor, linked below. The design-system workflow runs the owning contract,
component and browser checks. GitHub policy verification found no merge-required
shared checks. An administrator must require `Design system contracts` before
team-wide merge enforcement can be claimed.

## AI contributor entry points

The team uses Codex, Claude Code and Cursor. Root `AGENTS.md` links this guide;
`CLAUDE.md` imports that entry point, and `.cursor/rules/design-system.mdc` is an
always-applied thin pointer to this same guide. These files are versioned so a
fresh checkout has the usage path. Instructions guide contributors; the contract
and component checks reject defined violations. Neither replaces design review.

Mechanisms verified against [Claude Code project memory](https://code.claude.com/docs/en/memory)
and [Cursor project rules](https://cursor.com/docs/rules). The Cursor rule uses
`.mdc` frontmatter and `alwaysApply: true`; no user/team settings are changed.

The browser proof uses Playwright's matching Chromium by default. Install it with
`npx playwright install chromium` before `npm run test:typography` in ui/.
`PLAYWRIGHT_CHANNEL` can explicitly select another installed channel.


## Local appearance-select correction

WorkspaceAppearanceSettings now uses Forge's shared SelectControl for both
native dropdowns. The same indicator frame is used in the shared specimen and
document-table editors, replacing the settings-only browser arrow. The real
native select retains its accessible label, binding, mode availability, required
semantics where authored and keyboard behavior. Type roles remain optional for
legacy profiles. The browser proof checks 32px reserved text space, a 16px SVG
inset 10px, native selection and disabled color mode at desktop and touch sizes.
This source correction remains local pending review. Before submitting the host
follow-up, publish the approved Forge change and pin CI's frontend checkout to
its exact commit. The current remote pin predates this local shared export.


## Section navigation pattern

A workspace opts into the shared app rail and section menus with
`left.navigation.presentation: sections` in its existing layout. Omission retains
the legacy split sidebar. The layout still supplies permission-filtered
applications, menu actions and topbar actions. Topbar actions become rail
destinations in sections mode using their existing handlers and parameters.
In shared Workspaces, place Overview and the signed navigation groups in the
same App sections rail as Chat and Workspaces. Omit unbound tools and keep
disabled destinations disabled. Rail icons use their accessible labels for
both hover and keyboard hints. Preserve focus on the trigger when a hint opens.

`SectionNavigation` is the shared structure. `WorkspaceSidebar` supplies live
menus and `Sidebar`'s `appearance="document"` variant supplies title-only history.
Use body for history/menu entries, label for groups and metadata for the history
heading. The canonical `sectionNavigation.css` owns geometry, shared semantic
appearance and the bounded phone-input size. Workspace branding stays in its
existing theme. Do not reproduce this pattern with application CSS overrides.

History refresh recovery uses small-role text followed by a shared secondary
compact button on its own row. The shell's `--app-history-content-inset` aligns
the document history heading, recovery content and row text. Keep the alert
semantics and current history visible during recovery. Do not inherit legacy
error colors or place the action inline with wrapping error text. A local review
must load the workspace style provider and its actual theme assets to establish
typography and color integration.

Workspace navigation uses the same compact recovery treatment while the layout
service is unavailable. The shared header stays in place while the initial
layout is pending. The existing workspace refresh initializes saved
preferences and the current destination if its response is the first
successful load. A temporary refresh failure for the same session leaves
previously verified navigation in place. Session resets and access
revocations still clear menu access.

`Root` hosts app destinations in `app.section`, independently of conversation
outputs in `chat.top`. Account controls retain their existing MenuBar handlers
when portaled into the rail. A modal phone drawer focuses its selected section,
contains Tab navigation, closes on Escape and restores its trigger. Search and
account disclosures handle their own Escape before the drawer. UI Settings
from the section account menu opens the existing settings content in a Forge
drawer. Switch Preferences and Connectors locally there so the current workspace
URL and drafts survive dismissal. Keep the standalone settings route for the
legacy header, direct links and OAuth returns. Disabled history
is not mounted, and selecting a collapsed rail section expands its menu.

The workspace menu subtree follows the existing drawer visibility: it is not
mounted while its phone drawer is hidden. This releases the native portaled
flyouts when the drawer closes and starts them closed when it reopens. The
fixed desktop rail stays mounted, and conversation history keeps its existing
retained lifecycle. Do not add a second dismissal listener or change the
selected destination to close a transient menu.

The real component is shown in `NavigationSpecimen` in the existing typography
component proof. `navigation-components-proof.html` accepts the same external
workspace theme and actual layout endpoint, with sample history supplied by its
local runner. Its destination content is explicitly a placeholder. A host's
authenticated window/draft/URL integration still needs its normal integration
checks before release. The section pattern supplies navigation; the document
message, composer and starter integration is described below. The complete
saved-output lifecycle remains unverified. Header/viewer controls are described
below.

Existing design-system CI runs the navigation/source-role checks and affected
shell suites. The typography browser proof exercises the specimen at desktop and
phone widths. Making checks merge-required remains an administrator dependency.


### Navigation appearance menu

SectionNavigation places ThemeModeMenu immediately above the account control.
It reuses WorkspaceStyleProvider and the existing appearance preference manager
for Light, Dark and System, including local persistence and settings synchronization.
The shared Forge Popover prefers right-end placement so the menu bottom aligns
with the trigger, while its native viewport containment, dismissal and focus
return remain intact. Menu options support Arrow keys, Home and End. The control
is unavailable until the theme catalog loads. Legacy split navigation is unchanged.
ThemeModeMenu.test.jsx exercises the real Popover and icons in the existing
design-system check; authenticated workspace integration remains separate evidence.

## Document shell header and viewer

`MenuBar` selects the shared document header only with the existing section
navigation activation. `ShellLocation` supplies the single label-role chat
heading, Back/Forward controls and the phone menu trigger. `ShellIconButton`
uses Forge Icon and the label role with a visible keyboard focus state.
Pointer focus explicitly clears Blueprint’s global outline; keyboard focus
retains the workspace focus tokens. Equal viewer targets and the approved gap
are checked alongside both input modes in the existing browser proof. The recipe owns
54px desktop and 56px phone headers, 18px shell glyphs and the 760px phone
drawer threshold. Coarse-pointer controls retain 44px targets; vertical phone
padding adapts to keep the header at 56px. The legacy shell keeps its 820px
threshold and existing controls. No workspace fonts or palette are in this code.

The brand portal sits in the adjacent sidebar masthead; its text uses section.
Search keeps its real handler and focus-return ref when portaled beside it.
The profile remains in the rail. Desktop navigation is visible by default;
its retained collapse/expand action is in the account menu. Existing approvals,
usage, backend selection, settings and logout callbacks remain available.

`ConversationWorkspaceSurface presentation="document"` portals the real Forge
runtime tabs and separate `panel-right` hide/show and maximize/minimize actions
into `MenuBar`'s header slot. The transcript and renderer mounts are retained.
The document surface measures its available width, including changes caused by
the navigation sidebar. With at least 760px available it keeps the 380px
transcript beside a workspace of at least 380px; narrower surfaces switch
between full surfaces. This replaces the viewport-wide 1180px cutoff, which hid
chat on laptop layouts even when both panes fit. Header alignment and layout
controls use the same measured state. Explicit expansion and workspace split
capabilities remain authoritative. Hide does not call close. Close still uses the owning
host's capability checks and handler. Named tabs stay visible for one object,
unless the host explicitly selects `tabs: never`, which retains a native shared
SelectControl. Ancestry actions, working/unread status, lazy first mounting,
retained renderer state, lifecycle callbacks and scroll restoration remain.
Optional renderConversation/renderWorkspace slots allow hosts and specimens to
supply content without copying the shell or its state controls.

The document header orders named tabs first, then the saved-output inventory,
then viewer actions. A selected history title uses interaction text over the
selected surface. Pointer focus clears the inherited outline; keyboard focus
keeps the neutral visible focus recipe. These states belong to the shared
pattern, while the active workspace supplies their values.

`useShellNavigation` owns native browser entries for section and main-chat
visits only while enabled. It preserves other query parameters and restores
known entries without adding a visit during Back/Forward. Its buttons cannot
leave the known current-session trail. Existing conversation selection and
window ownership stay authoritative. Legacy hosts retain replaceState.
Heading lookup requests header metadata without a transcript, listens for title
updates and discards late results. Destination-level URLs, reload recovery of
app-section windows and authenticated end-to-end history still need coverage.

The existing NavigationSpecimen now includes the actual header and workspace
surface. The local navigation proof uses those same components, the external
workspace layout/theme/brand name and sample conversation/output content. It
checks retention locally, not live business saving or output persistence.
Existing CI includes the affected surface, conversation and navigation-hook
suites. The existing typography browser proof checks header geometry, glyphs,
roles, one-object tabs and hide/show at desktop/phone sizes. The source-role
guard covers both new stylesheets and rejects raw colors, direct type scales
and important overrides. This slice does not complete UX1 or UX2.

## Document chat integration

Native new/conversation windows select the optional Forge `chat.appearance:
document` recipe. The actual App/Root, host NamedLookupInput, chat service and
Forge Chat/Composer remain the implementation. The existing component specimen
now includes their real message/composer/task components. It is a verification
surface, not a replacement application or a second theme.

Document BubbleMessage uses body for both compact right-aligned user messages
and unboxed assistant prose. Rich content inherits all five role properties;
code and authored headings retain their own semantic treatment. Avatar removal
is limited to this presentation. Native lookup and skill suggestions, uploads,
camera, microphone, stop/queue and host selector callbacks remain available.
The Tools disclosure uses the shared MenuField for Agent, Model and Reasoning
and retains the existing selection callbacks and focus return.
Phone headers retain visible Back and Forward controls with their actual
enabled/disabled state, alongside the menu trigger, location label and existing
shell utilities. Coarse-pointer history actions retain 44px targets. Native
browser Back remains available as well.

The header's SavedOutputInventory consumes structured workspace objects from
server-projected attachments, live windows and in-memory history. It deduplicates
object identity by highest revision, rejects foreign-chat and non-reopenable
objects and does not invent outputs from ordinary text. Reply links stay with
the original owning reply across revisions. Close retains the inventory entry;
Hide retains mounted renderer state. Reopen uses the existing fresh metadata
and authorization path. Browser storage retains bounded window IDs and surface
preferences only, never a trusted descriptor or report payload. On reload,
fresh server descriptors are required. The sidebar reads the window-level form
signal directly, so opening an output without a datasource does not throw.

Reading position and following state are retained per chat. Wheel/keyboard/touch
navigation toward earlier messages releases automatic following; background completion cannot force a
reader to the end. Sending re-enables following. Focused drafting, narrow
screens and an explicitly hidden workspace prevent automatic surface promotion.

Home, prepared-task and conversation drafts use separate keys in the existing
session draft store. Task Back and refresh preserve exact edits, including an
intentionally empty draft. Explicit New Chat keeps chatRuntime's existing
blank-draft reset and clears the prepared-task URL parameters; it is distinct
from restoring a chat or returning from a selected task.

The existing typography browser runner checks actual role propagation, input,
keyboard focus and Tools at desktop and touch sizes. Existing host suites cover
inventory, attachment origin, preferences, reading and the datasource-free window.
The existing native metadata-loader test checks document appearance survives
host loading. Local full-app fixture review adds Home/tasks, draft/reload and
open/hide/close/reopen checks. Keep fixture coverage separate from authenticated
existing-chat/report reads: neither establishes live saving, access recovery or
one complete report lifecycle. Destination restoration, authenticated narrow
coverage and that lifecycle remain required before report-family migration.
Legacy inline Tool Feed presentation and report-body split overflow remain
separate UX2/report migration work; corrected shell controls do not approve
whole-surface parity.

### Home metadata, slots and role verification

Core's optional `StarterTask.resultLabel` survives the host task normalization
and is passed with the available tasks to Forge. Its document browser displays
the short caption and searches it along with title, description and category.
Core also publishes optional `ui.composer.placeholder` as workspace metadata
`composer.placeholder`. `chatService` forwards a nonempty value in the existing
`NamedLookupInput` input props, through Forge Composer; omission keeps the
existing input hint. Neither field executes a task, changes permissions or
promises output persistence.

The host supplies `renderHomeRecent` to native Forge Chat. The shared
HomeRecentConversations component reads up to three actual conversations through
the existing client, normalizes the page, resolves titles/timestamps and reuses
`openConversationInMainWindow`. It handles loading, empty and retry states,
refreshes on conversation/metadata events and discards stale results. Its
section heading uses section, conversation links use body and supporting labels
and dates use small. The Forge-owned library transition hides this slot with
the Home question and composer. Task selection prepares an editable draft;
returning preserves the mounted browser's filters and that draft.

The quiet document sidebar uses body for New Chat, search and history text,
metadata for Conversations, and section for the masthead brand. Shared navigation
CSS owns the masthead/history insets, title measure and vertical rhythm, while
the workspace may select scoped role values for brand and history heading.
No customer palette, vendor typeface or private role value belongs in this
repository. History search, refresh, selection and removal remain functional.

ChatSpecimen includes the real native Forge Chat Home as well as the existing
message/composer/task examples. The existing desktop/touch typography runner
checks the native Home heading-to-composer gap and composer-before-task order
with a short list. It checks every category control's small role and perturbs
all five small-role properties on category controls and task descriptions;
real message prose retains its five-property body-role check. Public specimens
use generic content; workspace fixtures supply private branding and measured
reference values. Actual-application comparisons add Home/library/recent,
draft/history and shell-control evidence without replacing these shared checks.

## Canonical report output handoff

In document presentation, `canonicalReportSources` reads admitted assistant and
iteration content, including Core's `assistantFinal`. `workspaceAdapters` maps
supported report assemblies into the existing workspace-object contract.
Progress projects transient `rendering` state to name its phase. Chat keeps the
report link hidden until its native turn ends and the report is committed. The
finished reply and link appear together below activity. Pending reports cannot
open, enter saved outputs or persist in workspace history. Document chat keeps
the draft and building strip out of the transcript when it routes to the workspace.
Legacy, unsupported and diagnostic rendering retain their existing paths.
While an admitted document turn is pending or running, keep its reply text,
generated files and report body in the canonical store without mounting them in
chat. `BubbleMessage` defers content; canonical report links wait with it. The
workspace-enabled document layout keeps native execution before its reply within
the same user segment, preserving steering and foreign boundaries. Release the
response when the turn ends. This also applies in developer mode. Execution inspection and review
controls remain in their existing separate surfaces. Legacy/foreign presentation
keeps its existing admission and rendering behavior.
Conversation, turn (message fallback), scope and report ID form the
identity. Same-turn revisions and reset generations update that object; different
turns stay separate unless a backend descriptor supplies shared identity.
Ordinary answers and foreign, incomplete, unsupported or diagnostic reports do
not create empty output tabs.

`InlineReportWorkspace` resolves the current report from the admitted chat store
and mounts the existing report reader. Keep sources and data out of navigation
preferences: `workspaceSession` persists bounded open/closed IDs, selection and
surface mode only. The originating `WorkspaceAttachmentCard` uses label for the
report name, metadata for its version/state and shared Lucide icons. The compact
document link, neutral keyboard focus and viewer controls belong here; workspace
assets supply their reviewed values.

Hide retains the view; close retains its reply link and inventory entry. Reopen
and reload resolve fresh admitted descriptors and honor explicit reopen limits.
Unavailable sources and renderer failures produce recoverable states; retry
remounts the reader through its lifecycle attempt. Already promoted Tool Feeds
retain workspace ownership after close in document mode. Untouched authored-inline
feeds keep their existing placement. Phone viewing moves approvals, usage and
backend controls into the existing account menu, preserving their handlers.

`OutputHandoffSpecimen` in the existing component proof mounts the actual
`ChatFeedFromChatStore`, `ConversationWorkspaceSurface` and report reader. Its
prepare/complete actions demonstrate the same report identity across the handoff.
Existing
component/service and desktop/touch browser checks cover handoff states, role
propagation and retained Home behavior. Actual-app fixtures cover two reports,
exact drafts, close/reopen and reload; signed-in desktop read-only evidence
covers returning to an existing report after reload and chat switching. This
extends the earlier unverified-lifecycle notes only for these paths. Report-body
migration, authenticated access-loss/recovery, cross-device retention and other
report families remain open. Phone evidence uses browser touch/viewport
emulation. Local review still precedes submission and dependency publication.

## Output recovery

`WorkspaceOutputState` is the shared in-view loading and recovery composition.
It uses Forge section/body typography and secondary/ghost buttons, with status
semantics while loading and an alert for denied, unavailable, network or renderer
failures. Try again repeats the owning read; Return to conversation uses the
surface's existing handler and retains its draft, output link and inventory.
The host stylesheet supplies spacing and semantic text colors. Do not add a
parallel type scale, private brand values or a separate error theme.

`InlineReportWorkspace` calls `readWorkspaceReport` on reader mount and retry.
That service probes the existing identity, reads the owning transcript through
`readConversationHistory`, and reuses Core's canonical snapshot reducer/projector
to validate conversation, turn, scope and report identity. Denied, missing or
foreign fresh sources cannot fall back to cached report content. Later admitted
stream revisions remain available after validation. The existing opaque account
scope fence rejects stale responses; the SDK's unauthorized handler still owns
sign-in. These client checks do not grant backend access. A closed loading reader
ignores its late result. Retained hidden readers do not poll for permission
changes; fresh validation happens on mount or retry.

Hosted `ToolFeedDetail` uses the same recovery actions and opening/failed lifecycle.
A null or empty result shows recovery rather than a blank viewer. Denied cache
and wired signals are discarded, and late read or metadata responses from a
different account scope are ignored. Hosted report materialization and render
failures conceal incomplete bodies and exports behind recovery. Authored inline
feeds and existing report-body presentation retain their established behavior.

The maintained `OutputHandoffSpecimen` exercises the actual reader with a neutral
canonical fixture and neutral identity response. Existing Root, component,
source-role and shared typography browser checks cover the extension; no workflow
or backend schema was added. Actual-app local responses verify denied, missing,
network, retry, return, delayed-close, two-report and reload paths at desktop and
emulated phone widths. A signed-in existing report verifies a fresh successful
read, close and reopen. Production permission revoke/regrant and real account
switching still need separate integration evidence. Existing global notifications,
other workspace flows, cross-device retention and report-family migration remain
outside this recovery extension. It does not complete UX1 or UX2.

## Workspace destination routes

In sections mode, `useShellNavigation` carries the selected catalog destination
in native URL/history entries. Workspace identities are application and nested
menu IDs, not window keys, descriptors or input values. `WorkspaceSidebar`
resolves each selection or restoration against the current permission-filtered
layout and reuses its existing window action, provider identity and parameter
bindings. Action sections use their current catalog action. URL actions keep
their isolated-tab handler and are not executed by route restoration.

Missing or disabled destinations show an unavailable state with navigation
retained. Required context comes from current inputs; an unresolved binding asks
for selection rather than persisting private context in the URL. `Root` matches
the section view to both section and destination, so a stale view cannot supply
an unrelated cached window. Overview clears the destination and retains the
existing landing composition. Conversation path synchronization ignores an
unchanged path and preserves independent `app.section` windows during delayed
chat startup. Returning to Chat selects its native window and retains its draft.

Use `SectionDestinationButton` for destination rows. It applies the complete body
role and `aria-current="page"`; shared navigation CSS supplies semantic selection,
neutral visible keyboard focus and no extra pointer outline. `NavigationSpecimen`
uses the actual control for ordinary, selected and disabled states. Workspace
branding, fonts and role values remain workspace-owned.

Existing CI suites and the shared browser runner cover route restoration and
the control's five-property body-role and focus/selection states. Actual-app
fixtures cover desktop and emulated phone navigation. This extends the earlier
destination-restoration coverage gap only for these paths. Signed-in metadata,
Back and reload are verified separately; a blocked read-only-preview datasource
request leaves live rows and business actions unverified. Existing destination
bodies, icons and Overview are preserved. Other workflows, report families,
cross-device and real permission/account changes remain open. Local review,
dependency publication and merge-required check policy remain release gates.

## Reading document integration

The Tool Feed host forwards an authored root `ui.appearance` and marks its outer
wrapper with the resulting `data-forge-appearance`. Forge owns the document's
geometry and role consumers. A workspace can narrow its legacy compatibility
selectors around that marker, without the host containing product-specific CSS.
Explicit `hideLabel: false` is retained when forwarding workspace actions.
The settings pilot now renders its externally supplied authored Container,
including nested regions, rather than rebuilding identity fields in a bespoke
proof layout. Its neutral local datasource is declared in the pilot context.
Workspace proof fixtures continue to supply labels, values, theme and assertions.

### Analytical report hosting

A canonical report selecting `viewer.appearance: document` is hosted inside the
existing `ForgeThemeBoundary`. Forward the compiled document/spec to
`ReportRuntime` and the existing export action through `reportActions`. Forge
owns document/header/panel/table/date-control geometry and typography. The host
retains lifecycle, validation, data materialization, filtering and export
callbacks. Selected document actions use the public Forge button/icon roles;
legacy reports keep their existing path. Do not add a branded report stylesheet
or bypass the workspace boundary. The hosted report render regression covers
selected document and legacy consumers; the shared specimen/browser check covers
actual controls and input modality.
The existing required `npm run test:typography` runner includes the real hosted
report render regression before its browser proof. No CI workflow change is
needed. Shared dependency references still need their eventual approved commits
when this local package is prepared for PR submission.

### Local report review choices

Canonical checkbox review tables and legacy planner tables use Forge `ReviewTable`.
The canonical host keys compilation to report content and authored sequence so
ordinary history refreshes cannot erase a selection. A new source revision resets
local choices. The same compiled fill/print snapshot supplies PDF export. No new
save callback is introduced. Legacy Submit/Preview payload creation, enabled
rules and CSV callback remain in the host. The existing required typography test
includes a mounted selection/export/reset test; RichContent SSR uses jsdom to
share the linked UI dependencies' React runtime.

## Document request lifecycle

Section-navigation workspaces place the actual TurnProgressStatus inside the
active iteration's RunActivity in ChatFeedFromChatStore. Legacy shells keep their existing
top-level status. Select one running iteration ahead of queued pending work;
queued requests must not duplicate the status or redirect Stop. Connection-only
bootstrap status remains available before an iteration exists.

RunProgressView consumes label/body/metadata roles and shared icons/buttons.
Elapsed time has no live announcement; phase updates use polite status. Public
task narration remains a separate admitted channel from private reasoning and
tool bodies. Inline document status sets publicNarrationInFeed so the original
assistant transcript and attachments own that text once. Standalone status keeps
public narration; operational fallback remains when no public task exists.
Normal document progress omits tool/token telemetry; developer
execution details remain available through their existing path. Stop keeps the
actual scoped cancelTurn handler, waits for authoritative lifecycle, and exposes
a recoverable local failure. A new turn clears the previous stopping state.
RunNotice uses the same body/label grammar for failed/canceled requests. Review
and retry preserves the existing composer-prefill action; it never submits.

Queued approvals open the shared Forge right-side drawer at the wide size
(560px, bounded by the viewport) whether the request contains a review table,
schema fields or arguments only. The bell lists one row per request and opens
one drawer at a time. Closing it leaves the request in the queue. A confirmed
decision removes that request and updates the pending count. The native
scrollable body holds the review and the footer holds Reject and Accept. The drawer owns the themed portal and
keyboard dismissal. MenuBar retains the existing decision target, payload,
permissions and focus return. Inline elicitation still uses RequestReviewDialog.
Document review selects SchemaBasedForm field-tracks. Bell approvals with one
to three planner rows show stacked summaries using the declared field labels
and order. Each row retains its inclusion checkbox. Four or more rows use the
existing review table with its authored column dimensions. Inline elicitation
keeps its existing review layout.
Resolved or submitting tables disable native selection; reviews can omit the
CSV action. Decision failures retain edited fields and choices and explain
that an unconfirmed outcome must be checked before retrying. Legacy review
content retains its existing presentation when document selection is absent.

RequestLifecycleSpecimen demonstrates the actual neutral progress, notice,
dialog, editable and locked review table. Existing required Root/typography tests
and browser proof cover the scoped handlers, field forwarding, roles and states.
No CI workflow or private palette/font dependency is added. Actual-App local
examples use synthetic transcript/API responses, not live business execution.
Live stream reconnect/cancellation receipts, queue/steering visual integration,
real approval/provider schemas and permissions remain separate verification.

## Authored activation and existing reports

The sections shell marks its application root as document presentation. Unmigrated
app destination bodies explicitly restore the selected theme with `legacy`.
Core's optional `presentations.document` mapping supplies a workspace-owned profile
without changing global theme or stored preferences. Native document chat,
authored document Tool Feeds, report viewers and review content mark their owned
Forge boundaries; content and owned dropdown portals use the same role values.

In the opted-in document workspace viewer, a saved canonical report without an
explicit appearance receives `viewer.appearance: document` in a shallow render
copy. Its title, blocks, data, query references, identity and permission checks
remain unchanged. Nothing is persisted or backfilled. Explicit appearances and
legacy shell viewers remain authoritative. Fresh-read, account fencing and report
version selection still precede rendering. The existing hosted-report suite
checks actual rendering, untouched saved content and retained viewer options.

## Observable progress in document chat

The progress indicator animates from the existing motion token, falls back to
the shared 120 ms fast-motion value when that optional token is absent, and
respects reduced motion. Label, metadata and body roles remain the only text styles.
Elapsed time stays outside live announcements. Completed/running/queued step
counts come from identified scoped tool events, not an estimated percentage or a
claim about the total work remaining. Runtime tool names stay in developer details;
the public chat and footer use plain activity labels. Document feed progress
always omits operational/result narration. The finished reply owns those findings
once the turn ends; draft public messages wait with that reply. A pending
canonical report supplies the phase label "Preparing report".

Document execution details start collapsed and preserve the user's choice across
updates. Required elicitation can still expand them; legacy expansion and linked
polling remain. A watched live activity area becomes a completed status in the
same place and size. Historical replies do not acquire new live-progress records
on reload. Stable responsive control geometry and the return-later note from the
accepted start prevent ordinary phase changes from adding/removing rows.

The existing history-scroll controller preserves deliberate reading positions
when native document work ends. For someone still following, reveal the current
answer's beginning if needed, then hold instead of jumping to a long answer's
bottom. Wait for final content that mounts after completion. A new submission
resumes following. Footer approval controls keep their alignment.
User activation of an existing disclosure releases following before its content
resizes, preserving the reading position and focused control. The same controller
handles native expanded controls and interactive shared section headers. Other clicks retain
their ordinary following behavior; a new chat submission resumes following.

RunProgressView observes a stable active-turn progress key. Thirty seconds without
a changed activity, public update, model step, tool state or canonical report fact
keeps the current phase and adds "No new updates" with the observed quiet time.
Report sequence, reset, block and datasource sequences are scoped to the active
turn. A timer tick, unrelated history render or elapsed time is not new progress.
A real new update clears the quiet notice;
input-required and stopping states remain distinct. This is an observation of the
client's received progress, not a diagnosis of a failed connection or a backend
timeout. Stop still waits for authoritative cancellation confirmation.

When the document feed owns active progress, the global footer omits its duplicate
task label and clock. Connection failures, attention states and pending approval
counts remain visible. Ordinary completed status and legacy presentation keep
their existing behavior.

RequestLifecycleSpecimen uses the actual component under a document boundary;
its local "Complete example step" action demonstrates resuming after a quiet
period. Existing Root/progress contracts and the existing typography browser
runner cover quiet-state recovery, normal cancellation, role/bypass guards,
desktop/narrow layout and reduced motion. No new workflow or backend API is needed.

## Shared report presentation delivery

Keep the Forge source checkout and Go module pin aligned when embedding report
renderer changes. The host uses an authored navigation label for placeholder
report titles while retaining an explicit saved name. Read-only date-range labels
use locale-readable calendar dates in UTC; editable values remain exact source
dates, and invalid/reversed ranges retain a literal fallback. Existing Root and
feed projection checks cover these boundaries.

## Anchored menus and panels

Use `Popover` from `forge/components` for shell-owned anchored panels. Follow
[Forge's canonical positioning rule](../../forge/doc/typography.md#anchored-panels-stay-visible):
preferred placement can flip above, below or beside the trigger; panels keep
12px viewport padding, use the existing portal, and scroll oversized content.
Preserve dismissal, focus return, disabled state and nested controls. Do not
replace this behavior with local absolute-position CSS or raw Blueprint Popover.
Native selects and modal dialogs retain their platform semantics.

## Application selection context

An authored `window://namespace/name` child link routes to its destination
namespace. A foreign namespace does not inherit the parent's provider hint or
admission; the host resolves and admits that destination independently. Relative
and same-namespace links retain their catalog routing. Original parameters and
parent window state remain intact. The standalone navigation render regression
covers both signed and unsigned responses, destination datasource context,
return to the parent, and denied child admission without data execution.

Workspace applications can declare `scope: {keys: [entityId, entityName]}`.
Menu-opened windows receive `context.handlers.applicationScope.get(context)` and
`set(context, values)` through the shared Forge host services. Successful updates
return `true`; undeclared keys or missing window ownership throw. This is UI context,
not authorization. The producer continues to authorize resource and data access.

Menu bindings use the application's selection instead of a different focused
window. An optional `scopeLabelKey: entityName` displays the current selection next
to the menu title. Changed keys close dependent views in that application without
replaying queries; the selector stays open. Scope is kept only in memory and reset
on an authenticated workspace/user change. See Forge's `doc/application-scope.md`
for the shared store and nested-window contract.

## Workspace chat overlay

The document shell owns the overlay grid and its bounded height. Expanded chat
keeps the composer visible below an independently scrolling transcript; flex
children must not determine the overlay's intrinsic height. Collapsed chat hides
the generated window host even when that host declares inline flex layout.
Split and overlay modes reuse the same mounted chat and preserve the draft.

NavigationSpecimen uses the real Forge Chat with long synthetic conversation
content and a full-height flex host. The typography browser gate verifies the
input and Send control are inside the expanded overlay, transcript scrolling,
collapsed visibility, and draft preservation when switching back to split mode.

## DS2 workspace chat placement

The existing WorkspaceChatDock keeps its single mounted conversation while changing presentation. DS2 opens split chat on the left by default and uses one ghost three-dot Chat options trigger with Split on left, Split on right and Overlay choices. The current choice uses the shared semantic selected background and foreground without a decorative checkmark. The native dropdown owns dismissal, keyboard movement, Escape, focus return and the expanded ghost-trigger treatment. Baseline retains its existing controls.

The overlay moves by its header using the installed drag library, remains within the workspace and reclamps after resize. Reset position returns it to its centered starting position. Keyboard users can focus the header and use arrow keys to move or Home to reset. Focus stays inside the existing border through the shared keyboard-only recipe; pointer activation adds no outer ring. Drafts stay mounted across placement, closing, reopening and theme changes. The local placement preview uses these actual controls with independently authored sample content and the exact shared Global CSS definition.

Design reference: ChatGPT's compact, movable [companion window](https://help.openai.com/en/articles/9295241-accessing-the-launcher-chatgpt-macos-app). The left/right choice is this host's workspace control.
## Questions in the conversation

In document chat, ordinary schema questions in the active native conversation
use Forge's exported `AccessibleSection appearance="document"`, existing
`SchemaBasedForm` field tracks and shared actions. The producer supplies the
question, neutral choices and any defaults. A no-default radio enum stays
unselected; the form owns required-field validation. Continue submits through
the existing authoritative callback. Skip/Cancel send an empty response.
Errors retain the answer and do not resume the run.

`ElicitationOverlay` and the chat feed share the existing pending-elicitation
bus and display each question once. Permissions, planner reviews, sign-in/OOB
requests, resolved history, other conversations and legacy chat retain their
existing dialogs. No business-specific schema, new endpoint or parallel state
is installed in the host. The UI does not infer an answer from ordinary chat.

The actual shared section and disclosure appear in FoundationSpecimen. The
required typography suite includes native form/response tests and desktop/touch
section geometry, typography and keyboard disclosure checks. Real workspace
integration should also be reviewed locally with its own authored question.


### Managed appearance choices

The managed theme catalog supplies the complete list of choices. Do not add an
unthemed Forge default option to that picker. A saved selection for a retired or
unavailable profile resolves through the existing catalog default; applications
without a catalog remain unthemed. Retained theme values and font registrations
stay intact.

In DS2, Chat defaults reuses the existing Forge SelectControl for Agent and Model
and the shared Skeleton while their native metadata request is pending.
Connections uses the same Skeleton through its existing loading state. Preserve
the original callbacks, saved preferences, loading announcements and recovery.

## DS2 application navigation

### Workspace-owned grouped navigation

When the native layout supplies `left.navigation.groups`, sections presentation
uses its ordered references across every theme. Each reference resolves against
the current admitted tree after personal visibility, and activation retains the
original application, provider, parent menu path, action and scope. Missing
references and groups with no visible options add no controls. A personal menu
label wins over the optional display alias. Native disabled state and missing
input handling remain separate from access filtering. New applications not
mentioned in the groups keep their existing application entry.

The groups reuse Forge NavigationFlyout, Icon, Menu and MenuItem, their semantic
typography/appearance, native focus return and keyboard/pointer dismissal.
Current state follows a member's original selected destination; opening the menu
does not select it. The existing phone drawer owns the menu subtree lifetime.
Check Light/Dark, compact layouts, access withdrawal, personal hiding and a
contrasting brand through the same renderer. Without configured groups the
following legacy application-navigation behavior remains in place; it is not
silently migrated by the grouping capability.

WorkspaceSidebar renders the current authorized layout without substituting
reference-design labels or actions. In DS2, Overview and the first visible
producer application's categories appear directly in the rail. Each additional
authorized application with visible destinations follows as an icon-and-label
entry. Keep the DSP/application switcher and the personal My workspace entry
out of this rail; do not repeat the application collection around its categories.
Saved collection selection continues to own native context loading but does not
replace these primary categories. The personal workspace configuration and its
existing resource routes remain intact, and other profiles retain their native
application selection and personal workspace UI.

Application labels and Lucide icons come from the signed-in account metadata
after explicit personal visibility preferences. Hover opens each additional
application's original options through NavigationFlyout, including a single
option. Click, tap and keyboard open the same menu; only choosing an option
follows its original route. Preserve context selectors, required inputs,
disabled states, provider ownership, scoped routes and the original menu tree.
Hidden or empty additional applications add no entry. Do not infer access from
the reviewing account, hard-code available applications or guess a landing page
from report order. Navigation appearance never grants publication or data access.

The number and order of additional applications and their options come from
native layout metadata; no product-name allowlist or fixed count is used. Each
newly admitted application follows the same entry and menu recipe. Resolve its
icon through the existing Lucide registry, using the existing application-icon
fallback when a declared icon is absent or unsupported. Preserve native rail
scrolling and viewport-safe menu placement/scrolling as collections grow; do not
remove options to fit. Check multiple applications, long option collections,
long names, icon fallback and access refresh independently of visual examples.

Overview, unavailable destination states, category groups, Manage Workspace and
Reload navigation retain their existing actions. Known legacy icon names use
the matching existing Lucide glyphs in DS2. Native aria-current follows the
actual destination; opening another menu keeps the neutral hover treatment.
Tab/Shift+Tab reaches the visible categories and applications in rail order;
Enter/Space opens the existing menu, arrow keys reach its available options,
and Escape dismisses it. Reuse the native keyboard-only inset focus policy and
existing semantic values in both modes. No alternate router, scope store,
permission check or focus mechanism is added.

### Appearance before application chrome

The startup screen keeps one message, "Loading your workspace…", during metadata and appearance loading; its existing stage progress is unchanged. The light-mode shimmer uses the existing secondary and primary text colors for readable contrast, retaining its timing and reduced-motion treatment. Access-page actions use plain text labels; the sign-in action is "Sign in" for every provider, while provider discovery and the existing authentication callback stay unchanged.

Agently's existing workspace style provider completes its metadata and Global CSS
load before exposing the interactive application. Its readiness follows the
existing load promises, including stylesheet preparation and theme selection;
it does not add a cache, assume Design System 2.0, or change preference ownership.
The existing account/workspace-scoped selection wins when available. Unavailable
saved themes use the catalog's configured default, and intentional unthemed
workspaces continue to use their existing appearance after metadata resolves.
Color-mode resolution remains owned by the same manager.

The routes stay mounted but hidden during initial appearance loading and native
sign-in recovery, preserving auth discovery and in-memory drafts. OAuth callbacks
and the native sign-in screen must remain reachable. An initial load failure
keeps unthemed app controls hidden and exposes the existing application recovery
action. UI Settings uses the native router in both directions to retain the
active provider and avoid another document/theme bootstrap.

After the shell is ready, keep the applied theme visible during refreshes for
the same account and workspace, including verified credential renewal. The
native session reset still runs. Keep conversation history mounted during the
fresh navigation read, clear the previous scope and discard its late reads.
Initial load, sign-in recovery, account or workspace changes, and withdrawal of
the active catalog retain their loading or recovery behavior.

Accessibility: pending app content uses the native hidden state and is absent
from keyboard navigation; a status announces appearance loading. Ready controls
retain their component-owned semantics and focus recipes. Theme loading does not
add a focus or input-modality listener. Check pointer and Tab/Shift+Tab navigation
in both color modes and preserve other themes' native focus behavior.


At the existing compact-shell breakpoint, the shared component system reuses the native
navigation drawer for Workspaces as well as Chat. Desktop keeps its fixed workspace rail.
Opening and dismissing the drawer retains native focus return and leaves the
active table and its pending draft mounted. Use the same shared table-edit
review and inset keyboard focus policy in both color modes.

## Brand-independent component behavior

Read the prepared Global CSS resource's existing --forge-component-system token
once and forward it through the native WorkspaceStyleProvider/ForgeThemeProvider
boundary. Shared structure, controls, interactions and owned portals follow this
component system; selected brand/profile IDs supply appearance. Keep the current
style-readiness, font loading, saved selection and account/workspace isolation.
A theme profile cannot select another navigation, settings, table-edit or save
implementation. Existing unmarked packages retain their compatibility behavior.

Owned pages declare their common editable columns, native guards, operations and
list presentation directly on the page/table metadata. Theme overrides are not
feature switches. Never branch component behavior on a username or reviewing
account. Producer/server authorization remains authoritative for every account;
visual availability and a synthetic test principal never grant data permission.

The historical DS2/Baseline names in the examples above describe the migration boundary. New brands in the shared package use the same component context, semantic mappings and interactions. Unmarked legacy packages retain their prior contract; do not create another brand-specific component branch.


Shared application shell/chat mappings live in `ui/src/styles/shared-components.css`.
A new brand reuses this file and the loaded shared Global CSS; it supplies semantic
appearance values and registered fonts through AI Studio. Do not clone a profile
stylesheet to obtain navigation, Chat, settings or editing behavior. Common menu
names belong in the owning navigation records, with personal naming preferences
applied afterward. Keep legacy theme-label declarations out of new workspace
configuration; the pinned host's native menu uses `title`.

## Shared dialog controls

Code comparison and the Goal editor use Forge Dialog and shared typography.
Code comparison keeps the existing available versions and manual keyboard tab
selection. The Goal editor uses the shared selector recipe and FieldLabel.
Feedback and Starting tasks use the same Dialog, FieldLabel, Input and TextArea
recipes. Their existing host handlers retain save, retry, cancellation and form
validation behavior.

### Hosted report controls and print preview

The [embedded report composition](embedded-report.md) documents the local shared
same-page viewer candidate, including native launch binding, ownership, loading,
keyboard and responsive behavior. It reuses ReportWindow; it does not duplicate
report admission, filters or export logic.

ReportWindow composes the existing ReportFilterBar in the shared report toolbar.
The native drawer and empty-state Filters action share one controlled open state;
original draft, date validation, Apply/Reset callbacks, admission and execution
remain with their existing owners. Opening metadata uses the native Skeletons.
The owning Forge guide documents toolbar anatomy, loading, keyboard behavior,
section cards, responsive layout and print pagination.

WorkspaceStyleProvider forwards the current admitted global font descriptors
through ForgeThemeProvider. The canonical print preview uses those same fonts
for isolated chart images and a Light paper scope inside the current frame.
Replacing or withdrawing the global resource replaces or clears these fonts with
the original style lifecycle. No additional font request is introduced. CSV keeps
the selected table, hosted XLSX keeps the full workbook, and PDF and Print Preview
keep the complete report; existing table-only XLSX callers remain unchanged.


## Workspace Overview sample dashboard

The existing Workspaces route without a destination renders Forge's
`SampleDashboard` from `forge/patterns` in the document theme boundary. The
Workspaces and Overview actions share a rail and retain their native route,
history, drawer and current-destination behavior. Named destinations keep their
native WindowManager tree; errors retain their native recovery content.

This is explicitly the Sample campaign portfolio: invented data and sample
review actions remain labeled. The host supplies no business schema, query,
permission rule or fake live-data binding. Real data adoption is a separate
producer-owned change. The component and its catalog example share one
implementation and semantic appearance roles across themes.


The signed-out `WorkspaceAccessPage` now supplies its existing logo, startup
appearance and authentication callbacks to Forge’s shared `AccessPage`.
Forge owns the responsive entry geometry, typography roles and feedback anatomy;
the native `WorkspaceStyleProvider` still owns the application boundary, and the
host still owns OAuth, session decisions and navigation. The existing inline
checking-authentication compatibility view is unchanged by this extraction.
