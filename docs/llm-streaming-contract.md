# Provider-neutral LLM streaming contract

`@ctvodejs/llm` is the boundary between the agent runtime and vendor APIs. A
provider exposes an async iterable of normalized events; consumers never need
to understand vendor-specific server-sent events or SDK objects.

## Event sequence

| Event | Meaning | Ordering rule |
| --- | --- | --- |
| `text.delta` | Assistant output fragment | Before `done` |
| `reasoning.delta` | Reasoning fragment | Before `done` |
| `tool_call.started` | Declares call ID and optional name | Once per call ID |
| `tool_call.delta` | Appends raw argument text | After matching start |
| `usage` | Latest provider usage snapshot | Before `done` |
| `done` | Carries the provider's final response | Exactly once and last |

Tool argument fragments are concatenated without parsing. A provider may split
JSON between any two characters, and incomplete JSON is expected until the
stream finishes. `StreamAssembler` (`packages/llm/src/stream.ts`) validates event
order, then exposes the complete argument string to the tool boundary:

| Rule | Where it is enforced |
| --- | --- |
| Nothing after `done` | `stream.ts:34-38` |
| One `tool_call.started` per call ID | `stream.ts:48-50` |
| `tool_call.delta` only after its start | `stream.ts:60-66` |
| Stream must end with `done` | `stream.ts:80-82` |
| Every assembled call has a name | `stream.ts:101-106` |

Two precedence rules in `finish()` (`stream.ts:79-97`) surprise first-time readers:

- If the `done` response carries `tool_calls`, those **replace** the calls assembled
  from deltas. Adapters use this when the start event omitted the name (see the
  test "uses final tool calls when a provider omits the name from the start event").
- `done.response.content`, `reasoning`, and `usage` likewise win over the
  accumulated deltas; the deltas are only a fallback.

The agent runtime streams deltas to the UI as they arrive, but builds conversation
history from `finish()`. A provider whose `done.content` disagrees with its deltas
therefore shows one text live and stores another; `lifecycle.ts:152-159` emits a
corrective `item.updated` in that case.

## Cancellation

Providers accept an `AbortSignal`. Cancellation is normalized to an `LLMError`
with kind `cancelled` and is not retryable. Vendor adapters must attach the
signal to their HTTP request and check it while decoding buffered events.

## Error taxonomy

| Kind | Retryable by default | Example |
| --- | --- | --- |
| `authentication` | No | Invalid API key |
| `rate_limit` | Adapter decides | HTTP 429 |
| `invalid_request` | No | Unsupported request field |
| `network` | Yes | Connection reset |
| `provider` | Adapter decides | HTTP 5xx or vendor error |
| `protocol` | No | Tool delta before start |
| `cancelled` | No | Aborted request |

`LLMError` defaults `retryable` to `false` (`packages/llm/src/errors.ts:36`). Errors that are not
already `LLMError` pass through `normalizeProviderError` (`errors.ts:48-69`):
`AbortError` becomes `cancelled`, **any** `TypeError` becomes a retryable
`network` error, and everything else becomes a non-retryable `provider` error.
Reviewer flag: `fetch` reports connection failures as `TypeError`, but so does a
programming bug such as reading a property of `undefined` inside an adapter. A
caller that retries on `retryable` would retry that bug. Keep adapter parsing
code from throwing raw `TypeError`s, or wrap it in a `protocol` `LLMError`.

## Adapter checklist

For each vendor adapter:

1. Convert neutral messages, tools, and generation settings to the vendor wire.
2. Convert vendor deltas into the six normalized events above.
3. Preserve call IDs and argument fragments exactly.
4. Map the vendor stop reason and usage into the neutral response.
5. Normalize errors with status, request ID, retry hints, and provider name.
6. Run the shared provider contract tests plus adapter-specific fixtures.

## Offline example

```ts
import { generate, ScriptedProvider, textMessage } from "@ctvodejs/llm";

const provider = new ScriptedProvider([
    { event: { type: "text.delta", delta: "hello" } },
    {
        event: {
            type: "done",
            response: { model: "demo", finish_reason: "stop", tool_references: [] },
        },
    },
]);

const response = await generate(provider, {
    model: "demo",
    messages: [textMessage("user", "Say hello")],
});
```

## Exercises

The contract tests live in `packages/llm/src/provider.test.ts`. Run them after
`pnpm install`:

```sh
pnpm --filter @ctvodejs/llm exec vitest run src/provider.test.ts
```

**1. Read the fallback rules (easy).**
Goal: predict `response.content` when a stream sends `text.delta "a"` and then
`done` with `content: "b"`.
**Check:** your answer is `"b"`, justified by `stream.ts:90`.

**2. Break the ordering contract (medium).**
Goal: in a scratch test, push `{ type: "text.delta", delta: "x" }` into a
`StreamAssembler` after a `done` event.
Hint: the existing test "rejects events after done" does exactly this.
**Check:** the push throws an `LLMError` whose `kind` is `"protocol"` and whose
message is `Received text.delta after done`.

**3. Find the untested path (hard).**
Goal: `stream.ts:48-50` rejects a duplicate `tool_call.started`. Search the
`describe("stream protocol validation")` block for a test that covers it.
**Check:** there is none (the block covers delta-before-start, missing `done`,
events after `done`, and unnamed calls). Write one modelled on "rejects a tool
delta before its start" and confirm it passes against the code as is.
