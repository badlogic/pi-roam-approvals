// A settled approval request's answer for the call parked on it: run it, or refuse it and say why. Server code.
import type { RequestOutcome } from "@earendil-works/p4/v1";

/** A settled request's answer for its parked call; a request gone (purged long after) is refused. */
export function answerOf(outcome: RequestOutcome | { readonly kind: "gone" }): {
	readonly kind: "allow" | "deny";
	readonly why: string;
} {
	switch (outcome.kind) {
		case "resolved":
			return isAllow(outcome.result)
				? { kind: "allow", why: "" }
				: { kind: "deny", why: "A person declined to run this command." };
		case "declined":
			return { kind: "deny", why: `${outcome.name ?? "A person"} declined to run this command.` };
		case "expired":
			return { kind: "deny", why: "Nobody approved this command in time." };
		case "closed":
			return { kind: "deny", why: "The approval request was closed." };
		case "gone":
			return { kind: "deny", why: "The approval request is gone." };
	}
}

/** Whether a resolved request's result is a yes (`{ allow: true }`, the first answer's). */
function isAllow(result: unknown): boolean {
	return typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}
