#!/usr/bin/env node

import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { serializeThreadEvent, type ThreadEvent } from "@ctvodejs/exec-events";

const version = "0.1.0";
const helpText = `ctvodejs ${version}

Usage:
  ctvodejs --help
  ctvodejs --version
  ctvodejs event-demo

Commands:
  event-demo  Emit a minimal thread lifecycle as newline-delimited JSON.
`;

export interface CliIo {
    stdout: (line: string) => void;
    stderr: (line: string) => void;
}

const processIo: CliIo = {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
};

export function runCli(argv: string[], io: CliIo = processIo): number {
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
    process.exitCode = runCli(process.argv.slice(2));
}
