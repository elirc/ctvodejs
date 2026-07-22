import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ensureWorkspaceContained, WorkspaceEscapeError } from "./workspace.js";

const cleanup_paths: string[] = [];

afterEach(async () => {
    await Promise.all(
        cleanup_paths.splice(0).map((entry) => rm(entry, { force: true, recursive: true })),
    );
});

async function fixture(): Promise<{ outside: string; workspace: string }> {
    const root = await mkdtemp(path.join(tmpdir(), "ctvodejs-safety-"));
    cleanup_paths.push(root);
    const workspace = path.join(root, "workspace");
    const outside = path.join(root, "outside");
    await Promise.all([mkdir(path.join(workspace, "src"), { recursive: true }), mkdir(outside)]);
    return { outside, workspace };
}

describe("ensureWorkspaceContained", () => {
    it("accepts a canonical directory inside the workspace", async () => {
        const { workspace } = await fixture();
        await expect(ensureWorkspaceContained(workspace, "src/../src")).resolves.toBe(
            path.join(workspace, "src"),
        );
    });

    it("rejects lexical traversal outside the workspace", async () => {
        const { workspace } = await fixture();
        await expect(ensureWorkspaceContained(workspace, "..")).rejects.toBeInstanceOf(
            WorkspaceEscapeError,
        );
    });

    it("rejects a symlink or junction resolving outside the workspace", async () => {
        const { outside, workspace } = await fixture();
        const link = path.join(workspace, "outside-link");
        await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");

        await expect(ensureWorkspaceContained(workspace, link)).rejects.toBeInstanceOf(
            WorkspaceEscapeError,
        );
    });
});
