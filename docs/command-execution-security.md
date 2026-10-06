# Command execution security

The command runner is split into policy, containment, and execution layers. Keeping those
responsibilities separate makes each decision testable and prevents a CLI convenience from silently
becoming a security boundary.

## Guarantees in this slice

- Commands are structured as a program and argument array. `shell: false` is always used.
- Every command receives an `allow`, `needs_approval`, or `forbidden` policy decision with a reason.
- Unknown programs and shell interpreters require approval by default.
- A short list of recognizable destructive operations is forbidden even when the caller says they
  were approved (`packages/safety/src/policy.ts:58-95`): `rm` with both `-r` and `-f`,
  `Remove-Item -Recurse -Force`, `mkfs`/`diskpart`/`format`, `dd of=` a physical disk, `reg add|delete`
  on Run/RunOnce/Services/Drivers keys, and shutdown/reboot commands. PowerShell `-EncodedCommand` is
  also forbidden because it cannot be reviewed (lines 178-184). Anything else destructive, such as
  `cmd /c del /s /q` or `rmdir /s`, is **not** forbidden; it falls through to "shell interpreter
  commands require explicit approval".
- The executor re-evaluates policy before spawning (`packages/exec/src/process-executor.ts:105-124`),
  so a `forbidden` decision cannot be bypassed by passing `approved: true`.
- Working directories are resolved through the filesystem and must remain under the canonical
  workspace root. This catches `..` traversal and symlink or junction escapes.
- Timeout and cancellation terminate the process tree: process groups on Unix and `taskkill /t` on
  Windows.
- Stdout and stderr remain separate, total captured bytes are capped, and pipes continue to drain so
  a noisy child cannot deadlock on a full buffer.
- Runtime progress uses the authoritative `ThreadEvent` command-execution item contract.

## Non-guarantees

This is a policy gate, **not an operating-system sandbox**. An approved process still has the
permissions of the ctvodejs process and may access network, environment, or files outside the
workspace. Environment scrubbing, Linux namespaces/seccomp, macOS sandbox profiles, and Windows
restricted tokens/job objects have not been ported yet.

Policy matching is defense in depth, not a complete parser for every shell or executable. Callers
should pass structured commands, avoid interpreter `-c` forms, show approval reasons to the user, and
never convert a `forbidden` decision into an override.

## How a decision is made

`DefaultCommandPolicy.evaluate` (`policy.ts:166-222`) runs in a fixed order, and the order matters:

1. Empty program → `forbidden`.
2. Join `basename(program)` and the args into one string and test the forbidden patterns, then the
   approval patterns (`sudo`, `git reset --hard`, `git clean -f`, `git push --force|--delete`).
3. If the program is a shell (`bash`, `sh`, `zsh`, `cmd`, `powershell`, `pwsh`), extract the text
   after `-c`/`/c`/`-Command` and run the same pattern checks on it. A shell with no matching
   pattern still needs approval; it is never auto-allowed.
4. `git` is allowed only when its first non-dash argument is `diff`, `log`, `show`, or `status`.
5. Programs in `safe_programs` (`policy.ts:32-44`) are allowed; everything else needs approval.

Workspace containment is not part of the policy. It happens later in the executor through
`ensureWorkspaceContained` (`packages/safety/src/workspace.ts:53-62`), which calls `realpath` on both
the root and the candidate before comparing them.

## Reviewer flags (verified against the code as is)

These were confirmed by running the policy directly (see exercise 1 for the command):

| Invocation | Decision today | Why it matters |
| --- | --- | --- |
| `rg --pre ./script.sh pattern` | `allow` | ripgrep's `--pre` runs an arbitrary program on every searched file. |
| `git diff --output=README.md` | `allow` | `--output` writes the diff to a file, overwriting it. |
| `sort -o README.md other.txt` | `allow` | `-o` overwrites the named file. |
| `git -C .. status` | `needs_approval` | Safe, but the "first non-dash argument" rule reads `..` as the subcommand. Fails closed. |
| `cmd /c del /s /q x` | `needs_approval` | Destructive but not in the forbidden list. |

The first three show that an allowlist of *programs* is not an allowlist of *behaviours*: flags can
turn a read-only tool into a writer or an executor. A fix would allowlist safe flags per program, or
reject known dangerous ones (`--pre`, `--output`, `-o`).

One more flag sits in the executor. `record()` decodes each stdout/stderr chunk independently with
`accepted.toString("utf8")` (`process-executor.ts:168`). A multi-byte UTF-8 character split across two
OS chunks, or cut by the byte cap at line 159, decodes to `U+FFFD` replacement characters. Compare the
SSE parser, which uses a streaming `TextDecoder` (`packages/llm/src/openai-compat/sse.ts:67,81`).

## Exercises

**1. Probe the policy without installing anything (easy).**
Goal: see the real decision for any command. `policy.ts` imports only `node:path`, so Node 22 can run it
with type stripping. Save this as `probe.mts` anywhere outside the repo:

```ts
import { DefaultCommandPolicy } from "<absolute path to repo>/packages/safety/src/policy.ts";
const [program, ...args] = process.argv.slice(2);
console.log(new DefaultCommandPolicy().evaluate({ program, args, cwd: "." }));
```

On Windows, write the import as a `file:///C:/...` URL.
**Check:** `node --experimental-strip-types probe.mts git status` prints `outcome: 'allow'` with reason
`git status is read-only`, and `node --experimental-strip-types probe.mts rm -rf x` prints
`outcome: 'forbidden'`.

**2. Reproduce a reviewer flag (easy).**
Goal: use the probe to confirm one row of the table above.
**Check:** `probe.mts rg --pre ./script.sh pattern` prints `outcome: 'allow'`.

**3. Trace a forbidden nested command (medium).**
Goal: explain why `bash -c "rm -rf /"` is `forbidden`, not merely `needs_approval`.
Hint: the joined text `bash -c rm -rf /` does not start with `rm`; step 3 above re-checks the script.
**Check:** you can name `shellScript` (`policy.ts:147-163`) and the second `firstPatternDecision` call at
line 185 as the code that catches it, and `pnpm --filter @ctvodejs/safety exec vitest run src/policy.test.ts -t "nested shell"`
passes after `pnpm install`.

**4. Close the `--pre` hole (hard).**
Goal: in a branch, make `rg --pre <anything>` require approval, test first.
Hint: add a case to "requires approval for unknown, privileged, and history-changing commands" in
`policy.test.ts`, watch it fail, then add a pattern to `approval_patterns`.
**Check:** the new test fails before your change and passes after; the existing test
"allows reviewed read-only commands" still passes.

That review habit—following data across boundaries instead of reviewing files in isolation—is one of
the most useful skills a junior engineer can build.
