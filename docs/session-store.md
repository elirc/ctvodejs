# Session store

Each session lives below `.ctvodejs/sessions/<session_id>/`:

```text
events.jsonl          canonical schema-versioned ThreadEvent envelopes
manifest.json         rebuildable status, timestamps, and counters
index/turns.json      rebuildable byte ranges for turn reconstruction
```

`events.jsonl` is the only source of truth. The manifest and turn index are written to temporary
files and renamed into place. If either derived file is missing, invalid, or inconsistent with the
event-log byte length, opening the store scans the log and replaces both derived files.
Both derived files also carry the same generation counter, which detects a crash between their two
atomic replacements even when the event-log length itself is current.

## Append and recovery model

One store instance serializes append calls through a promise queue, so concurrent callers cannot
interleave JSON bytes. Every line is a `VersionedThreadEvent`, ending with `\n`. Turn offsets count
encoded UTF-8 bytes—not JavaScript characters—so replay remains correct for emoji and non-Latin text.

A crash can leave the last write incomplete. On reopen, a non-newline-terminated tail is discarded
before another append. Invalid JSON in any complete line is corruption and stops recovery; silently
skipping an interior event would make the audit log lie.

An `append()` completion means bytes reached the operating system and derived files were replaced. It
does **not** mean the storage device durably committed them. Use `flush({ durable: true })` or
`close({ durable: true })` at an explicit durability boundary. Multi-process file locking and a
transactional database are not part of this slice.

## Hot-path rule

Persistence does not authorize loading an old transcript into the model context. The agent loop
(`packages/core/src/agent-session.ts`) keeps live messages in memory and only writes to the store
through the `EventJournal` interface (`append`, `flush`, `manifest`; `packages/core/src/journal.ts:3-7`).
It reads nothing back except `manifest()` counts at construction (`agent-session.ts:151,156`). Prior
messages enter a session only if a caller passes `initial_messages`, and no CLI command does today.
Replay is for resume, compaction, debugging, and analytics.

## Review exercise

Trace the Unicode replay test from JSON serialization to `Buffer.byteLength`-derived offsets and the
bounded read used by `reconstructTurn`. Then explain in a PR comment:

1. Which files can be deleted and rebuilt without losing history?
2. Which crash states are detected by comparing `manifest.log_size_bytes` with `events.jsonl`?
3. Why is ignoring a partial final line acceptable while ignoring a malformed middle line is not?

**Check:** for 1, both `manifest.json` and `index/turns.json` (the generation counter is bumped in
`packages/session-store/src/session-store.ts:225-226` and compared at line 269). For 2, a truncated
tail and appends that never reached the derived files. For 3, point to the truncation at
`session-store.ts:327-328` and the test "rejects corruption in a complete interior line". Confirm with
`pnpm --filter @ctvodejs/session-store exec vitest run src/session-store.test.ts` after `pnpm install`.

This is the source-of-truth test: when two files disagree, the design must say which one wins.
