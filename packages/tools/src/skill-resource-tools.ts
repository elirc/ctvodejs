import type { JsonValue } from "@ctvodejs/llm";
import {
    type DiscoveredSkill,
    listSkillResources,
    type LoadedSkill,
    type LoadedSkillResource,
    type LoadSkillOptions,
    readSkillResource,
    type SkillResource,
    type SkillResourceOptions,
} from "@ctvodejs/skills";

import { createReadSkillTool } from "./read-skill-tool.js";
import type { RegisteredTool, ToolExecutionResult } from "./registry.js";

interface SkillToolDependencies {
    load_skill?: (skill: DiscoveredSkill, options?: LoadSkillOptions) => Promise<LoadedSkill>;
    list_resources?: (
        skill: DiscoveredSkill,
        options?: SkillResourceOptions,
    ) => Promise<SkillResource[]>;
    read_resource?: (
        skill: DiscoveredSkill,
        resourcePath: string,
        options?: SkillResourceOptions,
    ) => Promise<LoadedSkillResource>;
}

export interface SkillToolSetOptions extends SkillToolDependencies {
    max_resource_files?: number;
    max_resource_read_bytes?: number;
}

function errorResult(outcome: "cancelled" | "error" | "invalid_tool", content: string) {
    return { content, is_error: true, outcome } as const;
}

function isAbort(error: unknown): boolean {
    return error instanceof Error && error.name === "AbortError";
}

function resourceError(error: unknown, signal?: AbortSignal): ToolExecutionResult {
    if (signal?.aborted || isAbort(error)) {
        return errorResult("cancelled", "Skill resource access was cancelled.");
    }
    return errorResult(
        "error",
        `Skill resource access failed: ${error instanceof Error ? error.message : String(error)}`,
    );
}

function catalog(skills: readonly DiscoveredSkill[]): {
    byName: Map<string, DiscoveredSkill>;
    names: string[];
} {
    if (skills.length === 0)
        throw new RangeError("skill tools require at least one discovered skill");
    const byName = new Map<string, DiscoveredSkill>();
    for (const skill of skills) {
        if (byName.has(skill.manifest.name)) {
            throw new Error(`duplicate skill in resource catalog: ${skill.manifest.name}`);
        }
        byName.set(skill.manifest.name, structuredClone(skill));
    }
    return { byName, names: [...byName.keys()].sort((left, right) => left.localeCompare(right)) };
}

function requestedSkill(
    args: Record<string, JsonValue>,
    byName: ReadonlyMap<string, DiscoveredSkill>,
    activatedNames: ReadonlySet<string>,
): { skill: DiscoveredSkill } | { error: ToolExecutionResult } {
    const name = args.name;
    if (typeof name !== "string" || name.trim() === "") {
        return { error: errorResult("invalid_tool", "name must be a non-empty string") };
    }
    const skill = byName.get(name);
    if (skill === undefined) {
        return { error: errorResult("invalid_tool", `Unknown skill: ${name}`) };
    }
    if (!activatedNames.has(name)) {
        return {
            error: errorResult(
                "invalid_tool",
                `Skill '${name}' must be activated with read_skill before accessing resources.`,
            ),
        };
    }
    return { skill };
}

/**
 * Create the shared activation and resource tools for one immutable discovery catalog.
 * Resource access remains unavailable until this set's read_skill succeeds.
 */
export function createSkillToolSet(
    skills: readonly DiscoveredSkill[],
    options: SkillToolSetOptions = {},
): readonly RegisteredTool[] {
    const { byName, names } = catalog(skills);
    const activatedNames = new Set<string>();
    const listResources = options.list_resources ?? listSkillResources;
    const readResource = options.read_resource ?? readSkillResource;
    const readSkillTool = createReadSkillTool(skills, {
        load_skill: options.load_skill,
        on_activated: (skill) => activatedNames.add(skill.manifest.name),
    });

    const listTool: RegisteredTool = {
        definition: {
            type: "function",
            function: {
                name: "list_skill_resources",
                description:
                    "List bounded metadata for references, scripts, and assets in one activated skill.",
                parameters: {
                    type: "object",
                    additionalProperties: false,
                    required: ["name"],
                    properties: { name: { type: "string", enum: names } },
                },
            },
            strict: true,
        },
        async execute(args, context) {
            const selected = requestedSkill(args, byName, activatedNames);
            if ("error" in selected) return selected.error;
            try {
                const resources = await listResources(selected.skill, {
                    signal: context.signal,
                    max_files: options.max_resource_files,
                });
                return {
                    content: JSON.stringify(resources),
                    is_error: false,
                    outcome: "success",
                    metadata: {
                        skill_name: selected.skill.manifest.name,
                        resource_count: resources.length,
                    },
                };
            } catch (error) {
                return resourceError(error, context.signal);
            }
        },
    };

    const readResourceTool: RegisteredTool = {
        definition: {
            type: "function",
            function: {
                name: "read_skill_resource",
                description:
                    "Read one bounded UTF-8 resource from an activated skill by its listed relative path.",
                parameters: {
                    type: "object",
                    additionalProperties: false,
                    required: ["name", "resource_path"],
                    properties: {
                        name: { type: "string", enum: names },
                        resource_path: { type: "string", minLength: 1 },
                    },
                },
            },
            strict: true,
        },
        async execute(args, context) {
            const selected = requestedSkill(args, byName, activatedNames);
            if ("error" in selected) return selected.error;
            const resourcePath = args.resource_path;
            if (typeof resourcePath !== "string" || resourcePath.trim() === "") {
                return errorResult("invalid_tool", "resource_path must be a non-empty string");
            }
            try {
                const resource = await readResource(selected.skill, resourcePath, {
                    signal: context.signal,
                    max_read_bytes: options.max_resource_read_bytes,
                });
                const metadata: Record<string, JsonValue> = {
                    skill_name: selected.skill.manifest.name,
                    resource_path: resource.resource_path,
                    resource_kind: resource.kind,
                    size_bytes: resource.size_bytes,
                    encoding: resource.encoding,
                };
                return {
                    content:
                        resource.encoding === "utf8"
                            ? resource.content
                            : `Binary resource '${resource.resource_path}' was not loaded into model context.`,
                    is_error: false,
                    outcome: "success",
                    metadata,
                };
            } catch (error) {
                return resourceError(error, context.signal);
            }
        },
    };

    return [readSkillTool, listTool, readResourceTool];
}
