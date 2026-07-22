# Read-only tools and bounded continuation

The first tool slice crosses the model-to-host boundary without granting write or command
capabilities. `@ctvodejs/tools` registers two built-ins:

- `read_file` reads bounded UTF-8 text.
- `list_directory` returns a sorted, bounded entry list.

Both canonicalize the workspace root and target before access, rejecting lexical traversal and
symlink or junction escapes. Output and entry limits are enforced by the host even if model-provided
arguments request more. Binary files are rejected rather than silently corrupting their content.

## Boundary sequence

```text
advertised definition
  -> complete JSON object parsing
  -> registered-name lookup
  -> canonical workspace containment
  -> bounded handler execution
  -> structured result
  -> persisted tool_output lifecycle
  -> tool-role conversation message
  -> next model turn
```

Unknown tools, malformed arguments, containment failures, handler errors, and cancellation are
results—not uncaught exceptions. The bounded loop stops on the first error and never executes later
calls in that batch. Successful calls execute sequentially so tool messages and lifecycle events have
deterministic ordering.

The loop also has a host-controlled maximum tool-round count. Reaching it returns an explicit
`max_tool_rounds` outcome with the unexecuted proposals. The model cannot increase that limit.

## Security scope

“Read-only” does not mean harmless: reads can disclose credentials or enormous files. Workspace
containment limits location, output caps limit volume, and explicit registration limits capability.
This is still not an OS sandbox, and filesystem permissions remain those of the Node process.

No write, patch, shell, approval, MCP, parallel-execution, or retry path is included here.

## Review exercise

Trace one successful `read_file` call and one `../` escape through every boundary above. In a review
comment, identify:

1. Where untrusted text becomes a JSON object.
2. Where an advertised name becomes executable capability.
3. Why checking a path string prefix would miss a symlink escape.
4. Why a tool error stops the loop instead of being treated as successful model context.

The key lesson is that schema advertisement is documentation; host-side enforcement is authority.
