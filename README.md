# ctvodejs

A TypeScript port of [VTCode](https://github.com/vinhnx/VTCode), built as a sequence of reviewable vertical slices.

> [!IMPORTANT]
> This is an early port, not yet a feature-complete replacement. Follow the
> [migration roadmap](docs/migration-roadmap.md) for current scope and parity.

## Quick start

Prerequisites: Node.js 22+ and pnpm 9+.

```sh
pnpm install
pnpm check
pnpm --filter ctvodejs start -- event-demo
pnpm --filter ctvodejs start -- config-check ./vtcode.toml
pnpm --filter ctvodejs start -- llm-demo
pnpm --filter ctvodejs start -- mcp-demo
pnpm --filter ctvodejs start -- mcp-stdio-demo
pnpm --filter ctvodejs start -- mcp-http-demo
pnpm --filter ctvodejs start -- mcp-server-check <name> [vtcode.toml]
pnpm --filter ctvodejs start -- provider-check openai
pnpm --filter ctvodejs start -- provider-check anthropic
pnpm --filter ctvodejs start -- provider-check openrouter
pnpm --filter ctvodejs start -- skills-list
pnpm --filter ctvodejs start -- exec-policy git status
pnpm --filter ctvodejs start -- session-list
pnpm --filter ctvodejs start -- session-inspect <session-id>
pnpm --filter ctvodejs start -- agent-demo "hello"
pnpm --filter ctvodejs start -- agent-tools-demo README.md
pnpm --filter ctvodejs start -- agent-skill-demo
pnpm --filter ctvodejs start -- agent-mcp-demo
pnpm --filter ctvodejs start -- agent-mcp-config-demo
pnpm --filter ctvodejs start -- agent-command-demo deny custom-tool run
pnpm --filter ctvodejs start -- agent-command-demo allow custom-tool run
pnpm --filter ctvodejs start -- agent-write-demo create
pnpm --filter ctvodejs start -- agent-write-demo replace
pnpm --filter ctvodejs start -- agent-write-demo deny
pnpm --filter ctvodejs start -- agent-patch-demo
pnpm --filter ctvodejs start -- agent-search-demo needle
```

The demo command emits JSON lifecycle events using the same wire names as
VTCode's authoritative `ThreadEvent` contract.

## Repository guide

- `apps/cli` contains the end-user command-line application.
- `packages/exec-events` owns the shared runtime event contract.
- `packages/config` owns layered configuration loading and runtime validation.
- `packages/llm` owns provider-neutral requests, streams, responses, and errors.
- `packages/mcp` owns the MCP lifecycle, remote tool protocol, and policy-gated stdio and Streamable HTTP transports.
- `packages/skills` discovers, safely advertises, explicitly activates, and reads bounded resources from local Agent Skills.
- `packages/safety` owns policy decisions and canonical workspace containment.
- `packages/exec` owns cancellable, policy-gated process execution.
- `packages/session-store` owns append-only session events and rebuildable indexes.
- `packages/core` owns the event-driven agent runtime and in-memory conversation state.
- `packages/tools` owns typed registration, contained reads, approval-gated commands and MCP calls, previewed writes, and transactional patches.
- `docs/adr` records decisions that should survive individual pull requests.
- `docs/migration-roadmap.md` maps Rust crates to planned TypeScript packages.
- `CONTRIBUTING.md` explains the issue-to-PR workflow used by this project.

## Suggested reading order

Each doc below ends with exercises that have a concrete **Check**. Read the doc, then the named source
file, then its test.

1. [`docs/llm-streaming-contract.md`](docs/llm-streaming-contract.md) → `packages/llm/src/stream.ts`
2. [`docs/agent-runtime.md`](docs/agent-runtime.md) → `packages/core/src/agent-session.ts`, `lifecycle.ts`
3. [`docs/read-only-tools.md`](docs/read-only-tools.md) → `packages/tools/src/registry.ts`, `read-tools.ts`
4. [`docs/command-execution-security.md`](docs/command-execution-security.md) → `packages/safety/src/policy.ts`, `packages/exec/src/process-executor.ts`
5. [`docs/approval-gated-commands.md`](docs/approval-gated-commands.md) → `packages/tools/src/command-tool.ts`
6. [`docs/session-store.md`](docs/session-store.md) → `packages/session-store/src/session-store.ts`
7. [`docs/previewed-file-writes.md`](docs/previewed-file-writes.md) and [`docs/transactional-apply-patch.md`](docs/transactional-apply-patch.md)
8. [`docs/mcp.md`](docs/mcp.md), [`docs/skills.md`](docs/skills.md), and [`docs/config-quick-reference.md`](docs/config-quick-reference.md)

The test suite has 45 `*.test.ts` files containing 273 `it(...)` cases plus 15 parameterized
`it.each` tables (counted from source on 2026-10-06; Vitest reports more because `it.each` expands).

## Status

The port is developed in public-sized steps even while the repository is
private. Each feature starts with an issue, lands through a focused pull
request, and leaves an educational review trail for engineers learning GitHub.

## License and attribution

Licensed under Apache-2.0. This project is a derivative port of VTCode; see
[NOTICE](NOTICE) for attribution.
