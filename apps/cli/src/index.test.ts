import { describe, expect, it, vi } from "vitest";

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
    it("emits a complete demo lifecycle", async () => {
        const capture = captureIo();

        expect(await runCli(["event-demo"], capture.io)).toBe(0);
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

    it("returns a usage error for unknown commands", async () => {
        const capture = captureIo();

        expect(await runCli(["not-a-command"], capture.io)).toBe(2);
        expect(capture.stderr).toEqual(["Unknown command: not-a-command"]);
    });

    it("validates configuration through an injected loader", async () => {
        const capture = captureIo();
        const loadConfig = vi
            .fn()
            .mockResolvedValue({ config: {}, layers: [{}, {}], origins: new Map() });

        expect(await runCli(["config-check", "custom.toml"], capture.io, { loadConfig })).toBe(0);
        expect(loadConfig).toHaveBeenCalledWith({ workspaceConfigPath: "custom.toml" });
        expect(capture.stdout).toEqual(["Configuration valid (2 active layers)."]);
    });

    it("runs the provider-neutral LLM demo offline", async () => {
        const capture = captureIo();

        expect(await runCli(["llm-demo"], capture.io)).toBe(0);
        expect(capture.stderr).toEqual([]);
        expect(capture.stdout).toEqual(["Provider-neutral streaming works."]);
    });

    it("checks provider configuration without printing the API key", async () => {
        const capture = captureIo();
        const apiKey = "secret-test-key";

        expect(
            await runCli(["provider-check", "openai"], capture.io, {
                loadConfig: vi.fn(),
                environment: { OPENAI_API_KEY: apiKey },
            }),
        ).toBe(0);
        expect(capture.stdout).toEqual(["openai provider configuration is valid."]);
        expect(JSON.stringify(capture)).not.toContain(apiKey);
    });

    it("inspects command policy without executing the command", async () => {
        const capture = captureIo();
        const evaluate = vi.fn().mockReturnValue({
            outcome: "needs_approval",
            reason: "review this command",
            risk: "unknown",
        });

        expect(
            await runCli(["exec-policy", "custom-tool", "run"], capture.io, {
                loadConfig: vi.fn(),
                commandPolicy: { evaluate },
            }),
        ).toBe(0);
        expect(evaluate).toHaveBeenCalledWith({
            program: "custom-tool",
            args: ["run"],
            cwd: process.cwd(),
        });
        expect(capture.stdout.map((line) => JSON.parse(line))).toEqual([
            { outcome: "needs_approval", reason: "review this command", risk: "unknown" },
        ]);
    });
});
