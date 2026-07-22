# Agent runtime

`@ctvodejs/core` now owns the first executable agent state machine: one provider-neutral streamed
model turn. It composes contracts from lower layers instead of redefining them.

```text
user input -> in-memory messages -> LLMProvider stream -> lifecycle reducer
                                                       -> EventJournal -> observer
```

## Turn states and invariants

1. `AgentSession.create` persists `thread.started` once for an empty journal.
2. `runTurn` appends the user message in memory and persists `turn.started`.
3. Text, reasoning, and tool-call deltas receive stable item IDs. Every started item reaches a
   completed or failed terminal item before the turn terminates.
4. A successful provider `done` event produces one `turn.completed`, updates in-memory assistant
   history, and flushes the journal.
5. Cancellation, provider failure, or stream-protocol failure closes partial items, produces one
   `turn.failed`, flushes, and rethrows the typed provider error.
6. Every event is appended to the journal before an optional observer sees it. Observer failures are
   reported separately and do not erase or fail persisted work.

Provider usage is mapped to the authoritative runtime `Usage` shape and accumulated for
`thread.completed`. Live messages remain in memory; the session store is not read back into model
context during a turn.

## Deliberate tool boundary

Model-emitted tool calls are proposals, not side effects. This slice emits their lifecycle and returns
them from `runTurn`, then blocks another model turn while proposals are unresolved. It does not call
the command runner, ask for approval, or manufacture tool results. A later issue will connect policy,
approval, execution, tool-result messages, and bounded recursion.

The offline `agent-demo` command uses a scripted provider and persists its lifecycle under
`.ctvodejs/sessions/`. It makes no network request.

## Review exercise

Draw the happy path and failure path from the tests, then check these invariants in a PR review:

- Can any `item.started` be left open?
- Can an observer see an event that the journal has not accepted?
- Can a tool proposal execute merely because its JSON finished streaming?
- Can one turn emit both `turn.completed` and `turn.failed`?

Async orchestration becomes reviewable when its states and terminal transitions are explicit.
