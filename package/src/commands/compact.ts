import { compactMessages, compactionConfigFromEnv, localThresholdTokens, readCompactionArchive, removeSummaryFile } from "../agent/compaction.js";
import { toolResultPruneConfigFromEnv } from "../agent/tool-result-pruner.js";
import { latestSessionFile, readSession } from "../session/log.js";
import { requestCheckpointModeFromEnv } from "../session/request-checkpoint.js";
import { getModelMeta } from "../lib/model-meta.js";

export const compactCommand = {
    name: "compact",
    description: "Compact context, inspect status, list compacted facts, clean summaries, or read archived history: /compact [status|list|clean <seq|all>|archive <seq|latest> [index]]",
    run({ args, state, actions }) {
        if (args?.[0] === "status") {
            const config = compactionConfigFromEnv();
            const l1 = toolResultPruneConfigFromEnv();
            const lines = [`Compaction: ${config.enabled ? "on" : "off"}`];
            if (state?.providerId && state?.model) {
                const meta = getModelMeta(state.providerId, state.model);
                lines.push(`Threshold: ${localThresholdTokens(config, meta.contextWindow).toLocaleString()} tokens (ratio ${config.localThresholdRatio}, reserve ${config.reserveTokens} tok, keep ${config.keepTurns} turns, summary ${config.maxSummaryTokens} tok, min reclaim ${config.minReclaimTokens} tok)`);
            }
            lines.push(`Request checkpoint: ${requestCheckpointModeFromEnv()}`);
            lines.push(`L1 cleanup: ${l1.enabled ? "on" : "off"} (keep recent ${l1.keepRecent}, min ${l1.minTokens} tok)`);
            const file = latestSessionFile();
            if (file) {
                try {
                    const compacted = readSession(file).filter((fact) => fact?.type === "compacted");
                    const latest = compacted.at(-1);
                    if (latest) {
                        lines.push(`Latest compacted: seq ${latest.seq ?? "?"} source=${latest.source ?? "?"} keep=${latest.keepMessages ?? "?"} firstKeptSeq=${latest.firstKeptSeq ?? "?"}${latest.recovery ? ` recovery=${latest.recovery}` : ""}${latest.archiveRef ? " archive=yes" : ""}`);
                    }
                    else {
                        lines.push("Latest compacted: none");
                    }
                }
                catch {
                    lines.push("Latest compacted: unreadable session log");
                }
            }
            return { message: lines.join("\n") };
        }
        if (args?.[0] === "archive") {
            const file = latestSessionFile();
            if (!file)
                return { message: "No session facts yet." };
            const compacted = readSession(file).filter((fact) => fact?.type === "compacted" && typeof fact.archiveRef === "string");
            const target = String(args[1] ?? "latest").toLowerCase();
            const fact = target === "latest" ? compacted.at(-1) : compacted.find((entry) => String(entry.seq) === target);
            if (!fact)
                return { message: "Usage: /compact archive <seq|latest> [messageIndex] (no matching archiveRef)" };
            const indexArg = args[2] === undefined ? undefined : Number(args[2]);
            if (args[2] !== undefined && (!Number.isInteger(indexArg) || indexArg < 0))
                return { message: "Usage: /compact archive <seq|latest> [messageIndex] (index must be a non-negative integer)" };
            const archive = readCompactionArchive(fact.archiveRef, indexArg);
            if (archive.ok === false)
                return { message: `Cannot read archive #${fact.seq}: ${archive.error}` };
            if (archive.message) {
                const body = JSON.stringify(archive.message, null, 2);
                const clipped = body.length > 8_000 ? body.slice(0, 8_000) + `\n[... ${body.length - 8_000} chars omitted ...]` : body;
                return { message: `Archive #${fact.seq} (${archive.path}) message ${indexArg}/${Math.max(0, archive.messageCount - 1)}:\n${clipped}` };
            }
            const preview = (archive.text ?? "").length > 2_000 ? (archive.text ?? "").slice(0, 2_000) + "\n[... archive preview truncated ...]" : (archive.text ?? "");
            return { message: `Archive #${fact.seq}: ${archive.path}\nMessages: ${archive.messageCount}\n\n${preview}` };
        }
        if (args?.[0] === "clean") {
            const file = latestSessionFile();
            if (!file)
                return { message: "No session facts yet." };
            const compacted = readSession(file).filter((fact) => fact?.type === "compacted");
            const target = String(args[1] ?? "").toLowerCase();
            const selected = target === "all" ? compacted : compacted.filter((fact) => String(fact.seq) === target);
            if (selected.length === 0)
                return { message: "Usage: /compact clean <seq|all>" };
            const refs = [];
            for (const fact of selected) {
                if (typeof fact.summaryRef === "string") {
                    removeSummaryFile(fact.summaryRef);
                    refs.push(fact.summaryRef);
                }
            }
            return { message: `Cleaned ${refs.length} summary file(s).`, compactionCleaned: { refs } };
        }
        if (args?.[0] === "list") {
            const file = latestSessionFile();
            if (!file)
                return { message: "No session facts yet." };
            const compacted = readSession(file).filter((fact) => fact?.type === "compacted");
            if (compacted.length === 0)
                return { message: "No compacted facts in the latest session." };
            return { message: ["Compacted facts:", ...compacted.map((fact) => `  seq ${fact.seq}: ${fact.summaryRef ?? "(no summaryRef)"} · dropped=${fact.droppedCount ?? "unmapped"} · range=${fact.droppedFromSeq ?? "?"}..${fact.droppedToSeq ?? "?"} · ${fact.source ?? "?"}`)].join("\n") };
        }
        const config = compactionConfigFromEnv();
        if (!config.enabled)
            return { message: "Compaction is disabled by FASTCODE_COMPACTION." };
        const meta = getModelMeta(state.providerId, state.model);
        const result = compactMessages(state.history, { ...config, localThresholdRatio: 0 }, {
            contextWindow: meta.contextWindow,
            providerId: state.providerId,
            model: state.model,
            force: true,
        });
        if (!result.compacted)
            return { message: "Nothing to compact (history is already small)." };
        actions.replaceHistory(result.messages);
        return {
            message: `[context compacted] ${result.beforeTokens} → ${result.afterTokens} tokens (${result.droppedMessages} messages summarized).` +
                (result.summaryFile ? `\nSummary: ${result.summaryFile}` : ""),
            compacted: {
                summaryRef: result.summaryFile,
                ...(result.archiveFile ? { archiveRef: result.archiveFile } : {}),
                source: "local",
                beforeTokens: result.beforeTokens,
                afterTokens: result.afterTokens,
                droppedMessages: result.droppedMessages,
                ...(result.droppedFromSeq !== undefined ? { droppedFromSeq: result.droppedFromSeq } : {}),
                ...(result.droppedToSeq !== undefined ? { droppedToSeq: result.droppedToSeq } : {}),
                ...(result.droppedCount !== undefined ? { droppedCount: result.droppedCount } : {}),
                ...(result.droppedSeqUnmapped ? { droppedSeqUnmapped: true } : {}),
                ...(result.firstKeptSeq !== undefined ? { firstKeptSeq: result.firstKeptSeq } : {}),
                keepMessages: result.keptMessages,
                reason: "manual",
            },
        };
    },
};
