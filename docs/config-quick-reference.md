# Configuration quick reference

`@ctvodejs/config` reads TOML, merges layers, coerces documented environment
variables, and validates the effective configuration at runtime.

## Precedence

Later rows win when two layers define the same leaf key.

| Precedence | Layer | Typical source |
| ---: | --- | --- |
| 0 | Defaults | Built into `DEFAULT_CONFIG` |
| 20 | User | `~/.vtcode/vtcode.toml` |
| 30 | Workspace | `<workspace>/vtcode.toml` |
| 35 | Environment | Supported `VTCODE_*` variables |
| 40 | CLI | Explicit runtime overrides |

Objects merge recursively. Arrays and scalar values replace the lower layer.
When layers share a precedence, the later insertion wins.

## Ported ownership boundaries

| TOML table | Purpose |
| --- | --- |
| `[agent]` | Provider and default model |
| `[agent.harness]` | Turn budgets, retries, compaction, and event logging |
| `[automation.full_auto]` | Autonomous execution safeguards |
| `[context.dynamic]` | Dynamic context spooling and retention |

Unknown keys are preserved while the rest of the Rust configuration surface is
ported. Known keys are validated strictly enough to prevent unsafe coercion.

## Environment variables

| Variable | Target key | Type |
| --- | --- | --- |
| `VTCODE_AGENT_PROVIDER` | `agent.provider` | string |
| `VTCODE_AGENT_MODEL` | `agent.default_model` | string |
| `VTCODE_HARNESS_MAX_TOOL_CALLS_PER_TURN` | `agent.harness.max_tool_calls_per_turn` | integer |
| `VTCODE_FULL_AUTO_ENABLED` | `automation.full_auto.enabled` | boolean |
| `VTCODE_FULL_AUTO_MAX_TURNS` | `automation.full_auto.max_turns` | positive integer |
| `VTCODE_DYNAMIC_CONTEXT_ENABLED` | `context.dynamic.enabled` | boolean |
| `VTCODE_DYNAMIC_TOOL_OUTPUT_THRESHOLD` | `context.dynamic.tool_output_threshold` | integer ≥ 1024 |

Boolean values accept `1/0`, `true/false`, `yes/no`, and `on/off`, ignoring
case. Invalid environment values fail with the variable name.

## API

```ts
import { loadConfig } from "@ctvodejs/config";

const loaded = await loadConfig({
    cwd: process.cwd(),
    cliOverrides: { agent: { provider: "anthropic" } },
});

console.log(loaded.config.agent.provider);
console.log(loaded.origins.get("agent.provider")?.label);
```
