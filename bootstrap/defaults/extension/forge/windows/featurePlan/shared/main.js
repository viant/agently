(() => {
    const uri = "workflow://default/feature-plan";
    const form = context => context.handlers.dataSource.getFormData() || {};
    const update = (context, fields) => context.handlers.dataSource.setFormData({
        values: {...form(context), ...fields}
    });

    async function call(name, args) {
        const response = await fetch("/v1/tools/" + encodeURIComponent(name) + "/execute", {
            method: "POST", credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(30000),
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(args)
        });
        if (response.status === 401) throw new Error("Sign in again to access the planner.");
        if (response.status === 403) throw new Error("You do not have access to this action.");
        if (!response.ok) throw new Error("Workflow request failed (" + response.status + "). Refresh to check its status.");
        const body = await response.json();
        const result = typeof body.result === "string" ? JSON.parse(body.result) : body.result;
        if (!result || result.isError) throw new Error("The request failed. Refresh to check the saved state.");
        return result.structuredContent || result;
    }

    const runTool = (name, args) => call("workflow:workflow_" + name, args);
    async function readOutput(record, port) {
        const ref = record.references?.find(item => item.port === port);
        if (!ref || record.reviewIncomplete) throw new Error("The reviewed document is unavailable. Refresh to retry.");
        const message = await call("message:show", {messageId: ref.target});
        return message.content;
    }

    // Only one read loop may update this window. Manual navigation supersedes it.
    function select(context, runId) {
        const request = crypto.randomUUID();
        update(context, {request, runId, task: null, brief: "", plan: ""});
        return () => form(context).request === request;
    }

    async function review(context, task, current) {
        const detail = await runTool("get_assignment", {id: task.id});
        if (!current()) return;
        if (detail.status !== "active") throw new Error("This task has changed. Refresh to see the latest status.");
        if (!detail.references?.some(ref => ref.port === "draft")) {
            update(context, {task: null, brief: "", status: "Open My Tasks to review " + detail.step + "."});
            return;
        }
        const brief = await readOutput(detail, "draft");
        if (current()) update(context, {task: detail, brief, status: "Your approval is needed before Coder can start."});
    }

    const assignments = (cursor = "") => runTool("list_assignments", {pageSize: 8, cursor});

    async function show(context, id) {
        const current = select(context, id);
        try {
            for (let i = 0; current() && i < 60; i++) {
                const run = await runTool("get_run", {id});
                if (!current()) return;
                if (run.status === "failed" || run.status === "cancelled") {
                    update(context, {status: "Run " + run.status + ". Check your model configuration or start a new brief."});
                    return;
                }
                if (run.status === "completed") {
                    const plan = run.references?.some(ref => ref.port === "plan") ? await readOutput(run, "plan") : "";
                    const status = plan ? "Coder finished the plan." : run.businessState === "rejected"
                        ? "Brief rejected." : run.businessState === "changes_requested"
                        ? "Edit the idea and draft a revised brief." : "Workflow complete.";
                    if (current()) update(context, {plan, status});
                    return;
                }
                if (run.businessState === "awaiting_review") {
                    let cursor = "";
                    do {
                        const page = await assignments(cursor);
                        if (!current()) return;
                        const task = page.tasks?.find(item => item.runId === id);
                        if (task) return await review(context, task, current);
                        cursor = page.nextCursor;
                    } while (cursor);
                }
                if (i === 0) update(context, {status: run.businessState === "planning"
                    ? "Coder is preparing the plan…" : run.businessState ? "Updating the workflow…" : "Chatter is drafting the brief…"});
                await new Promise(resolve => setTimeout(resolve, Math.min(1000 * (i + 1), 5000)));
            }
            if (current()) update(context, {status: "Still waiting. Refresh to check progress."});
        } catch (error) {
            if (current()) update(context, {status: error.message});
        }
    }

    async function latest({context}) {
        try {
            const page = await runTool("list_runs", {uri, pageSize: 1});
            const id = page.runs?.[0]?.id;
            if (id) return show(context, id);
            update(context, {status: "Start with an idea. You’ll review the brief before Coder runs."});
        } catch (error) {
            update(context, {status: error.message});
        }
    }

    async function pending({context}, initial = false) {
        try {
            if (initial) {
                select(context, "");
                update(context, {cursor: "", busy: false, startKey: "", sentIdea: "", idea: "", status: "Checking for approvals…"});
            }
            const cursor = initial ? "" : form(context).cursor || "";
            let page = await runTool("list_assignments", {pageSize: 1, cursor});
            if (!page.tasks?.length && cursor) page = await runTool("list_assignments", {pageSize: 1});
            const task = page.tasks?.[0];
            if (!task) {
                if (initial) return latest({context});
                update(context, {status: "No pending approvals.", task: null, brief: ""});
                return;
            }
            const current = select(context, task.runId);
            update(context, {cursor: page.nextCursor || ""});
            await review(context, task, current);
        } catch (error) {
            update(context, {status: error.message});
        }
    }

    function refresh({context}) {
        const id = form(context).runId;
        return id ? show(context, id) : pending({context}, true);
    }

    async function start({context}) {
        const current = form(context);
        if (current.busy) return;
        const idea = String(current.idea || "").trim();
        if (!idea) return update(context, {status: "Enter a feature idea first."});
        const key = current.sentIdea === idea && current.startKey ? current.startKey : crypto.randomUUID();
        update(context, {request: "", busy: true, startKey: key, sentIdea: idea, status: "Submitting idea…"});
        try {
            const run = await runTool("start", {uri, key, inputs: {idea}});
            update(context, {startKey: ""});
            return show(context, run.id);
        } catch (error) {
            update(context, {status: error.message});
        } finally {
            update(context, {busy: false});
        }
    }

    const decide = outcome => async ({context}) => {
        const {task, busy} = form(context);
        if (!task || busy) return;
        if (!task.outcomes.includes(outcome)) return update(context, {status: "This action is unavailable for this task."});
        update(context, {busy: true});
        try {
            await runTool("respond", {
                taskId: task.id, reviewHash: task.reviewHash, expectedStepVersion: task.stepVersion,
                key: task.id + "-" + outcome, outcome
            });
            return show(context, task.runId);
        } catch (error) {
            update(context, {status: "The decision could not be confirmed. Refresh before retrying."});
        } finally {
            update(context, {busy: false});
        }
    };
    return {init: args => pending(args, true), pending: args => pending(args), latest, refresh, start, approve: decide("approve"), revise: decide("request_changes"), reject: decide("reject")};
})()
