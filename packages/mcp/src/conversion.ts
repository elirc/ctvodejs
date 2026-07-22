import type { ToolDefinition } from "@ctvodejs/llm";

import type { McpTool } from "./protocol.js";

export const MCP_TOOL_NAME_SEPARATOR = "::";

export function canonicalMcpToolName(server_name: string, tool_name: string): string {
    if (server_name.trim() === "" || tool_name.trim() === "") {
        throw new RangeError("MCP server and tool names must not be empty");
    }
    return ["mcp", server_name, tool_name].join(MCP_TOOL_NAME_SEPARATOR);
}

/** Project one untrusted MCP descriptor into the provider-neutral LLM contract. */
export function mcpToolToDefinition(server_name: string, tool: McpTool): ToolDefinition {
    return {
        type: "function",
        function: {
            name: canonicalMcpToolName(server_name, tool.name),
            description: tool.description.trim(),
            parameters: structuredClone(tool.input_schema),
        },
    };
}
