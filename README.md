# Bash approvals

A Pi Roam plugin that puts a person between the agent and its bash commands. You write rules; a command the rules
allow runs at once, one they deny is refused, and one they ask about waits until a person in the session says yes or
no, on the request's card under the call in the conversation or in their Inbox. The agent's call stays parked meanwhile, also across a restart of the server or the session.

It is an example of a pattern more than a product: a Durable `beforeTool` gate that parks a tool call, a request
raised from the call it parks, and Things waking the call when a person answers.

## Rules

Make a **Bash rules** thing in a place's Settings (Admins of the place may). It applies to every session at and below
that place. Its text, one rule per line:

```text
# The strictest rule that matches wins: deny, then ask, then allow.
allow ls *
allow git status *
allow git diff *
allow npm test *
ask git push *
deny rm -rf *
otherwise ask
```

- `allow`, `ask` or `deny`, then a pattern. `*` matches any text; a pattern ending in ` *` also matches the command
  without arguments (`git diff *` matches `git diff`).
- A pattern matches a whole simple command. A command line is split at `;`, `&`, `&&`, `|`, `||` and line breaks, and
  every part must pass: `ls && rm -rf x` is denied by `deny rm -rf *`.
- In one command, deny beats ask beats allow, whatever the order of the lines: `allow git *` with `ask git push *`
  asks for a push.
- `otherwise` says what an unmatched command gets (`ask` without the line).
- A command the split can't see into (`$(…)`, backticks, `<(…)`) is asked at least.
- Several rules things (one at Global, one in a project): each must allow a command; the strictest verdict wins.
- Only an Admin of a place edits, disables, moves or deletes its rules. A session's agents are Editors of their session,
  so they can't take away rules a person put there.
- From Pi Roam 1.13 on, a closed place (Inherit things off) gets no rules from above, and its agents run every command:
  make its own there, or show the ones from above there.

Rules are a convenience, not a sandbox: `allow find *` also allows `find . -exec rm {} +`, and `allow echo *` a
redirection into any file. Keep allow patterns narrow.

## How it works

```text
agent calls bash ──▶ worker: beforeTool gate (worker.ts)
                       │ rules say allow ─▶ runs
                       │ rules say deny  ─▶ blocked, with the rule
                       │ rules say ask:
                       │   answered already (RequestSettled in the call's task)? ─▶ run or block
                       │   else raise BashApproval from this call (raiseAsAgents + withRequestInvocation):
                       │     its card shows under the call, and in the Inbox
                       │   park the call on RequestSettled.key(request)
                       ▼
                 a person answers on the card or in the Inbox
                       │
                 Things (notice: false) wakes the task that raised it: RequestSettled { status, result }
                       ▼
                 the gate runs again: run or block
```

- **One request per call.** The gate keeps the request and the command in the call's task (a memo): every wake (the
  answer, an install, a reopened harness) reads the settlement or raises the same request again. An approval is for
  the command a person read: a changed command is refused, one too long to show whole is never asked about.
- **Nothing to keep on the server.** Things delivers the settlement to the parked call itself, once the session's
  worker is back after a restart; the plugin has no table, job or worker door of its own.
- **Rules changed while a call waits:** it's decided by the new rules, and its question is withdrawn if they no longer
  ask.
- **Rules gone while a call waits** (disabled, deleted, or its place closed): it waits on for the answer, and only a yes
  runs it. The gate is installed always, not with the rules: a hook that goes with the rules would let the call it parked
  run. A new command without rules runs. Turning the plugin itself off takes the gate with it: answer what waits before.
- **Who answers:** people at Participant or above in the session; the first answer settles it.

This is the same plugin as Pi Roam's recipe `docs/recipes/rc-approvals` ("I want a person to approve an agent's tool
call"); it needs a Pi Roam with `RequestSettled` (see "Develop").

## Files

| File | What |
| --- | --- |
| `rules.ts` | parsing a rules text and the verdict for a command line (pure) |
| `contract.ts` | the rules kind and the approval request (`notice: false`) |
| `worker.ts` | the gate, installed always, and the rules it decides by (a harness part of the rules kind) |
| `server.ts` | the rules' value and the request type |
| `rules-settings.tsx`, `web.tsx` | the rules' Settings part, the request's form on its card and in the Inbox |
| `test/rules.test.ts` | the rules |
| `test/e2e.test.ts` | the gate on a real server with real session workers and a scripted model |

## Develop

Pi Roam isn't on npm yet, so `package.json` points `@earendil-works/pi-roam` and its packages at a local release's
tarballs (`file:` paths on the machine this was written on). To build and test it elsewhere, make a local release
from a Pi Roam checkout that has `RequestSettled` (Pi Roam's `docs/writing-plugins.md` §10), point those paths at
its `tarballs/`, then:

```sh
npm install --ignore-scripts
npm run check
npm test        # the rules, and the gate end to end on a real server with a scripted model
```
