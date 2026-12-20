// Following an approval request until it settles, then waking the call parked on it: one persisted job per request
// (keyed by the request), so a follow outlives a restart of the server (rerun: it holds the outcome again, and a
// settlement made while the server was down is read at once). The answer goes to the session's worker as the server
// (`Decisions`), which signals the parked call's task; that worker may be closed (the session idle), so a failure is
// retried with backoff while the session is live. A gate never depends on the signal alone: it asks `Approvals` on
// every wake, which answers a settled request's outcome.
import {
	type Ctx,
	contribute,
	type FacetHost,
	int,
	method,
	obj,
	type P4Principal,
	type RequestId,
	reportError,
	SessionId,
	sleep,
	str,
	until,
} from "@earendil-works/p4/v1";
import { RequestOutcomeOf, ServerRuntime, Things } from "@earendil-works/p4/v1/server";
import { answerOf } from "./answers.ts";
import { Decisions } from "./contract.ts";
import { approvalsPlugin } from "./plugin.ts";

/** What one follow takes: the request, and the session and task of the call parked on it. */
const FollowArgs = obj({ request: str(), session: SessionId, task: int({ min: 0 }) });

/** One follow per request; rerun after a restart. */
const FollowJob = approvalsPlugin.job("follow", {
	version: 1,
	args: FollowArgs,
	result: obj({}),
	persist: { resume: "rerun" },
});

/** The follows: `follow` starts one (a second start for the same request joins the first). */
export const Following = approvalsPlugin.local("following", {
	version: 1,
	params: {},
	members: {
		/** Follows `request` until it settles, then wakes task `task` in session `session` with the answer. */
		follow: method(FollowArgs),
	},
});

/** A failed hand-over is tried again after 1 s, doubling to a minute. */
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 60_000;

/** Serves `Following` on `host`, and holds it for the host's life, so its runs resume after a restart. */
export function serveFollowing(host: FacetHost<P4Principal>): void {
	host.serve(Following, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const things = self.get(Things, {});
		const job = self.job(FollowJob, {
			run: async ({ request, session, task }, ctx) => {
				const ref = await ctx.get(RequestOutcomeOf, { request: request as RequestId });
				const watching = await ref.outcome.watch(ctx);
				watching.start(async () => {});
				const outcome = (await until(ref.outcome, ({ kind }) => kind !== "open", ctx))!;
				await watching.stop();
				const allow = answerOf(outcome as Exclude<typeof outcome, { kind: "open" }>).kind === "allow";
				await handOver(session, task, allow, ctx);
				return {};
			},
		});
		/** Hands the answer to the session's worker, again while it fails and the session is live. */
		const handOver = async (session: SessionId, task: number, allow: boolean, ctx: Ctx<P4Principal>) => {
			for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LAST_RETRY_MS)) {
				try {
					await runtime.value.host.root(
						async (root) => (await root.get(Decisions, { session })).decide({ task, allow }, root),
						ctx,
					);
					return;
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					// A session archived or removed has no parked call to wake: a restore reopens it, and its gate asks again.
					const [line] = await things.archivedOf({ workspaces: [session] }, ctx);
					if (line === undefined || line.archived) return;
					reportError("approvals: handing an answer to the session failed", error, ctx);
					await sleep(wait, ctx);
				}
			}
		};
		return {
			follow: async (args, ctx) => {
				await job.start(args, ctx, { key: args.request });
				return null;
			},
		};
	});
	// Held for the host's life: its persisted runs resume when the server starts, not when someone next asks.
	contribute(host, approvalsPlugin.id("following-held"), (self) => {
		self.get(Following, {});
	});
}
