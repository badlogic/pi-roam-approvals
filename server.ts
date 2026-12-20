// The bash approvals plugin on the server: the rules (a value per rules thing), the approval request type, the door a
// session's worker asks for a parked call's verdict (`Approvals`), and the job that follows each open request until it
// settles and hands the answer to the parked call (`follow.ts`). The request is the worker's to raise, as the session's
// agents from the parked call: the server only follows it.
import {
	allow,
	constant,
	defineFacet,
	deny,
	type P4Principal,
	type RequestId,
	type SessionId,
	str,
} from "@earendil-works/p4/v1";
import { RequestOutcomeOf, serveRequestTypes, thingServer } from "@earendil-works/p4/v1/server";
import { answerOf } from "./answers.ts";
import { Approvals, BashApproval, RulesKind } from "./contract.ts";
import { Following, serveFollowing } from "./follow.ts";
import { approvalsPlugin } from "./plugin.ts";
import { DEFAULT_RULES } from "./rules.ts";

/** A rules thing's text. */
const Rules = approvalsPlugin.thingValue(RulesKind, "text", { version: 1, schema: str(), empty: DEFAULT_RULES });

export default defineFacet((host, self) => {
	serveRequestTypes(self, [BashApproval]);
	serveFollowing(host);
	thingServer(host, RulesKind, {
		values: [Rules],
		implement: ({ thing, self }) => {
			const rules = Rules.at(self, thing);
			return {
				rules: () => rules.value,
				setRules: ({ rules: text }, ctx) => rules.update(() => text, ctx),
			};
		},
		/** A rules thing made with a text starts with it; without one, with `DEFAULT_RULES`. */
		making: async ({ thing, input }, ctx) => {
			if (input.rules !== undefined) await Rules.start(thing, input.rules, ctx);
		},
	});
	host.serve(
		Approvals,
		({ session }, _principal, _admitted, self) => {
			const following = self.get(Following, {});
			return {
				follow: async ({ request, task }, ctx) => {
					const outcome = (await ctx.get(RequestOutcomeOf, { request: request as RequestId })).outcome.value;
					if (outcome.kind !== "open") return answerOf(outcome);
					await following.follow({ request, session, task }, ctx);
					return { kind: "open" };
				},
			};
		},
		{ admit: ({ session }, principal) => constant(ownWorker(session, principal)) },
	);
});

/** Only the worker of session `session` asks for its calls. */
function ownWorker(session: SessionId, principal: P4Principal) {
	return principal.kind === "worker" && principal.session === session
		? allow({})
		: deny("approvals: only the session's own worker asks");
}
