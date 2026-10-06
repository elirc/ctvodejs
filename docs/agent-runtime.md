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

## Tool continuation and configured MCP ownership

Model-emitted tool calls are proposals, not side effects. `runTurn` emits their
lifecycle and blocks another model turn while proposals are unresolved.
`runWithTools` resolves them through a typed registry with a bounded round
count, appends linked tool-result messages, and only then permits another model
request.

`runConfiguredMcpAgentSession` owns the complete resource tree for one bounded
session:

```text
agent session -> connection manager -> MCP clients -> stdio child processes or HTTP sessions
```

It selects provider names explicitly, starts a catalog with bounded parallelism
and one total deadline, rejects partial catalogs, adds approval-gated tools, and
closes resources in reverse ownership order from a top-level `finally`. Success,
denial, cancellation, malformed results, startup failure, and model failure all
reach cleanup. It reuses `ThreadEvent` permission, tool-output, turn, and thread
events rather than defining MCP-specific runtime events.

The provider catalog can mix stdio and Streamable HTTP entries without changing
the agent/tool contract. HTTP credentials resolve only during manager startup;
session IDs remain inside the transport; and status/events project neither.

Configured sessions append `CONFIGURED_MCP_TOOL_GUIDANCE` to the system prompt:
descriptions and results are untrusted data, calls are proposals until approved,
and remote errors must not be presented as success.

Local skills use the same bounded continuation loop without granting ambient
filesystem access:

```text
metadata advertisement -> read_skill -> list_skill_resources -> read_skill_resource
```

The three tools share activation state. Resource listing and reading fail until
the exact advertised skill has loaded successfully, and filesystem containment
is revalidated at every boundary. Reading a script is not permission to execute
it.

The offline `agent-demo` uses a scripted provider. `agent-mcp-config-demo` adds a
real checked-in MCP subprocess while keeping the model itself scripted and
offline. `mcp-http-demo` proves the same manager boundary with validated HTTP
config and a loopback fixture.

## Where each invariant is enforced

All paths are under `packages/core/src/`.

| Invariant | Enforcing code |
| --- | --- |
| `thread.started` only for an empty journal | `agent-session.ts:154-160` (`create` checks `manifest().event_count === 0`) |
| No overlapping turns; no turn while proposals are pending | `agent-session.ts:288-296` (`#completed`, `#active`, `PendingToolCallsError`) |
| User message rolled back if `turn.started` cannot be persisted | `agent-session.ts:304-312` |
| Stream deltas become item events with stable IDs | `agent-session.ts:398-412` dispatches to `lifecycle.ts:46-81` |
| Successful turn: close items, record usage, append assistant message, one `turn.completed`, flush | `agent-session.ts:330-353` |
| Failed turn: close partial items, one `turn.failed`, flush, rethrow normalized error | `agent-session.ts:354-369` (`lifecycle.abort()` at `lifecycle.ts:112-122`) |
| Persist before observe; observer errors isolated | `agent-session.ts:420-430` |
| Tool outputs linked to their proposal item | `agent-session.ts:199-243` (`<proposal_item_id>:output`) |
| First tool error stops the batch | `agent-session.ts:245-247` (`break`) |
| Bounded continuation | `agent-session.ts:255-282` (`max_tool_rounds`, default 4) |

Two details are easy to miss when reading the lifecycle:

- Tool proposals never get a terminal "failed" event type. `lifecycle.ts:117-119` closes an open
  `tool_invocation` with `item.completed` plus `status: "failed"` and `outcome: "error"`. Event
  consumers must read `status`, not only the event `type`.
- Whitespace-only text never opens an item (`lifecycle.ts:129-135`), so a turn can complete with no
  `agent_message` item at all. The test "does not open an item for a whitespace-only stream" pins this.

## Exercises

Run these from the repository root after `pnpm install`. Each test command runs one file with
Vitest inside its package; add `-t "<test name>"` to run a single case.

```sh
pnpm --filter @ctvodejs/core exec vitest run src/agent-session.test.ts
```

**1. Map the happy path (easy).**
Goal: list, in order, every `ThreadEvent` type that a single text-only turn persists.
Hint: read the test "streams stable text and reasoning lifecycle events into persisted history" next
to `agent-session.ts:284-353`.
**Check:** your list starts `thread.started`, `turn.started`, and ends `turn.completed`, and every
`item.started` ID in it has a matching `item.completed` ID. Compare against the `toEqual` expectation
in that test.

**2. Prove one terminal event per turn (easy).**
Goal: explain why `turn.completed` and `turn.failed` cannot both be emitted for one turn.
Hint: `turn.completed` is emitted inside the `try` at line 347; what happens if `#journal.flush()` on
line 348 throws?
**Check:** you notice that a flush failure after `turn.completed` is caught by the same `catch` and
would append `turn.failed` too. Confirm by reading lines 321-369; the existing test
"closes partial items and emits one failed terminal event on protocol errors" only covers a
provider-side failure. (This is a real edge case, not a solved one — see the reviewer flags below.)

**3. Observer isolation (medium).**
Goal: modify nothing; predict what the test "persists before observation and isolates observer
failures" asserts about the `ordering` array, then run it.
**Check:** `pnpm --filter @ctvodejs/core exec vitest run src/agent-session.test.ts -t "persists before observation"`
passes, and you can point to `agent-session.ts:421` (append) running before line 426 (observer).

**4. Write the missing multi-call error test (hard).**
Goal: add a test where the model proposes two tool calls in one turn and the resolver fails the first.
Hint: copy the `ScriptedProvider` steps from "stops bounded continuation on tool errors or exhausted
rounds" (line 395) and add a second `tool_call.started`/`tool_call.delta` pair with `call_id: "call-2"`.
**Check:** the test passes when it asserts that the resolver ran once, `runWithTools` resolved to
`{ type: "tool_error" }`, and `session.messages()` contains an assistant message with **two**
`tool_calls` but only **one** `tool` message. That last assertion documents the gap described below.

## Reviewer flags (verified in code)

- **Unanswered tool calls after an error.** `resolvePendingToolCalls` breaks on the first error
  (`agent-session.ts:245-247`) and then clears all pending calls (lines 249-250). Later calls in the
  batch get no `tool` message. `runWithTools` stops there, but `continueAfterTools` only checks that the
  last message has role `tool` (line 182), so a host that calls it manually would send an assistant
  message whose `tool_calls` are not all answered. OpenAI-compatible APIs reject that shape. A fix would
  append a synthetic "skipped" tool result for each unexecuted call.
- **Flush failure after success.** As exercise 2 shows, an exception from `#journal.flush()` at line 348
  lands in the `catch` block after `turn.completed` was already appended. `lifecycle.abort()` then
  re-emits `item.completed` for any non-empty text item (`#finishText` checks the text, not whether the
  item was already closed), `#turn_count` is incremented twice, and `turn.failed` follows
  `turn.completed`. A filesystem journal can fail here (disk full), so the fix belongs in the turn
  state machine, not in the journal.
- **No schema enforcement at the registry.** Tool definitions advertise JSON Schema, but
  `packages/tools/src/registry.ts:102-125` only checks that arguments parse to a JSON object. Each
  handler must validate its own fields, as `packages/tools/src/command-tool.ts:79-97` does. Review new
  tools for that hand-written validation.

Async orchestration becomes reviewable when its states and terminal transitions are explicit.
