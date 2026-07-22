#!/usr/bin/env node

import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { loadConfig } from "@ctvodejs/config";
import { serializeThreadEvent, type ThreadEvent } from "@ctvodejs/exec-events";
import {
    createOpenAIProvider,
    createOpenRouterProvider,
    generate,
    ScriptedProvider,
    textMessage,
} from "@ctvodejs/llm";
import { DefaultCommandPolicy, type CommandPolicy } from "@ctvodejs/safety";
import { listSessions, readSessionManifest, type SessionManifest } from "@ctvodejs/session-store";

const version = "0.1.0";
const helpText = `ctvodejs ${version}

Usage:
  ctvodejs --help
  ctvodejs --version
  ctvodejs event-demo
  ctvodejs config-check [path]
  ctvodejs llm-demo
  ctvodejs provider-check <openai|openrouter>
  ctvodejs exec-policy <program> [args...]
  ctvodejs session-list [workspace]
  ctvodejs session-inspect <session-id> [workspace]

Commands:
  event-demo  Emit a minimal thread lifecycle as newline-delimited JSON.
  config-check  Validate layered configuration without displaying secrets.
  llm-demo  Exercise provider-neutral streaming without external credentials.
  provider-check  Validate provider credentials locally without making a request.
  exec-policy  Inspect a command policy decision without executing the command.
  session-list  List persisted sessions without modifying them.
  session-inspect  Print one persisted session manifest without modifying it.
`;

export interface CliIo {
    stdout: (line: string) => void;
    stderr: (line: string) => void;
}

const processIo: CliIo = {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
};

export interface CliDependencies {
    loadConfig: typeof loadConfig;
    environment?: NodeJS.ProcessEnv;
    commandPolicy?: CommandPolicy;
    listSessions?: (workspace_root: string) => Promise<SessionManifest[]>;
    readSessionManifest?: (workspace_root: string, session_id: string) => Promise<SessionManifest>;
}

const defaultDependencies: CliDependencies = {
    loadConfig,
    environment: process.env,
    commandPolicy: new DefaultCommandPolicy(),
    listSessions,
    readSessionManifest,
};

export async function runCli(
    argv: string[],
    io: CliIo = processIo,
    dependencies: CliDependencies = defaultDependencies,
): Promise<number> {
    let values: { help?: boolean; version?: boolean };
    let positionals: string[];

    try {
        ({ values, positionals } = parseArgs({
            args: argv,
            allowPositionals: true,
            options: {
                help: { type: "boolean", short: "h" },
                version: { type: "boolean", short: "v" },
            },
        }));
    } catch (error) {
        io.stderr(error instanceof Error ? error.message : String(error));
        return 2;
    }

    if (values.version) {
        io.stdout(version);
        return 0;
    }

    if (values.help || positionals.length === 0) {
        io.stdout(helpText);
        return 0;
    }

    if (positionals[0] !== "event-demo" || positionals.length !== 1) {
        if (positionals[0] === "config-check" && positionals.length <= 2) {
            try {
                const loaded = await dependencies.loadConfig({
                    workspaceConfigPath: positionals[1],
                });
                io.stdout(`Configuration valid (${loaded.layers.length} active layers).`);
                return 0;
            } catch (error) {
                io.stderr(error instanceof Error ? error.message : String(error));
                return 1;
            }
        }
        if (positionals[0] === "llm-demo" && positionals.length === 1) {
            const provider = new ScriptedProvider([
                { event: { type: "text.delta", delta: "Provider-neutral " } },
                { event: { type: "text.delta", delta: "streaming works." } },
                {
                    event: {
                        type: "done",
                        response: {
                            model: "scripted-demo",
                            finish_reason: "stop",
                            tool_references: [],
                        },
                    },
                },
            ]);
            const response = await generate(provider, {
                model: "scripted-demo",
                messages: [textMessage("user", "Run the offline demo")],
            });
            io.stdout(response.content ?? "");
            return 0;
        }
        if (positionals[0] === "provider-check" && positionals.length === 2) {
            const providerName = positionals[1];
            const environment = dependencies.environment ?? process.env;
            const keyVariable = providerName === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY";
            const apiKey = environment[keyVariable];
            if (providerName !== "openai" && providerName !== "openrouter") {
                io.stderr(`Unknown provider: ${providerName}`);
                return 2;
            }
            if (apiKey === undefined || apiKey.trim() === "") {
                io.stderr(`${keyVariable} is not configured.`);
                return 1;
            }
            const provider =
                providerName === "openai"
                    ? createOpenAIProvider({ api_key: apiKey })
                    : createOpenRouterProvider({ api_key: apiKey });
            provider.validateRequest({
                model: "configuration-check",
                messages: [textMessage("user", "configuration check")],
            });
            io.stdout(`${providerName} provider configuration is valid.`);
            return 0;
        }
        if (positionals[0] === "exec-policy" && positionals.length >= 2) {
            const program = positionals[1];
            if (program === undefined) {
                io.stderr("exec-policy requires a program.");
                return 2;
            }
            const decision = (dependencies.commandPolicy ?? new DefaultCommandPolicy()).evaluate({
                program,
                args: positionals.slice(2),
                cwd: process.cwd(),
            });
            io.stdout(JSON.stringify(decision));
            return 0;
        }
        if (positionals[0] === "session-list" && positionals.length <= 2) {
            try {
                const sessions = await (dependencies.listSessions ?? listSessions)(
                    positionals[1] ?? process.cwd(),
                );
                for (const session of sessions) {
                    io.stdout(JSON.stringify(session));
                }
                return 0;
            } catch (error) {
                io.stderr(error instanceof Error ? error.message : String(error));
                return 1;
            }
        }
        if (
            positionals[0] === "session-inspect" &&
            positionals.length >= 2 &&
            positionals.length <= 3
        ) {
            const session_id = positionals[1];
            if (session_id === undefined) {
                io.stderr("session-inspect requires a session id.");
                return 2;
            }
            try {
                const manifest = await (dependencies.readSessionManifest ?? readSessionManifest)(
                    positionals[2] ?? process.cwd(),
                    session_id,
                );
                io.stdout(JSON.stringify(manifest, null, 2));
                return 0;
            } catch (error) {
                io.stderr(error instanceof Error ? error.message : String(error));
                return 1;
            }
        }
        io.stderr(`Unknown command: ${positionals.join(" ")}`);
        return 2;
    }

    const events: ThreadEvent[] = [
        { type: "thread.started", thread_id: "demo-thread" },
        {
            type: "item.started",
            item: { id: "message-1", type: "agent_message", text: "Starting the demo." },
        },
        {
            type: "item.completed",
            item: { id: "message-1", type: "agent_message", text: "Demo complete." },
        },
        {
            type: "thread.completed",
            thread_id: "demo-thread",
            session_id: "demo-session",
            subtype: "success",
            outcome_code: "completed",
            result: "Lifecycle event contract is running.",
            usage: {
                input_tokens: 0,
                cached_input_tokens: 0,
                cache_creation_tokens: 0,
                output_tokens: 0,
            },
            num_turns: 0,
        },
    ];

    for (const event of events) {
        io.stdout(JSON.stringify(serializeThreadEvent(event)));
    }

    return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    runCli(process.argv.slice(2)).then((exitCode) => {
        process.exitCode = exitCode;
    });
}
