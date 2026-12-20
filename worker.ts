// The bash approvals plugin on a session's worker: the gate on the agent's bash calls, installed while the agents hold
// a rules thing (from the session or any place above it), and the door the server wakes a parked call through.
//
// The gate decides each call by the rules held (`rules.ts`): allow passes it, deny blocks it with the rule, ask parks
// it until a person answers. A parked call is asked again on every wake (an answer, an install, a reopened harness),
// so the gate first reads the answer its task was signalled, then raises the request (from the call: raised once per
// task, its card under the call) and asks the server for its verdict (`Approvals.follow`: a settled one answers at once),
// and sleeps on the signal only while it is open. A
// rules change gives the part again, so a call parked under the old rules is decided by the new ones on its next wake.
import {
	allow,
	bool,
	constant,
	contribute,
	defineFacet,
	deny,
	obj,
	type SessionId,
	SessionRequestWrites,
	until,
	withTicks,
} from "@earendil-works/p4/v1";
import { chord, defineSignal, hook, type TaskId, ToolTask, WorkerRuntime } from "@earendil-works/p4/v1/worker";
import { againAll, againWhen, SessionHarness, thingHarness } from "@earendil-works/p4/v1/worker/harness";
import { Approvals, BashApproval, Decisions, RulesKind } from "./contract.ts";
import { approvalsPlugin } from "./plugin.ts";
import { decide, parseRules, type Rules } from "./rules.ts";

/** A person's answer for a parked call, under one key in its task. */
export const Decision = defineSignal({
	name: approvalsPlugin.id("decision"),
	version: 1,
	schema: obj({ allow: bool() }),
});

/** The one key of `Decision` in a call's task: one call, one question. */
export const DECISION = "approval";

/** The tool the gate is on: Durable's bash, the same name in a script's nested calls. */
const BASH = "bash";

/** Why the request is raised, as its card and the Inbox show it. */
const WHY = "The agent wants to run a command the bash rules ask about.";

/** The longest command the request shows: a longer one is cut, and says so. */
const SHOWN_MAX = 19_000;

export default defineFacet((host) => {
	// The part reads `WorkerRuntime` (the session's id): a registry is read from an object's `self`.
	contribute(host, approvalsPlugin.id("gate"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		thingHarness(self, RulesKind, (things) => {
			const readable = things.flatMap((held) => {
				const read = withTicks(held.ref, "read");
				return read === undefined ? [] : [read];
			});
			if (readable.length === 0) return {};
			const rules = readable.map((read) => parseRules(read.rules.value));
			return {
				hooks: [gate(session, rules)],
				// Each text as it is: a change gives the part again with the new rules.
				again: againAll(...readable.map((read) => againWhen([read.rules], (text) => text))),
			};
		});
	});
	host.serve(
		Decisions,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				decide: async ({ task, allow }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					// A signal starts Durable's scheduling: a call woken before the parts are back (a worker just started
					// for this) would find no bash, or no gate. So only once what the agents hold is applied and ready.
					await open.ready(ctx);
					// A task ended or already answered takes nothing: the result says so, and nothing waits on it.
					await open.durable.signal(task as TaskId, Decision, DECISION, { allow }, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("approvals: only the server decides")),
		},
	);
});

/** The gate on bash calls under `rules` (one parsed text per rules thing held). */
export function gate(session: SessionId, rules: readonly Rules[]) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (call.name !== BASH) return undefined;
			const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
			const decision = decide(rules, command);
			if (decision.verdict === "allow") return undefined;
			if (decision.verdict === "deny") return { block: `The bash rules refuse this command (${decision.because}).` };
			const signalled = await api.readSignal(Decision, DECISION, context);
			if (signalled?.kind === "value")
				return signalled.value.allow ? undefined : { block: "A person declined to run this command." };
			// Raised from the parked call, as the session's agents: its card shows under the call in the conversation, and
			// a wake raising it again (the same task, the same call) answers the same request.
			const answer = await chord(async (ctx) => {
				const { request } = await (await ctx.get(SessionRequestWrites, { session })).raise(
					{
						type: BashApproval.name,
						input: { command: shown(command), because: decision.because },
						why: WHY,
						origin: { conversation: String(api.conversationId), toolCall: call.id },
						invocation: String(api.taskId),
					},
					ctx,
				);
				return (await ctx.get(Approvals, { session })).follow({ request, task: api.taskId }, ctx);
			}, context);
			if (answer.kind === "open") return { sleep: { signals: [Decision.key(DECISION)] } };
			return answer.kind === "allow" ? undefined : { block: answer.why };
		},
	});
}

/** The command as the request shows it. */
function shown(command: string): string {
	return command.length <= SHOWN_MAX
		? command
		: `${command.slice(0, SHOWN_MAX)}\n… (cut: ${command.length} characters)`;
}
