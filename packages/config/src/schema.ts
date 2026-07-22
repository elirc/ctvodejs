import { z } from "zod";

const safeCounterSchema = z.number().int().nonnegative().safe();
const positiveCounterSchema = safeCounterSchema.refine((value) => value > 0, {
    message: "must be greater than zero",
});

export const harnessConfigSchema = z
    .object({
        max_tool_calls_per_turn: safeCounterSchema,
        max_tool_wall_clock_secs: safeCounterSchema,
        max_tool_retries: safeCounterSchema.max(4_294_967_295),
        max_parallel_tool_calls: safeCounterSchema,
        auto_compaction_enabled: z.boolean(),
        compact_on_model_switch: z.boolean(),
        max_budget_usd: z.number().finite().nonnegative().optional(),
        budget_warning_threshold: z.number().min(0).max(1),
        context_reset_mode: z.enum(["off", "on_stall", "on_compaction"]),
        context_reset_stall_threshold: positiveCounterSchema.max(4_294_967_295),
        event_log_path: z.string().optional(),
        max_revision_rounds: safeCounterSchema,
    })
    .loose();

export const fullAutoConfigSchema = z
    .object({
        enabled: z.boolean(),
        max_turns: positiveCounterSchema,
        allowed_tools: z.array(z.string()),
        require_profile_ack: z.boolean(),
        profile_path: z.string().optional(),
        verify_mutations: z.boolean(),
    })
    .loose();

export const dynamicContextConfigSchema = z
    .object({
        enabled: z.boolean(),
        tool_output_threshold: safeCounterSchema.min(1_024),
        sync_terminals: z.boolean(),
        persist_history: z.boolean(),
        retained_user_messages: positiveCounterSchema,
        sync_mcp_tools: z.boolean(),
        sync_skills: z.boolean(),
        spool_max_age_secs: safeCounterSchema,
        max_spooled_files: positiveCounterSchema,
    })
    .loose();

export const vtcodeConfigSchema = z
    .object({
        agent: z
            .object({
                provider: z.string(),
                default_model: z.string(),
                harness: harnessConfigSchema,
            })
            .loose(),
        automation: z
            .object({
                full_auto: fullAutoConfigSchema,
            })
            .loose(),
        context: z
            .object({
                dynamic: dynamicContextConfigSchema,
            })
            .loose(),
    })
    .loose();

export type HarnessConfig = z.infer<typeof harnessConfigSchema>;
export type FullAutoConfig = z.infer<typeof fullAutoConfigSchema>;
export type DynamicContextConfig = z.infer<typeof dynamicContextConfigSchema>;
export type VTCodeConfig = z.infer<typeof vtcodeConfigSchema>;

export const DEFAULT_CONFIG: VTCodeConfig = {
    agent: {
        provider: "openrouter",
        default_model: "openrouter/auto",
        harness: {
            max_tool_calls_per_turn: 0,
            max_tool_wall_clock_secs: 600,
            max_tool_retries: 2,
            max_parallel_tool_calls: 4,
            auto_compaction_enabled: true,
            compact_on_model_switch: true,
            budget_warning_threshold: 0.75,
            context_reset_mode: "off",
            context_reset_stall_threshold: 2,
            max_revision_rounds: 2,
        },
    },
    automation: {
        full_auto: {
            enabled: false,
            max_turns: 100,
            allowed_tools: ["exec_command", "write_stdin", "apply_patch", "code_search"],
            require_profile_ack: true,
            verify_mutations: false,
        },
    },
    context: {
        dynamic: {
            enabled: true,
            tool_output_threshold: 8_192,
            sync_terminals: true,
            persist_history: true,
            retained_user_messages: 4,
            sync_mcp_tools: true,
            sync_skills: true,
            spool_max_age_secs: 3_600,
            max_spooled_files: 100,
        },
    },
};
