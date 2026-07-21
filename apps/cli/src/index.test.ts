import { describe, expect, it } from "vitest";

import { runCli } from "./index.js";

function captureIo() {
    const stdout: string[] = [];
    const stderr: string[] = [];

    return {
        io: {
            stdout: (line: string) => stdout.push(line),
            stderr: (line: string) => stderr.push(line),
        },
        stderr,
        stdout,
    };
}

describe("runCli", () => {
    it("emits a complete demo lifecycle", () => {
        const capture = captureIo();

        expect(runCli(["event-demo"], capture.io)).toBe(0);
        expect(capture.stderr).toEqual([]);
        expect(capture.stdout.map((line) => JSON.parse(line))).toEqual([
            { type: "thread.started", thread_id: "demo-thread" },
            {
                type: "item.started",
                item: {
                    id: "message-1",
                    type: "agent_message",
                    text: "Starting the demo.",
                },
            },
            {
                type: "item.completed",
                item: { id: "message-1", type: "agent_message", text: "Demo complete." },
            },
            expect.objectContaining({
                type: "thread.completed",
                thread_id: "demo-thread",
                subtype: "success",
            }),
        ]);
    });

    it("returns a usage error for unknown commands", () => {
        const capture = captureIo();

        expect(runCli(["not-a-command"], capture.io)).toBe(2);
        expect(capture.stderr).toEqual(["Unknown command: not-a-command"]);
    });
});
