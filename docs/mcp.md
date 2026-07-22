# Model Context Protocol client

`@ctvodejs/mcp` owns the transport-neutral beginning of VTCode's MCP client.
It targets the stable MCP `2025-11-25` lifecycle and tool contracts while
keeping process and network authority outside this first slice.

The protocol references are the official
[lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle),
[tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools),
and [pagination](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination)
sections.

## State and authority boundaries

```text
new -- initialize response + version/capability validation --> initialized notification --> ready
 |                                                                                         |
 +------------------------ any initialization failure --> closed <-- close ----------------+
```

Only a ready client may list or call tools. Initialization failures close the
transport so callers cannot accidentally continue on a partially negotiated
session. Requests have caller cancellation, a timeout, monotonically increasing
IDs, and exact response-ID validation.

`McpTransport` is injectable and has no production implementation yet. The
included `TranscriptMcpTransport` verifies request order and returns complete
JSON-RPC response envelopes entirely in memory. It cannot spawn a process, read
credentials, or access the network.

## Tool behavior

- `tools/list` follows opaque `nextCursor` values and rejects repeated cursors
  or a configurable page bound.
- `mcpToolToDefinition` reuses `@ctvodejs/llm`'s `ToolDefinition`; it does not
  invent a parallel model contract.
- Canonical model-facing names contain readable, bounded server/tool segments
  plus a SHA-256-derived suffix. The executor keeps an immutable mapping back
  to the exact server and raw tool name and rejects catalog collisions.
- MCP descriptions and results remain untrusted server data.
- JSON-RPC errors throw structured `McpClientError` values because the protocol
  exchange failed.
- A successful `tools/call` response with `isError: true` remains a normal tool
  protocol result. The tool adapter preserves it as a structured error outcome;
  the current bounded agent loop then stops rather than treating it as success.

`createMcpToolRegistry` places one-shot consent above `callTool`. Every remote
invocation emits `permission.requested`, shows the approval resolver the exact
server, raw tool, untrusted description, and arguments, then persists
`permission.resolved`. Only `allow` reaches the MCP client. Deny, follow-up,
cancellation, invalid resolver output, resolver failure, missing event sinks,
and cancellation races all fail closed without dispatch.

Approval is not cached. Advertising a remote tool never implies authorization.

## Offline demo

```powershell
pnpm --filter ctvodejs start -- mcp-demo
pnpm --filter ctvodejs start -- agent-mcp-demo
```

The command verifies this transcript without external services:

1. `initialize`
2. `notifications/initialized`
3. `tools/list`
4. `tools/call`

It prints the server name, canonical model-facing tool name, and fixture result
as one JSON object. `agent-mcp-demo` extends that transcript through model tool
selection, explicit approval, linked tool output, and a second model request.

## Junior SWE review exercise

Start with `protocol.ts`, then follow request ID `1` through `client.ts` and the
transcript test. Ask these questions at each boundary:

- What state permits this operation?
- Is this value trusted, validated, or merely forwarded?
- Does failure mean the wire exchange failed, or the remote tool reported an
  execution error?
- What resource bound stops a server or transport from hanging the host?
- Can any decision other than `allow` reach `client.callTool`?
- Do permission events persist before remote authority is exercised?

Stdio/HTTP transports, command allowlisting, OAuth, resources, prompts, client
features, connection pooling, and cache invalidation remain later slices.
