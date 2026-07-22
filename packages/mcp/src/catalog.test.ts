import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { McpClientConfig, McpStdioProviderConfig } from "@ctvodejs/config";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMcpSessionCatalog, McpCatalogStartupError } from "./catalog.js";
import { McpConnectionManager } from "./connection-manager.js";
import { createStdioMcpTransport } from "./stdio-transport.js";

const fixture_path = fileURLToPath(new URL("../fixtures/stdio-server.mjs", import.meta.url));
const managers: McpConnectionManager[] = [];

function provider(name: string, mode = "normal"): McpStdioProviderConfig {
    return {
        name,
        transport: "stdio",
        command: process.execPath,
        args: [fixture_path, mode],
        env: {},
        inherit_env: [],
        enabled: true,
        max_concurrent_requests: 8,
    };
}

function config(providers: McpStdioProviderConfig[]): McpClientConfig {
    return {
        enabled: true,
        providers,
        requirements: { allowed_stdio_commands: [process.execPath] },
        max_concurrent_connections: 8,
        request_timeout_seconds: 2,
    };
}

async function createManager(
    providers: McpStdioProviderConfig[],
    create_transport: typeof createStdioMcpTransport = createStdioMcpTransport,
): Promise<McpConnectionManager> {
    const workspace_root = await mkdtemp(path.join(tmpdir(), "ctvodejs-mcp-catalog-"));
    const manager = new McpConnectionManager({
        config: config(providers),
        workspace_root,
        create_transport,
    });
    managers.push(manager);
    return manager;
}

afterEach(async () => {
    await Promise.all(managers.splice(0).map(async (manager) => await manager.close()));
});

describe("createMcpSessionCatalog", () => {
    it("connects an explicitly ordered multi-provider catalog", async () => {
        const manager = await createManager([provider("second"), provider("first")]);

        const catalog = await createMcpSessionCatalog(manager, ["first", "second"]);

        expect(catalog.map((entry) => entry.provider_name)).toEqual(["first", "second"]);
        expect(catalog.map((entry) => entry.client.serverName())).toEqual(["first", "second"]);
        expect(catalog.every((entry) => entry.tools.some((tool) => tool.name === "echo"))).toBe(
            true,
        );
    });

    it("bounds parallel startup workers", async () => {
        let active = 0;
        let maximum_active = 0;
        const create_transport: typeof createStdioMcpTransport = vi.fn(async (server, options) => {
            active += 1;
            maximum_active = Math.max(maximum_active, active);
            await new Promise((resolve) => setTimeout(resolve, 20));
            try {
                return await createStdioMcpTransport(server, options);
            } finally {
                active -= 1;
            }
        });
        const names = ["one", "two", "three", "four"];
        const manager = await createManager(
            names.map((name) => provider(name)),
            create_transport,
        );

        await createMcpSessionCatalog(manager, names, { max_parallel_connections: 2 });

        expect(maximum_active).toBe(2);
    });

    it("rolls back every selected provider after partial startup failure", async () => {
        const manager = await createManager([provider("good"), provider("broken", "malformed")]);

        const error = await createMcpSessionCatalog(manager, ["good", "broken"], {
            max_parallel_connections: 2,
        }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(McpCatalogStartupError);
        expect((error as McpCatalogStartupError).diagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ provider_name: "broken", kind: "startup_failed" }),
            ]),
        );
        expect(manager.statuses().every((status) => status.state === "disconnected")).toBe(true);
        expect(JSON.stringify(error)).not.toContain("cause");
    });

    it("applies one total deadline and cleans up timed-out startup", async () => {
        const manager = await createManager([provider("slow", "slow-initialize")]);

        await expect(
            createMcpSessionCatalog(manager, ["slow"], { timeout_ms: 25 }),
        ).rejects.toMatchObject({
            diagnostics: [{ provider_name: "slow", kind: "timeout" }],
        });
        expect(manager.statuses()[0]?.state).toBe("disconnected");
    });

    it("propagates caller cancellation as a safe diagnostic", async () => {
        const manager = await createManager([provider("slow", "slow-initialize")]);
        const controller = new AbortController();
        const startup = createMcpSessionCatalog(manager, ["slow"], {
            signal: controller.signal,
        });
        setTimeout(() => controller.abort(), 20);

        await expect(startup).rejects.toMatchObject({
            diagnostics: [{ provider_name: "slow", kind: "cancelled" }],
        });
        expect(manager.statuses()[0]?.state).toBe("disconnected");
    });

    it("rejects invalid selections before connecting", async () => {
        const create_transport = vi.fn(createStdioMcpTransport);
        const manager = await createManager([provider("one")], create_transport);

        await expect(createMcpSessionCatalog(manager, ["one", "one"])).rejects.toThrow(
            "duplicate MCP provider selection",
        );
        await expect(
            createMcpSessionCatalog(manager, ["one"], { max_parallel_connections: 0 }),
        ).rejects.toThrow("max_parallel_connections");
        expect(create_transport).not.toHaveBeenCalled();
    });
});
