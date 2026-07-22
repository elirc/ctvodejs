import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { McpClientConfig, McpStdioProviderConfig } from "@ctvodejs/config";
import { afterEach, describe, expect, it, vi } from "vitest";

import { McpConnectionManager } from "./connection-manager.js";
import { createStdioMcpTransport } from "./stdio-transport.js";

const fixture_path = fileURLToPath(new URL("../fixtures/stdio-server.mjs", import.meta.url));
const managers: McpConnectionManager[] = [];

async function workspace(): Promise<string> {
    return await mkdtemp(path.join(tmpdir(), "ctvodejs-mcp-manager-"));
}

function provider(name: string, mode = "normal"): McpStdioProviderConfig {
    return {
        name,
        command: process.execPath,
        args: [fixture_path, mode],
        env: {},
        inherit_env: [],
        enabled: true,
        max_concurrent_requests: 8,
    };
}

function config(
    providers: McpStdioProviderConfig[],
    overrides: Partial<McpClientConfig> = {},
): McpClientConfig {
    return {
        enabled: true,
        providers,
        requirements: { allowed_stdio_commands: [process.execPath] },
        max_concurrent_connections: 4,
        request_timeout_seconds: 2,
        ...overrides,
    };
}

async function manager(
    providers: McpStdioProviderConfig[],
    overrides: Partial<ConstructorParameters<typeof McpConnectionManager>[0]> = {},
): Promise<McpConnectionManager> {
    const created = new McpConnectionManager({
        config: config(providers),
        workspace_root: await workspace(),
        ...overrides,
    });
    managers.push(created);
    return created;
}

afterEach(async () => {
    await Promise.all(managers.splice(0).map(async (item) => await item.close()));
});

describe("McpConnectionManager", () => {
    it("connects one configured provider, publishes tools, and reports safe status", async () => {
        const item = await manager([provider("fixture")], {
            environment: { CTVODE_SECRET: "never-report-this" },
        });

        const connection = await item.connect("fixture");

        expect(connection.client.serverName()).toBe("fixture");
        expect(connection.tools.map((tool) => tool.name)).toEqual(["echo", "environment"]);
        expect(item.statuses()).toEqual([
            { enabled: true, name: "fixture", state: "connected", transport: "stdio" },
        ]);
        expect(JSON.stringify(item.statuses())).not.toContain("never-report-this");
    });

    it("coalesces concurrent connects for the same provider", async () => {
        const create_transport = vi.fn(createStdioMcpTransport);
        const item = await manager([provider("fixture", "fragmented")], { create_transport });

        const [first, second] = await Promise.all([
            item.connect("fixture"),
            item.connect("fixture"),
        ]);

        expect(create_transport).toHaveBeenCalledOnce();
        expect(first.client).toBe(second.client);
        expect(first.tools).not.toBe(second.tools);
    });

    it("enforces global connection capacity", async () => {
        const root = await workspace();
        const item = new McpConnectionManager({
            config: config([provider("first"), provider("second")], {
                max_concurrent_connections: 1,
            }),
            workspace_root: root,
        });
        managers.push(item);
        await item.connect("first");

        await expect(item.connect("second")).rejects.toMatchObject({ kind: "capacity" });
    });

    it("fails closed for disabled, unknown, and non-allowlisted providers", async () => {
        const disabled = { ...provider("disabled"), enabled: false };
        const item = await manager([disabled, provider("blocked")]);

        await expect(item.connect("missing")).rejects.toMatchObject({ kind: "not_found" });
        await expect(item.connect("disabled")).rejects.toMatchObject({ kind: "disabled" });

        const blocked = new McpConnectionManager({
            config: config([provider("blocked")], {
                requirements: { allowed_stdio_commands: [] },
            }),
            workspace_root: await workspace(),
        });
        managers.push(blocked);
        await expect(blocked.connect("blocked")).rejects.toMatchObject({ kind: "policy" });
        expect(blocked.statuses()[0]?.state).toBe("disconnected");
    });

    it("does not cache failed initialization and permits a retry", async () => {
        const create_transport = vi.fn(createStdioMcpTransport);
        const item = await manager([provider("broken", "malformed")], { create_transport });

        await expect(item.connect("broken")).rejects.toBeDefined();
        await expect(item.connect("broken")).rejects.toBeDefined();
        expect(create_transport).toHaveBeenCalledTimes(2);
        expect(item.statuses()[0]?.state).toBe("disconnected");
    });

    it("disconnects, reconnects, closes all providers, and rejects later work", async () => {
        const item = await manager([provider("fixture")]);
        const first = await item.connect("fixture");

        await expect(item.disconnect("fixture")).resolves.toBe(true);
        expect(item.statuses()[0]?.state).toBe("disconnected");
        const second = await item.connect("fixture");
        expect(second.client).not.toBe(first.client);

        await item.close();
        await expect(item.connect("fixture")).rejects.toMatchObject({ kind: "state" });
        await expect(item.disconnect("fixture")).rejects.toMatchObject({ kind: "state" });
    });
});
