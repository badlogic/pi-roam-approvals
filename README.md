# Bash approvals

A Pi Roam plugin that puts a person between the agent and its bash commands. You write rules; a command the rules
allow runs at once, one they deny is refused, and one they ask about waits until a person in the session says yes or
no, on the request's card under the call in the conversation or in their Inbox. The agent's call stays parked meanwhile, also across a restart of the server or the session.

It is an example of a pattern more than a product: a Durable `beforeTool` gate that parks a tool call, a request
raised by server code that people answer in the Inbox, and the answer handed back to the parked call.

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

Rules are a convenience, not a sandbox: `allow find *` also allows `find . -exec rm {} +`, and `allow echo *` a
redirection into any file. Keep allow patterns narrow.

## How it works

```text
agent calls bash ──▶ worker: beforeTool gate (worker.ts)
                       │ rules say allow ─▶ runs
                       │ rules say deny  ─▶ blocked, with the rule
                       │ rules say ask:
                       │   answer already signalled to this call? ─▶ run or block
                       │   else raise BashApproval as the session's agents, from this call
                       │     (SessionRequestWrites: its card shows under the call, and in the Inbox)
                       │   then Approvals.follow({ request, task }) ─────────────▶ server (server.ts)
                       │                                                             RequestOutcomeOf(request)
                       │   open ─▶ park the call on the signal                       open: start the follow job
                       ▼                                                                   │
                 a person answers on the card or in the Inbox ──────────────▶ follow job (follow.ts) sees it
                                                                                     │ Decisions.decide({ task, allow })
                 worker (Decisions) ◀────────────────────────────────────────────────┘
                   open.ready(), then durable.signal(task, decision) ─▶ the gate runs again: run or block
```

- **The key is the call.** A gate runs again on every wake (an answer, an install, a reopened harness), so everything
  it does is keyed by the parked call's Durable task: raising again from the same call (the same invocation) answers
  the same request, and the signal has one key per task.
- **Nothing is lost on a restart.** The follow is a persisted Chord job keyed by the request: after a server restart it
  holds `RequestOutcomeOf` again, which is a value, not an event, so a settlement made while the server was down is
  read at once. And the gate never depends on the signal alone: when its session's worker starts again, it asks the
  server, which answers a settled request's outcome.
- **Who answers:** people at Participant or above in the session; the first answer settles it.

`RequestOutcomeOf` (`@earendil-works/p4/v1/server`) is new in Pi Roam and not published yet (see "Develop").

## Files

| File | What |
| --- | --- |
| `rules.ts` | parsing a rules text and the verdict for a command line (pure) |
| `contract.ts` | the rules kind, the approval request, the server's and the worker's doors |
| `worker.ts` | the gate (a harness part of the rules kind) and the door the server wakes a call through |
| `server.ts` | the rules' value, the request type, `Approvals.follow` |
| `follow.ts` | the persisted job following a request to its settlement |
| `answers.ts` | a settled request as a run or a refusal |
| `rules-settings.tsx`, `web.tsx` | the rules' Settings part, the request's form in the Inbox |
| `test/rules.test.ts` | the rules |
| `test/e2e.test.ts` | the gate on a real server with real session workers and a scripted model |

## Develop

Pi Roam isn't on npm yet, so `package.json` points `@earendil-works/p4` and its packages at a local release's
tarballs (`file:` paths on the machine this was written on). To build and test it elsewhere, make a local release
from a Pi Roam checkout that has `RequestOutcomeOf` (Pi Roam's `docs/writing-plugins.md` §10), point those paths at
its `tarballs/`, then:

```sh
npm install --ignore-scripts
npm run check
npm test        # the rules, and the gate end to end on a real server with a scripted model
```
