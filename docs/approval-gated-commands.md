# Approval-gated command execution

The `execute_command` tool is the first intentionally mutating host capability. It composes three
separate boundaries:

1. The command policy classifies an invocation as `allow`, `needs_approval`, or `forbidden`.
2. The approval resolver records a host decision: `allow`, `deny`, `cancelled`, or `followup`.
3. The command executor runs only when the first two boundaries permit it.

Keeping these boundaries separate matters. Policy is deterministic classification, approval is an
external decision, and execution is the side effect. A failure in either earlier stage fails closed.

## Execution sequence

```text
model tool call
  -> parse a complete JSON object
  -> validate program + argv + limits
  -> evaluate command policy
       forbidden -------> structured error; stop
       allow -----------> execute once
       needs_approval --> permission.requested
                           -> await host decision
                           -> permission.resolved
                                allow -----> execute once
                                otherwise -> structured outcome; stop
  -> persist command lifecycle
  -> persist linked tool output
```

Commands use a program plus an argument array and reach Node's process API with `shell: false`.
There is no model-provided shell string in this slice. Shell interpreters can still be requested as
programs, but the policy requires approval and continues to reject known forbidden patterns.

The host caps time at 10 minutes and captured output at 1 MiB. Working directories must resolve
inside the workspace. The existing executor also supports cancellation and terminates the spawned
process tree. This is policy enforcement, not an OS sandbox; the child retains the Node process's OS
permissions.

## Offline demonstration

The CLI uses `DryRunCommandExecutor`, so these commands exercise approval lifecycle without spawning
the requested program or mutating the workspace:

```sh
pnpm --filter ctvodejs start -- agent-command-demo deny custom-tool run
pnpm --filter ctvodejs start -- agent-command-demo allow custom-tool run
```

`custom-tool` is intentionally outside the allowlist, which guarantees the demo reaches the approval
resolver. An allowlisted read-only command skips the prompt by design.

## Where the boundaries live

All paths are under `packages/tools/src/command-tool.ts` unless noted.

| Step | Code |
| --- | --- |
| Reject unknown argument names, validate types and limits | `invocationFromArguments`, lines 79-97 |
| Require a persisted event sink before anything else | lines 245-247 |
| Policy evaluation | line 249 (`dependencies.policy.evaluate`) |
| `forbidden` returns an error result without asking anyone | lines 133-140 |
| `permission.requested` persisted before the resolver runs | line 142 |
| Already-aborted signal, resolver throw, or an invalid decision string all become `cancelled` | lines 147-168 |
| `permission.resolved` persisted with `wait_ms` | lines 171-176 |
| Non-`allow` decisions map to `permission_rejected` / `followup` / `permission_cancelled` | `permissionOutcome`, lines 106-122 |
| Executor called once, with `approved` only for `needs_approval` | lines 257-272 |
| Executor lifecycle events are written in order through a promise chain; the first write error is rethrown | lines 255-276 |

The `ToolRegistry` catches that rethrown error and turns it into an `error` result
(`packages/tools/src/registry.ts:114-124`), so the agent loop never sees an uncaught exception.

Note the defaults: `timeout_ms` defaults to 30 seconds and is capped at 10 minutes; output defaults to
and is capped at 1 MiB (lines 8-11). The executor applies its own policy check again before spawning
(`packages/exec/src/process-executor.ts:105-124`).

## Exercises

Run the tool tests after `pnpm install`:

```sh
pnpm --filter @ctvodejs/tools exec vitest run src/command-tool.test.ts
```

**1. Denial path (easy).**
Goal: prove the executor is never called when approval is denied.
Hint: `start` runs `node dist/index.js`, so run `pnpm build` once first. The demo persists its events
with `SessionEventStore` under the directory the script runs in; `pnpm --filter` runs scripts inside
`apps/cli`.
**Check:** `pnpm --filter ctvodejs start -- agent-command-demo deny custom-tool run` prints
`Command execution deny.` followed by `Session: command-demo-<uuid>`. In
`apps/cli/.ctvodejs/sessions/<that id>/events.jsonl`, `permission.requested` and `permission.resolved`
(with `"decision":"deny"`) appear, and no `command_execution` item does. Repeat with `allow`: a
`command_execution` item now appears **after** `permission.resolved`.

**2. Approval ordering (medium).**
Goal: in the test "persists approval before executing an approved command exactly once", find the
assertion that proves execution happens after `permission.resolved`.
**Check:** you can quote the assertion and explain which line in `command-tool.ts` would have to move
for it to fail.

**3. Hostile resolver (medium).**
Goal: predict the result when the approval resolver returns the string `"yes"`.
**Check:** your answer is `outcome: "permission_cancelled"` with content starting
`Approval resolution failed safely: approval resolver returned an invalid decision`, from lines
160-163 and 180-185.

When leaving a GitHub review comment, state the invariant, point to the enforcing code, and name the
test that would fail if the invariant regressed. That structure makes feedback actionable.

Interactive terminal prompts, approval caching, permanent policy changes, OS sandboxing, retries, and
parallel execution remain future slices.
