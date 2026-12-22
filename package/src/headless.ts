/**
 * Non-Ink headless runner for `--ui json` / non-TTY `--ui plain`.
 *
 * stdout is reserved for the protocol/answer; diagnostics go to stderr.
 */
import readline from "node:readline";
import { agentSystemPrompt } from "./agent/protocol.js";
import { compactionConfigFromEnv, removeSummaryFile } from "./agent/compaction.js";
import { rememberToolCapability, resolveToolProtocol } from "./agent/protocol-mode.js";
import { runAgent } from "./agent/runner.js";
import { setShellPoolSize } from "./agent/shell-session.js";
import { toolSchemas } from "./agent/tool-schemas.js";
import { encodeGateAsk, encodeGateDecision, parseGateDecision } from "./agent/approval-json.js";
import { decisionForOption, parseApprovalChoice, type ApprovalDecision, type ApprovalRequest } from "./agent/approval.js";
import { buildPluginsPrompt } from "./plugins/manager.js";
import { buildSkillsPrompt } from "./skills/manager.js";
import { loadConfig, resolveApiKey } from "./config/store.js";
import { getProviderOrThrow } from "./providers/index.js";
import { resumeSession } from "./session/projection.js";
import { createSessionLog, loggingEnabled, readSession } from "./session/log.js";
import { saveRawOutput } from "./session/raw-output.js";
import { appendRequestCheckpoint } from "./session/request-checkpoint.js";
import { deriveContextLedger } from "./session/context-ledger.js";
import { redactDeep, redactSensitive } from "./agent/policy/sensitive.js";
import { discoverInstructions, formatInstructionPrompt } from "./session/instructions.js";
import { cleanupProcesses } from "./lib/lifecycle.js";
import { EventStream, headlessSessionId, serializeAgentEvent } from "./agent/event-stream.js";
import { dispatchHook, hookEventFor, hooksEnabledFromEnv, startHookHost, stopHookHost } from "./hooks/dispatch.js";

type HeadlessLogLevel = "off" | "metadata" | "redacted" | "full";

interface HeadlessOptions {
    prompt: string;
    ui: "json" | "plain";
    resume?: string;
    longRun?: boolean;
}

function headlessLogLevelFromEnv(): HeadlessLogLevel {
    const raw = (process.env["FASTCODE_HEADLESS_SESSION_LOG"] ?? "").trim().toLowerCase();
    if (raw === "0" || raw === "false" || raw === "no" || raw === "off")
        return "off";
    if (raw === "1" || raw === "true" || raw === "yes" || raw === "on")
        return "redacted";
    if (raw === "metadata" || raw === "redacted" || raw === "full")
        return raw;
    return "metadata";
}

const METADATA_OMIT = new Set(["content", "output", "rawOutput", "args", "hint", "text", "reason", "target", "oldText", "newText", "unified", "lastUserRequest", "ledger"]);

function metadataEntry(entry: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(entry)) {
        if (key === "toolCalls" && Array.isArray(value)) {
            out.toolCalls = value.map((call: any) => {
                const copy = { ...call };
                if (typeof copy.arguments === "string") {
                    copy.argumentsChars = copy.arguments.length;
                    delete copy.arguments;
                }
                return copy;
            });
            continue;
        }
        if (key === "diffs" && Array.isArray(value)) {
            out.diffsCount = value.length;
            continue;
        }
        if (key === "check" && value && typeof value === "object") {
            out.checkOmitted = true;
            continue;
        }
        if (METADATA_OMIT.has(key)) {
            if (typeof value === "string")
                out[key + "Chars"] = value.length;
            else if (Array.isArray(value))
                out[key + "Count"] = value.length;
            else if (value && typeof value === "object")
                out[key + "Omitted"] = true;
            continue;
        }
        out[key] = value;
    }
    return out;
}

export function exitCodeForStopReason(reason: string): number {
    if (reason === "complete")
        return 0;
    if (reason === "max_turns" || reason === "token_budget" || reason === "cost_budget" || reason === "loop_detected" || reason === "aborted" || reason === "incomplete" || reason === "stream_error" || reason === "protocol_error")
        return 2;
    return 3;
}

function optionalBudget(name: string): number | undefined {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

export async function runHeadless(options: HeadlessOptions): Promise<void> {
    let config = loadConfig();
    setShellPoolSize(config.shellPoolSize);
    const headlessLogLevel = headlessLogLevelFromEnv();
    const headlessSession = headlessLogLevel !== "off"
        ? createSessionLog({ providerId: config.providerId, model: config.model, cwd: process.cwd(), headlessLogLevel })
        : undefined;
    const appendHeadless = (entry: Record<string, any>): number => {
        if (!headlessSession)
            return 0;
        if (headlessLogLevel === "full")
            return headlessSession.append(entry);
        if (headlessLogLevel === "redacted")
            return headlessSession.append(redactDeep(entry));
        return headlessSession.append(metadataEntry(entry));
    };
    const stream = options.ui === "json" ? new EventStream(headlessSession?.id ?? headlessSessionId(options.resume)) : undefined;
    const provider = getProviderOrThrow(config.providerId);
    let apiKey: string | undefined;
    if (provider.authEnv.length > 0) {
        const lookup = resolveApiKey(provider.id, config.model, provider.authEnv);
        if (lookup.status !== "ok")
            throw new Error(`No usable API key for ${provider.id}.`);
        apiKey = lookup.key;
    }
    const history = options.resume ? resumeSession(options.resume, process.cwd()).messages : [];
    const protocol = config.agentMode ? resolveToolProtocol(config, config.providerId, config.model) : "legacy";
    const system = [
        config.systemPrompt,
        buildSkillsPrompt(config.enabledSkills),
        buildPluginsPrompt(config.enabledPlugins),
        formatInstructionPrompt(discoverInstructions(process.cwd()).entries),
        config.agentMode ? agentSystemPrompt(protocol) : "",
    ].filter((part) => part.trim()).join("\n\n");
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    const queued: string[] = [];
    const waiters: Array<(line: string | undefined) => void> = [];
    let eof = false;
    rl.on("line", (line) => {
        const waiter = waiters.shift();
        if (waiter)
            waiter(line);
        else
            queued.push(line);
    });
    rl.on("close", () => {
        eof = true;
        while (waiters.length > 0)
            waiters.shift()!(undefined);
    });
    const nextLine = (timeoutMs: number): Promise<string | undefined> => {
        if (queued.length > 0)
            return Promise.resolve(queued.shift());
        if (eof)
            return Promise.resolve(undefined);
        return new Promise((resolve) => {
            const waiter = (line: string | undefined) => {
                clearTimeout(timer);
                resolve(line);
            };
            const timer = setTimeout(() => {
                const index = waiters.indexOf(waiter);
                if (index >= 0)
                    waiters.splice(index, 1);
                resolve(undefined);
            }, Math.max(1000, timeoutMs));
            timer.unref?.();
            waiters.push(waiter);
        });
    };

    const requestApproval = async (request: ApprovalRequest): Promise<ApprovalDecision> => {
        if (options.ui === "json") {
            stream!.emit(redactDeep(encodeGateAsk(request, { diffPreview: config.diffPreview !== false })));
            const line = await nextLine(request.timeoutMs ?? 60_000);
            if (line === undefined) {
                const decision: ApprovalDecision = { kind: "deny", reason: "approval timeout/EOF" };
                // Headless decisions are also appended to the session log; set FASTCODE_HEADLESS_SESSION_LOG=0 to disable.
                stream!.emit(redactDeep(encodeGateDecision(request, decision, "timeout/EOF")));
                return decision;
            }
            const parsed = parseGateDecision(request, line);
            stream!.emit(redactDeep(encodeGateDecision(request, parsed.decision, parsed.error)));
            if (parsed.error) {
                stream!.emit(redactDeep({ event: "gate:error", id: request.id, error: parsed.error }));
                return parsed.decision;
            }
            return parsed.decision;
        }
        process.stderr.write(`${request.prompt ?? "Approval required"}\n`);
        if (config.diffPreview !== false && request.patchDiffs?.length) {
            const diffLines = request.patchDiffs.flatMap((diff) => [`### ${diff.path}`, ...diff.unified.split(/\r?\n/)]);
            process.stderr.write(`${diffLines.slice(0, 20).join("\n")}${diffLines.length > 20 ? "\n[... diff truncated ...]" : ""}\n`);
        }
        request.options.forEach((option, index) => process.stderr.write(`${index + 1}. ${option.label}\n`));
        process.stderr.write(`Choose 1-${request.options.length}: `);
        const line = await nextLine(request.timeoutMs ?? 60_000);
        const option = line === undefined ? undefined : parseApprovalChoice(request, line);
        if (!option)
            return { kind: "deny", reason: "approval cancelled/invalid/timeout" };
        if (option.kind === "feedback") {
            process.stderr.write(`${option.prompt || "Why should this be denied?"}\n> `);
            const feedbackLine = await nextLine(request.timeoutMs ?? 60_000);
            const feedback = feedbackLine?.trim();
            return feedback
                ? { kind: "feedback", text: feedback }
                : { kind: "deny", reason: "feedback cancelled/empty (fail closed)" };
        }
        return decisionForOption(option);
    };

    if (options.longRun && !process.env["FASTCODE_TOKEN_BUDGET"] && !process.env["FASTCODE_COST_BUDGET_USD"])
        process.stderr.write("[fastcode] LONG-RUN: no token/cost budget is set; the run is uncapped until stopped.\n");
    let headlessCompaction = undefined;
    const abort = new AbortController();
    let exitCode = 0;
    let sawDone = false;
    let toolCallCount = 0;
    let httpRequestCount = 0;
    const headlessSummaries = new Set<string>();
    let lastTurn = 0;
    let lastStopReason = "";
    let headlessCheckpointSeq = 0;
    const onSigint = () => abort.abort();
    const onTerminate = () => abort.abort();
    process.once("SIGINT", onSigint);
    process.once("SIGTERM", onTerminate);
    process.once("SIGHUP", onTerminate);
    try {
        await startHookHost({
            enabled: hooksEnabledFromEnv(),
            taskId: headlessSession?.id,
            cwd: process.cwd(),
            providerId: config.providerId,
            model: config.model,
        });
        for await (const event of runAgent({
            provider,
            apiKey,
            model: config.model,
            messages: history,
            prompt: options.prompt,
            system,
            maxTurns: config.agentMode ? (options.longRun ? Math.max(9999, Math.floor(Number(config.maxAgentTurns) || 24)) : Math.max(1, Math.floor(Number(config.maxAgentTurns) || 24))) : 1,
            allowTools: config.agentMode,
            tokenBudget: optionalBudget("FASTCODE_TOKEN_BUDGET"),
            costBudgetUsd: optionalBudget("FASTCODE_COST_BUDGET_USD"),
            signal: abort.signal,
            cwd: process.cwd(),
            idleTimeoutMs: config.requestIdleTimeoutMs,
            compaction: (() => { const value = compactionConfigFromEnv(); if (options.longRun) value.anchorChars = 30_000; return value; })(),
            reasoningEffort: config.reasoningEffort,
            protocol,
            tools: protocol === "native" ? toolSchemas() : undefined,
            requestApproval,
            sessionFile: headlessSession?.file,
            saveRawOutput: (content, dropped, offloadOptions) => headlessSession
                ? saveRawOutput(headlessSession.file, headlessSession.nextSeq(), content, dropped, offloadOptions)
                : undefined,
            onRetry: (attempt) => {
                appendHeadless({
                    type: "retry",
                    attempt: attempt.attempt,
                    delayMs: attempt.delayMs,
                    error: redactSensitive(attempt.error).text,
                });
                if (options.ui !== "json")
                    process.stderr.write(`[fastcode] retry ${attempt.attempt} in ${attempt.delayMs}ms: ${redactSensitive(attempt.error).text}\n`);
            },
            onRepetition: (hit) => {
                appendHeadless({
                    type: "repetition",
                    unitLength: hit.unitLength,
                    repeats: hit.repeats,
                    coveredChars: hit.coveredChars,
                    mode: hit.mode,
                    sample: redactSensitive(hit.unit).text,
                });
            },
            beforeCompaction: (checkpoint) => {
                let ledger;
                if (headlessSession?.file) {
                    try {
                        ledger = deriveContextLedger(readSession(headlessSession.file));
                    }
                    catch {
                        ledger = undefined;
                    }
                }
                appendHeadless({
                    type: "compaction_checkpoint",
                    version: 1,
                    ...checkpoint,
                    ...(ledger ? { ledger } : {}),
                    lastUserRequest: checkpoint.lastUserRequest ? redactSensitive(checkpoint.lastUserRequest).text : undefined,
                });
            },
            onToolResultsPruned: (entries) => {
                appendHeadless({
                    type: "tool_result_cleared",
                    version: 1,
                    entries,
                });
            },
            beforeRequest: (request) => {
                if (!headlessSession || !loggingEnabled())
                    return { ok: true };
                const written = appendRequestCheckpoint(headlessSession, request, appendHeadless);
                if (!written.seq)
                    return { ok: false, error: headlessSession.lastError() ?? written.error ?? "session log write failed" };
                const checkpoint = headlessSession.checkpoint?.();
                return checkpoint && !checkpoint.ok
                    ? { ok: false, error: checkpoint.error ?? "checkpoint failed" }
                    : { ok: true };
            },
            onProtocolFallback: (message) => {
                rememberToolCapability(config.providerId, config.model, "pseudo");
                if (options.ui === "json")
                    stream!.emit(redactDeep({ event: "notice", text: message }));
                else
                    process.stderr.write(`[fastcode] ${redactSensitive(message).text}\n`);
            },
            onNativeOk: () => {
                if (protocol !== "native")
                    return;
                rememberToolCapability(config.providerId, config.model, "native");
            },
        })) {
            if (event.type === "assistant_raw") {
                httpRequestCount += 1;
                appendHeadless({ type: "assistant_raw", content: event.text, ...(event.toolCalls ? { toolCalls: event.toolCalls } : {}) });
            }
            if (event.type === "tool_call")
                appendHeadless({ type: "tool_call", id: event.id, tool: event.call.tool, args: event.call, native: Boolean(event.native) });
            if (event.type === "tool_result")
                appendHeadless({ type: "tool_result", id: event.id, tool: event.call.tool, ok: event.ok, output: event.output, ...(event.rawOutput && !event.rawRef ? { rawOutput: event.rawOutput } : {}), ...(event.rawRef ? { rawRef: event.rawRef } : {}), ...(event.collection ? { collection: event.collection } : {}) });
            if (event.type === "notice")
                appendHeadless({ type: "notice", content: event.text });
            if (event.type === "usage")
                appendHeadless({ type: "usage", usage: event.usage, ...(event.envelope ? { envelope: event.envelope } : {}) });
            if (event.type === "egress_denied")
                appendHeadless({ type: "egress_denied", outlet: event.outlet, target: event.target, rule: event.rule, mode: event.mode, wouldBlock: event.wouldBlock, code: event.code, reason: event.reason });
            if (event.type === "compaction") {
                if (event.summaryFile)
                    headlessSummaries.add(event.summaryFile);
                headlessCompaction = { source: event.source, summaryRef: event.summaryFile ?? null };
                appendHeadless({ type: "compacted", source: event.source, summaryRef: event.summaryFile, ...(event.archiveFile ? { archiveRef: event.archiveFile } : {}), reason: event.reason, beforeTokens: event.beforeTokens, afterTokens: event.afterTokens, droppedMessages: event.droppedMessages, keepMessages: event.keptMessages, ...(event.firstKeptSeq !== undefined ? { firstKeptSeq: event.firstKeptSeq } : {}), ...(event.recovery ? { recovery: event.recovery } : {}) });
                if (event.reason === "anchor") {
                    const checkpoint = headlessSession?.checkpoint?.();
                    if (checkpoint && !checkpoint.ok && checkpoint.error) {
                        if (options.ui === "json")
                            stream!.emit({ event: "notice", text: `[checkpoint] failed: ${checkpoint.error}` });
                        else
                            process.stderr.write(`[fastcode] checkpoint failed: ${checkpoint.error}\n`);
                    }
                }
            }
            if (options.ui === "json") {
                if (event.type === "checkpoint") {
                    lastTurn = event.turn;
                    headlessCheckpointSeq += 1;
                    stream!.setTurn(event.turn + 1);
                }
                if (event.type === "tool_call")
                    toolCallCount += 1;
                if (event.type === "done") {
                    sawDone = true;
                    lastStopReason = event.stopReason;
                    exitCode = exitCodeForStopReason(event.stopReason);
                }
                const frame = serializeAgentEvent(event);
                if (frame) {
                    if (event.type === "checkpoint")
                        frame.last_fact_seq = headlessCheckpointSeq;
                    const frameTurn = event.type === "checkpoint" ? event.turn : event.type === "done" ? Math.max(1, lastTurn) : undefined;
                    stream!.emit(redactDeep(frame), frameTurn);
                }
            }
            else if (event.type === "assistant_text") {
                process.stdout.write(redactSensitive(event.text).text);
            }
            else if (event.type === "notice") {
                process.stderr.write(`[fastcode] ${redactSensitive(event.text).text}\n`);
            }
            else if (event.type === "error") {
                process.stderr.write(`[fastcode] error (${event.kind}): ${redactSensitive(event.message).text}${event.detail ? `\n${redactSensitive(event.detail).text}` : ""}\n`);
            }
            else if (event.type === "done") {
                sawDone = true;
                lastStopReason = event.stopReason;
                exitCode = exitCodeForStopReason(event.stopReason);
                if (event.finalText)
                    process.stdout.write(redactSensitive(event.finalText).text + "\n");
            }
            const hookEvent = hookEventFor(event);
            if (hookEvent)
                await dispatchHook(hookEvent, { taskId: headlessSession?.id, cwd: process.cwd(), providerId: config.providerId, model: config.model });
        }
        if (options.ui === "json" && sawDone) {
            const endTurn = Math.max(1, lastTurn);
            stream!.emit({ event: "summary", tool_call_count: toolCallCount, http_request_count: httpRequestCount, last_turn: endTurn, stop_reason: lastStopReason || "complete" }, endTurn);
        }
    }
    finally {
        await stopHookHost();
        process.removeListener("SIGINT", onSigint);
        process.removeListener("SIGTERM", onTerminate);
        process.removeListener("SIGHUP", onTerminate);
        headlessSession?.close({ reason: "exit", ...(headlessCompaction ? { compaction: headlessCompaction } : {}) });
        rl.close();
        const latestSummary = Array.from(headlessSummaries).at(-1);
        for (const ref of headlessSummaries) {
            if (ref !== latestSummary)
                removeSummaryFile(ref);
        }
        // Resident shells keep the event loop alive; a normal headless finish
        // must release them just like the TUI and signal paths do.
        cleanupProcesses();
    }
    if (!sawDone && exitCode === 0)
        exitCode = 3;
    process.exitCode = exitCode;
}
