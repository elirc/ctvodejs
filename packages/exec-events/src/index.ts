import { z } from "zod";

const counterSchema = z.number().int().nonnegative().safe();

/** Token usage as represented on the VTCode event wire. */
export const usageSchema = z.object({
    input_tokens: counterSchema,
    cached_input_tokens: counterSchema,
    cache_creation_tokens: counterSchema,
    output_tokens: counterSchema,
});

export type Usage = z.infer<typeof usageSchema>;

export const tokenBreakdownSchema = z.object({
    system_prompt_tokens: counterSchema,
    tool_schema_tokens: counterSchema,
    instruction_file_tokens: counterSchema,
    message_history_tokens: counterSchema,
    cache_read_tokens: counterSchema,
    cache_write_tokens: counterSchema,
    cache_miss_tokens: counterSchema,
    subagent_bootstrap_tokens: counterSchema.optional(),
});

export type TokenBreakdown = z.infer<typeof tokenBreakdownSchema>;

const completionSubtypeSchema = z.enum([
    "success",
    "error_max_turns",
    "error_max_budget_usd",
    "error_during_execution",
    "cancelled",
    "unknown",
]);

const compactionTriggerSchema = z.enum(["manual", "auto", "recovery", "model_switch", "unknown"]);

const compactionModeSchema = z.enum(["provider", "local", "unknown"]);

/**
 * Lifecycle events ported from `vtcode-exec-events::ThreadEvent`.
 *
 * Item, permission, interjection, and plan events will be added in later
 * parity slices. Keeping this union explicit makes incomplete parity visible.
 */
export const knownThreadEventSchema = z.discriminatedUnion("type", [
    z.object({
        type: z.literal("thread.started"),
        thread_id: z.string().min(1),
    }),
    z.object({
        type: z.literal("thread.completed"),
        thread_id: z.string().min(1),
        session_id: z.string().min(1),
        subtype: completionSubtypeSchema,
        outcome_code: z.string().min(1),
        result: z.string().optional(),
        stop_reason: z.string().optional(),
        usage: usageSchema,
        total_cost_usd: z.number().finite().nonnegative().optional(),
        num_turns: counterSchema,
    }),
    z.object({
        type: z.literal("thread.compact_boundary"),
        thread_id: z.string().min(1),
        trigger: compactionTriggerSchema,
        mode: compactionModeSchema,
        original_message_count: counterSchema,
        compacted_message_count: counterSchema,
        history_artifact_path: z.string().optional(),
    }),
    z.object({
        type: z.literal("turn.started"),
        token_breakdown: tokenBreakdownSchema.optional(),
    }),
    z.object({
        type: z.literal("turn.completed"),
        usage: usageSchema,
    }),
    z.object({
        type: z.literal("turn.failed"),
        message: z.string().min(1),
        usage: usageSchema.optional(),
    }),
    z.object({
        type: z.literal("error"),
        message: z.string().min(1),
    }),
]);

export type KnownThreadEvent = z.infer<typeof knownThreadEventSchema>;

/** A forward-compatible event whose wire discriminator is not known yet. */
export interface UnknownThreadEvent {
    type: "unknown";
    original_type: string;
    payload: Record<string, unknown>;
}

export type ThreadEvent = KnownThreadEvent | UnknownThreadEvent;

const eventEnvelopeSchema = z.object({ type: z.string().min(1) }).loose();
const knownEventTypes: ReadonlySet<string> = new Set(
    knownThreadEventSchema.options.map((option) => option.shape.type.value),
);

/**
 * Parse untrusted JSON without allowing malformed known events to masquerade as
 * future events. Unknown discriminators retain their original payload.
 */
export function parseThreadEvent(input: unknown): ThreadEvent {
    const envelope = eventEnvelopeSchema.parse(input);

    if (knownEventTypes.has(envelope.type)) {
        return knownThreadEventSchema.parse(input);
    }

    const { type: originalType, ...payload } = envelope;
    return { type: "unknown", original_type: originalType, payload };
}

/** Convert an in-memory event back to its JSON wire representation. */
export function serializeThreadEvent(event: ThreadEvent): Record<string, unknown> {
    if (event.type !== "unknown") {
        return event;
    }

    return { ...event.payload, type: event.original_type };
}

/** Input tokens billed at the full input rate, using Rust-style saturation. */
export function uncachedInputTokens(usage: Usage): number {
    return Math.max(
        0,
        usage.input_tokens - usage.cached_input_tokens - usage.cache_creation_tokens,
    );
}

/** Cache hit rate from 0 to 1, or undefined when there was no input. */
export function cacheHitRate(usage: Usage): number | undefined {
    if (usage.input_tokens === 0) {
        return undefined;
    }

    return usage.cached_input_tokens / usage.input_tokens;
}

/** Return a new usage total without mutating either input sample. */
export function addUsage(left: Usage, right: Usage): Usage {
    return {
        input_tokens: left.input_tokens + right.input_tokens,
        cached_input_tokens: left.cached_input_tokens + right.cached_input_tokens,
        cache_creation_tokens: left.cache_creation_tokens + right.cache_creation_tokens,
        output_tokens: left.output_tokens + right.output_tokens,
    };
}
