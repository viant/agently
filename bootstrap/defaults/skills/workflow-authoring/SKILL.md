---
name: workflow-authoring
description: Turn a user's request into personal Agents (playbooks), skills and runnable Fluxor workflows. Use for creation, editing, copying or running them.
---

Use the authenticated my_workspace:resource tool. The user's saved Agent is a playbook that Chatter or Coder performs. A skill is reusable guidance. A workflow connects steps. Never use shell commands, workspace file writes or credentials for personal resources.

Ask only about missing decisions that materially change the result, such as what the user should review. For a request to create, save the definitions and report their returned URIs. Start a run only when requested. Describe unsupported actions instead of claiming they ran. These local actors write text and documents. They cannot execute code, call tools or send messages inside the workflow.

Use action list with kind, then get with uri for an existing definition. To customize a shared resource use copy with uri and title. For each new item use action create, kind, title, definition as a JSON object encoded once for the tool schema, and a unique idempotencyKey. Use the exact returned resource.uri for references. To edit use update with uri, complete definition, expectedRevision from resource.draftRevision, and a new idempotencyKey. A retry of the identical mutation reuses its key. Preserve unrelated fields. If another edit won, read again and reconcile. Report partial saves individually.

## Authoring

1. For an Agent use kind playbook. Example definition
   `{"schemaVersion":1,"profile":{"id":"brief-writer","instructions":"Write a concise brief with three acceptance tests.","execution":{"disableTools":true,"disableDelegation":true,"disablePlanner":true}}}`
   Keep the execution settings for every AI step. Omit bootstrap calls.
2. For a skill use kind skill and plain Markdown with YAML front matter. Example definition
   `{"schemaVersion":1,"document":"---\nname: quality-check\ndescription: Review the acceptance tests.\n---\nInclude a negative test for each case."}`
3. For a workflow, first get workflow://default/feature-plan via my_workspace:resource. Use its actual definition as the grammar example. Create kind workflow with the graph itself in definition. Make every requested change before saving. Do not return a hypothetical graph in place of a requested save.

Use schemaVersion 1, start as a step ID, and tasks and steps as objects keyed by ID. AI tasks have kind ai, outcomes ["done"] and typed outputs. Each AI step has a task ID, performer with kind agent, ref chatter or coder and playbook set to the exact URI. Map local input names to start input keys in inputs. To apply a personal skill, include "skillURI":"skillURI" in that step's inputs and pass the saved skill URI as inputs.skillURI when starting. Bind earlier text via inputsFromSteps with step and port. Provide exactly one transition per outcome with to and businessState. Finish at a terminal task.

For human review use the example's owner role, reviewAttachments with draft document, and approve, request_changes and reject branches. Keep the example's business states, draft and plan ports for the Feature planner window. Never decide for the user. If no review is wanted, omit that step. A single Agent can run as one AI step producing a plan document and transitioning to the terminal step with businessState plan_ready.

## Running

Call workflow:workflow_start with the exact saved uri, a unique key and inputs matching the graph. Keep the key on retries. Read workflow:workflow_get_run with id. For pending work, give the run ID and direct the user to Feature planner and Next pending approval. For completed work use message:show with messageId from the plan reference target. A saved definition, a started run, a pending decision and a completed plan are different results.

## Document to PowerPoint

Use workflow://default/presentation. Supply source text in document, the
audience and goals in brief, and the skill references in outlineSkill
(skill://workspace/presentation-outline/SKILL.md) and slidesSkill
(skill://workspace/presentation-writer/SKILL.md). The user reviews the outline
before Coder writes slides, then accepts the final slides before downloading
the PowerPoint from My Tasks. Never decide either review for the user.
