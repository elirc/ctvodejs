import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { discoverSkills } from "@ctvodejs/skills";

import { ToolRegistry } from "./registry.js";
import { createSkillToolSet } from "./skill-resource-tools.js";

const cleanupPaths: string[] = [];

afterEach(async () => {
    await Promise.all(
        cleanupPaths.splice(0).map((entry) => rm(entry, { recursive: true, force: true })),
    );
});

async function catalog() {
    const root = await mkdtemp(path.join(tmpdir(), "ctvodejs-skill-tools-"));
    cleanupPaths.push(root);
    const skillPath = path.join(root, "review-code");
    await mkdir(path.join(skillPath, "references"), { recursive: true });
    await writeFile(
        path.join(skillPath, "SKILL.md"),
        "---\nname: review-code\ndescription: Review code\n---\nRead references/checklist.md",
    );
    await writeFile(path.join(skillPath, "references", "checklist.md"), "Check correctness.");
    return await discoverSkills([{ path: root, scope: "repo" as const, precedence: 30 }]);
}

function call(toolName: string, args: Record<string, string>) {
    return {
        id: `call-${toolName}`,
        type: "function",
        function: { name: toolName, arguments: JSON.stringify(args) },
    };
}

function registryFor(tools: ReturnType<typeof createSkillToolSet>): ToolRegistry {
    const registry = new ToolRegistry();
    for (const tool of tools) registry.register(tool);
    return registry;
}

describe("activated skill resource tools", () => {
    it("requires activation before listing or reading resources", async () => {
        const { skills } = await catalog();
        const registry = registryFor(createSkillToolSet(skills));

        await expect(
            registry.execute(call("list_skill_resources", { name: "review-code" }), {
                workspace_root: ".",
            }),
        ).resolves.toMatchObject({
            outcome: "invalid_tool",
            content: expect.stringContaining("read_skill"),
        });
        await expect(
            registry.execute(
                call("read_skill_resource", {
                    name: "review-code",
                    resource_path: "references/checklist.md",
                }),
                { workspace_root: "." },
            ),
        ).resolves.toMatchObject({ outcome: "invalid_tool" });
    });

    it("activates, inventories, and reads through one shared tool set", async () => {
        const { skills } = await catalog();
        const registry = registryFor(createSkillToolSet(skills));

        await expect(
            registry.execute(call("read_skill", { name: "review-code" }), {
                workspace_root: ".",
            }),
        ).resolves.toMatchObject({ outcome: "success" });
        await expect(
            registry.execute(call("list_skill_resources", { name: "review-code" }), {
                workspace_root: ".",
            }),
        ).resolves.toMatchObject({
            outcome: "success",
            metadata: { skill_name: "review-code", resource_count: 1 },
            content: expect.stringContaining("references/checklist.md"),
        });
        await expect(
            registry.execute(
                call("read_skill_resource", {
                    name: "review-code",
                    resource_path: "references/checklist.md",
                }),
                { workspace_root: "." },
            ),
        ).resolves.toEqual({
            content: "Check correctness.",
            is_error: false,
            outcome: "success",
            metadata: {
                skill_name: "review-code",
                resource_path: "references/checklist.md",
                resource_kind: "reference",
                size_bytes: 18,
                encoding: "utf8",
            },
        });
    });

    it("does not activate after a failed load and passes configured bounds", async () => {
        const { skills } = await catalog();
        const listResources = vi.fn().mockResolvedValue([]);
        const registry = registryFor(
            createSkillToolSet(skills, {
                load_skill: vi.fn().mockRejectedValue(new Error("changed")),
                list_resources: listResources,
                max_resource_files: 7,
            }),
        );

        await expect(
            registry.execute(call("read_skill", { name: "review-code" }), {
                workspace_root: ".",
            }),
        ).resolves.toMatchObject({ outcome: "error" });
        await expect(
            registry.execute(call("list_skill_resources", { name: "review-code" }), {
                workspace_root: ".",
            }),
        ).resolves.toMatchObject({ outcome: "invalid_tool" });
        expect(listResources).not.toHaveBeenCalled();
    });

    it("reports binary resources without returning their bytes", async () => {
        const { skills } = await catalog();
        const registry = registryFor(
            createSkillToolSet(skills, {
                read_resource: vi.fn().mockResolvedValue({
                    resource_path: "assets/image.png",
                    kind: "asset",
                    size_bytes: 3,
                    encoding: "binary",
                }),
            }),
        );
        await registry.execute(call("read_skill", { name: "review-code" }), {
            workspace_root: ".",
        });

        const result = await registry.execute(
            call("read_skill_resource", {
                name: "review-code",
                resource_path: "assets/image.png",
            }),
            { workspace_root: "." },
        );
        expect(result).toMatchObject({
            outcome: "success",
            content: expect.stringContaining("was not loaded"),
            metadata: { encoding: "binary", size_bytes: 3 },
        });
        expect(result.content).not.toContain("\u0000");
    });

    it("returns cancellation and unsafe resource failures as structured outcomes", async () => {
        const { skills } = await catalog();
        const registry = registryFor(createSkillToolSet(skills));
        await registry.execute(call("read_skill", { name: "review-code" }), {
            workspace_root: ".",
        });

        await expect(
            registry.execute(
                call("read_skill_resource", {
                    name: "review-code",
                    resource_path: "../../secret.txt",
                }),
                { workspace_root: "." },
            ),
        ).resolves.toMatchObject({ outcome: "error", is_error: true });

        const controller = new AbortController();
        controller.abort();
        await expect(
            registry.execute(call("list_skill_resources", { name: "review-code" }), {
                workspace_root: ".",
                signal: controller.signal,
            }),
        ).resolves.toMatchObject({ outcome: "cancelled", is_error: true });
    });
});
