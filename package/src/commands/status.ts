import { compactionConfigFromEnv, localThresholdTokens } from "../agent/compaction.js";
import { toolResultPruneConfigFromEnv } from "../agent/tool-result-pruner.js";
import { requestCheckpointModeFromEnv } from "../session/request-checkpoint.js";
import { latestSessionFile, readSession } from "../session/log.js";
import { summarizeUsageFacts } from "../session/usage-report.js";
import { estMessagesTokens, getModelMeta } from "../lib/model-meta.js";

export const statusCommand = {
    name: "status",
    description: "Show runtime, context, compaction, checkpoint, cache and session usage status.",
    run({ state }) {
        const providerId = state?.providerId ?? "unknown";
        const model = state?.model ?? "unknown";
        const meta = getModelMeta(providerId, model);
        const history = Array.isArray(state?.history) ? state.history : [];
        const tokens = estMessagesTokens(history, { providerId, model });
        const compaction = compactionConfigFromEnv();
        const l1 = toolResultPruneConfigFromEnv();
        const threshold = localThresholdTokens(compaction, meta.contextWindow);
        const lines = [
            `Provider: ${providerId} / ${model}`,
            `Agent mode: ${state?.agentMode === false ? "off" : "on"}`,
            `Automatic compaction: ${compaction.enabled ? "on" : "off"}`,
            `Context: ~${tokens.toLocaleString()} / ${meta.contextWindow.toLocaleString()} tokens`,
            `Compaction threshold: ${threshold.toLocaleString()} tokens (ratio ${compaction.localThresholdRatio}, reserve ${compaction.reserveTokens} tok, min reclaim ${compaction.minReclaimTokens} tok, failure limit ${compaction.maxConsecutiveCompactionFailures})`,
            `Request checkpoint: ${requestCheckpointModeFromEnv()}`,
            `L1 cleanup: ${l1.enabled ? "on" : "off"} (keep recent ${l1.keepRecent}, min ${l1.minTokens} tok)`,
        ];
        const file = latestSessionFile();
        if (file) {
            try {
                const usage = summarizeUsageFacts(readSession(file));
                const hit = usage.cacheHitRate === null ? "n/a" : `${(usage.cacheHitRate * 100).toFixed(1)}%`;
                lines.push(`Usage: req ${usage.requests} · in ${usage.inputTokens} / out ${usage.outputTokens} · cached ${usage.cachedInputTokens} (${hit}) · cost unknown req ${usage.costUnknownRequests}${usage.cacheMissReason ? ` · last cache miss ${usage.cacheMissReason}` : ""}`);
            }
            catch {
                lines.push("Usage: latest session log unreadable");
            }
        }
        return { message: lines.join("\n") };
    },
};
