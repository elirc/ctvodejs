import { realpath } from "node:fs/promises";
import path from "node:path";

export class WorkspaceEscapeError extends Error {
    readonly workspace_root: string;
    readonly candidate: string;

    constructor(workspace_root: string, candidate: string) {
        super(
            `path ${JSON.stringify(candidate)} escapes workspace root ${JSON.stringify(workspace_root)}`,
        );
        this.name = "WorkspaceEscapeError";
        this.workspace_root = workspace_root;
        this.candidate = candidate;
    }
}

export async function ensureWorkspaceContained(
    workspace_root: string,
    candidate: string,
): Promise<string> {
    const canonical_root = await realpath(workspace_root);
    const resolved_candidate = path.resolve(canonical_root, candidate);
    const canonical_candidate = await realpath(resolved_candidate);
    const relative = path.relative(canonical_root, canonical_candidate);

    if (
        relative === "" ||
        (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
    ) {
        return canonical_candidate;
    }

    throw new WorkspaceEscapeError(canonical_root, canonical_candidate);
}
