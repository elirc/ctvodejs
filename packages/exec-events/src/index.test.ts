import { describe, expect, it } from "vitest";

import {
    addUsage,
    cacheHitRate,
    parseThreadEvent,
    serializeThreadEvent,
    uncachedInputTokens,
    type Usage,
} from "./index.js";

const usage: Usage = {
    input_tokens: 100,
    cached_input_tokens: 40,
    cache_creation_tokens: 10,
    output_tokens: 20,
};

describe("parseThreadEvent", () => {
    it("parses a known lifecycle event", () => {
        expect(parseThreadEvent({ type: "thread.started", thread_id: "thread-1" })).toEqual({
            type: "thread.started",
            thread_id: "thread-1",
        });
    });

    it("rejects malformed known events", () => {
        expect(() => parseThreadEvent({ type: "thread.started", thread_id: "" })).toThrow();
    });

    it("round-trips an unknown event for forward compatibility", () => {
        const wireEvent = { type: "thread.paused", reason: "operator" };
        const event = parseThreadEvent(wireEvent);

        expect(event).toEqual({
            type: "unknown",
            original_type: "thread.paused",
            payload: { reason: "operator" },
        });
        expect(serializeThreadEvent(event)).toEqual(wireEvent);
    });

    it("rejects counters that JavaScript cannot represent exactly", () => {
        expect(() =>
            parseThreadEvent({
                type: "turn.completed",
                usage: { ...usage, input_tokens: Number.MAX_SAFE_INTEGER + 1 },
            }),
        ).toThrow();
    });
});

describe("usage helpers", () => {
    it("matches the Rust cache calculations", () => {
        expect(uncachedInputTokens(usage)).toBe(50);
        expect(cacheHitRate(usage)).toBe(0.4);
        expect(cacheHitRate({ ...usage, input_tokens: 0 })).toBeUndefined();
    });

    it("saturates uncached tokens at zero", () => {
        expect(uncachedInputTokens({ ...usage, input_tokens: 10 })).toBe(0);
    });

    it("adds usage samples without mutation", () => {
        expect(addUsage(usage, usage)).toEqual({
            input_tokens: 200,
            cached_input_tokens: 80,
            cache_creation_tokens: 20,
            output_tokens: 40,
        });
        expect(usage.input_tokens).toBe(100);
    });
});
