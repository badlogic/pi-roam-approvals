# Changelog

## [Unreleased]

- A command that waits for an answer no longer runs when its rules go meanwhile (disabled, deleted, or not inherited any
  more): it waits on, and only a yes runs it.
- An agent can no longer delete, move or disable the bash rules of its own session: that needs Admin, as editing them does.

## [0.1.0]

- Bash rules (allow, ask, deny patterns) per place, a gate on the agent's bash calls, and approvals in the Inbox.
