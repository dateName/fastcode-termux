import type { CommandContext } from "../types.js";
import { DEFAULT_SHELL_POOL_SIZE, MAX_SHELL_POOL_SIZE, shellPoolSize } from "../agent/shell-session.js";

export const threadsCommand = {
    name: "threads",
    aliases: ["pool"],
    description: `Show or set resident shell pool slots (default ${DEFAULT_SHELL_POOL_SIZE}, hard max ${MAX_SHELL_POOL_SIZE}; agent tool calls execute serially). Usage: /threads [1-${MAX_SHELL_POOL_SIZE}]`,
    run({ args, actions }: CommandContext) {
        const before = shellPoolSize();
        if (args.length === 0) {
            actions.setInput?.(`/threads `);
            return {
                message: `Resident shell pool: ${before} slot(s) (default ${DEFAULT_SHELL_POOL_SIZE}, hard max ${MAX_SHELL_POOL_SIZE}; agent tool calls execute serially).\nPrompt prefilled: type 1-${MAX_SHELL_POOL_SIZE} and Enter.`,
            };
        }
        const requested = Number(args[0]);
        if (!Number.isFinite(requested)) {
            return { message: `Invalid thread count "${args[0]}". Use /threads <1-${MAX_SHELL_POOL_SIZE}>.` };
        }
        actions.setShellPoolSize(requested);
        const applied = shellPoolSize();
        const clamped = applied !== requested ? ` (clamped from ${requested})` : "";
        return {
            message: `Resident shell pool: ${before} → ${applied}${clamped} (default ${DEFAULT_SHELL_POOL_SIZE}, max ${MAX_SHELL_POOL_SIZE}; agent tool calls execute serially).` +
                " Running jobs keep their slots.",
        };
    },
};
