// The bash approvals plugin's contract. Data only: every facet imports it.
//
// - `RulesKind` (`badlogic.approvals.rules`): a rules text (`rules.ts` says its form). A thing at a place applies to
//   every session below it; with several, each must allow a command (the strictest verdict wins). Admins of a place
//   make and edit one; people and agents read it (agents hold it, which installs the gate on their bash calls).
// - `BashApproval` (`badlogic.approvals.bash`): the request a person answers in the Inbox: run this command, yes or no.
// - `Approvals({ session })`: the server's door for one session's worker: the gate raises the request itself, as the
//   session's agents from the parked call (so its card shows under the call in the transcript), then asks this for its
//   verdict, which follows the request until it settles.
// - `Decisions({ session })`: the worker's door for the server: the answer for a parked call, which wakes it.

import {
	admin,
	bool,
	int,
	lit,
	method,
	obj,
	opt,
	participant,
	Server,
	Session,
	SessionId,
	str,
	union,
	viewer,
} from "@earendil-works/p4/v1";
import { messages } from "./messages.ts";
import { approvalsPlugin } from "./plugin.ts";

/** A rules text: at most 20,000 characters. */
export const RulesText = str({ max: 20_000 });

/** A command as the request shows it: at most 20,000 characters (a longer one is cut, and says so). */
export const CommandText = str({ max: 20_000 });

/** The bash rules: a text, read by people and agents, set by people with Edit (Admin). */
export const RulesKind = approvalsPlugin.thing("rules", {
	version: 1,
	make: { atLeast: admin },
	state: { rules: str() },
	methods: {
		/** Replaces the rules text. */
		setRules: method(obj({ rules: RulesText })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["rules"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "setRules"], atLeast: admin },
	},
	input: obj({ rules: opt(RulesText) }),
});

/** Run `command`? A person in the session (Participant or above) answers; the first answer settles it. */
export const BashApproval = approvalsPlugin.request("bash", {
	version: 1,
	input: obj({ command: CommandText, because: str({ max: 400 }) }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	// Raised by the session's worker for the parked call: its card in the conversation. No notice when it settles: the
	// parked call learns the answer itself, so a status entry would only start a needless turn.
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("requestTitle"),
	describe: ({ command }) => `Run: ${command}`,
	waiting: "Waiting for a person to approve the command",
});

/** A parked call's verdict as the server answers it: still open, or decided. */
export const Answer = union([
	obj({ kind: lit("open") }),
	obj({ kind: lit("allow") }),
	obj({ kind: lit("deny"), why: str() }),
]);

/** A Durable task id as it travels: a number. */
export const TaskNumber = int({ min: 0 });

/** The server's door for session `session`'s worker (only that worker is let in). */
export const Approvals = approvalsPlugin.remote("approvals", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/**
		 * The verdict for the call of task `task`, parked on approval request `request` (its session's own): its outcome
		 * once settled; while open, `open`, and the server follows it and wakes the call when it settles.
		 */
		follow: method(obj({ request: str(), task: TaskNumber }), Answer),
	},
});

/** Session `session`'s worker's door for the server (only the server is let in). */
export const Decisions = approvalsPlugin.remote("decisions", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Wakes the call of task `task`, parked on its approval, with the answer. */
		decide: method(obj({ task: TaskNumber, allow: bool() })),
	},
});
