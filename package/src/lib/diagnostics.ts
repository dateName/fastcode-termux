/**
 * Environment diagnostics for mobile / Termux troubleshooting.
 *
 * `fastcode doctor` prints the values below so a broken mobile install can be
 * diagnosed without opening the TUI: Node version, Termux detection, whether
 * stdout is a real terminal, the config root, and which provider keys exist.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { totalmem, freemem, tmpdir as osTmpdir } from "node:os";
import { join } from "node:path";
import { detectPlatform, platformLabel } from "./platform.js";
import { readPackageMeta } from "./pkg.js";
import { shouldUseStableTerminalUi } from "./uiMode.js";
import { getPaths } from "../config/paths.js";
import { configCacheStatus, loadConfig, resolveApiKey, resolveProviderKey } from "../config/store.js";
import { debugEnabled } from "./debug.js";
import { PROVIDERS } from "../providers/index.js";
import { CATALOG_PROVIDERS } from "../providers/catalog.js";
import { listInstalledSkills, resolveRegistry } from "../skills/manager.js";
import { listInstalledPlugins } from "../plugins/manager.js";
import { findUnclosedSessions, fsyncMode, loggingEnabled, listSessions, readSession, sessionCacheLimitBytes } from "../session/log.js";
import { summarizeUsageFacts } from "../session/usage-report.js";
import { isTrusted } from "../config/trust.js";
import { DEFAULT_DENY_PATTERNS, loopExemptTools } from "../agent/guards.js";
import { toolMessageLimit, toolOutputLimit } from "../agent/limits.js";
import { DEFAULT_LOOP_DETECTION, loopDetectionFromEnv, shellDefaultTimeoutMs } from "../agent/guard-config.js";
import { repetitionGuardOptionsFromEnv } from "../agent/repetition-guard.js";
import { grepMaxBytes, readManyMaxBytes, readMaxBytes, readScanMaxBytes } from "../agent/tools/readers.js";
import { atomicFile } from "./atomic-file.js";
import { normalizeEgressConfig } from "../agent/policy/egress.js";
import { compactionConfigFromEnv, heapExceeded } from "../agent/compaction.js";
import { contextBudgetConfigFromEnv } from "../agent/context-budget.js";
import { requestCheckpointModeFromEnv } from "../session/request-checkpoint.js";
import { SHELL_OUTPUT_LIMIT, shellPoolStats } from "../agent/shell-session.js";
import { persistedToolCapability, resolveToolProtocol, runtimeToolCapability } from "../agent/protocol-mode.js";
import { MODEL_META_UPDATED, getModelMeta, modelMetaOverridePath, modelMetaSource } from "./model-meta.js";
import { getLocale } from "../i18n/index.js";
const NODE_REQUIRED = "18.17";
function readVersion() {
    return readPackageMeta().version;
}
function nodeIsSupported() {
    const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
    const [reqMajor = 0, reqMinor = 0] = NODE_REQUIRED.split(".").map(Number);
    return major > reqMajor || (major === reqMajor && minor >= reqMinor);
}
function latestUsageSummary() {
    const latest = listSessions()[0];
    if (!latest)
        return null;
    try {
        return summarizeUsageFacts(readSession(latest.file));
    }
    catch {
        return null;
    }
}

/** Largest run of identical consecutive tool_call facts in the latest session. */
function latestRepeatStats() {
    const latest = listSessions()[0];
    if (!latest)
        return null;
    try {
        let previous = "";
        let run = 0;
        let best = { session: latest.id, tool: "", count: 0 };
        for (const line of readFileSync(latest.file, "utf8").split(/\r?\n/)) {
            if (!line.trim())
                continue;
            let fact;
            try {
                fact = JSON.parse(line);
            }
            catch {
                continue;
            }
            if (fact?.type !== "tool_call")
                continue;
            const key = String(fact.tool ?? "") + "\u0000" + JSON.stringify(fact.args ?? {});
            run = key === previous ? run + 1 : 1;
            previous = key;
            if (run > best.count)
                best = { session: latest.id, tool: String(fact.tool ?? "?"), count: run };
        }
        return best;
    }
    catch {
        return null;
    }
}
export function collectDiagnostics() {
    const config = loadConfig();
    const egress = normalizeEgressConfig(config.egress);
    let paths;
    try {
        paths = getPaths();
    }
    catch {
        paths = undefined;
    }
    const provider = PROVIDERS.find((p) => p.id === config.providerId);
    const keyLookup = provider && provider.authEnv.length > 0
        ? resolveApiKey(provider.id, config.model, provider.authEnv)
        : { status: "ok" as const };
    const keyPresent = Boolean(provider) && (provider.authEnv.length === 0 || keyLookup.status === "ok");
    let skillsInstalled = 0;
    let pluginsInstalled = 0;
    try {
        skillsInstalled = listInstalledSkills().length;
    }
    catch {
        // A broken skills dir must not break the whole report.
    }
    try {
        pluginsInstalled = listInstalledPlugins().length;
    }
    catch {
        // Same for plugins.
    }
    const platform = detectPlatform();
    const compaction = compactionConfigFromEnv();
    const contextBudget = contextBudgetConfigFromEnv();
    const shells = shellPoolStats();
    const recentRepeats = latestRepeatStats();
    const usageSummary = latestUsageSummary();
    let authMode = "missing";
    try {
        if (paths?.auth && existsSync(paths.auth))
            authMode = (statSync(paths.auth).mode & 0o777).toString(8).padStart(4, "0");
    }
    catch {
        authMode = "unreadable";
    }
    return {
        version: readVersion(),
        node: process.version,
        nodeRequired: NODE_REQUIRED,
        nodeOk: nodeIsSupported(),
        platform,
        platformLabel: platformLabel(),
        termux: platform === "termux",
        termuxVersion: process.env["TERMUX_VERSION"] ?? null,
        stableUi: shouldUseStableTerminalUi(),
        language: getLocale(),
        tty: Boolean(process.stdout.isTTY),
        configRoot: paths?.root,
        configFile: paths?.config,
        authFile: paths?.auth,
        authMode,
        tmpdir: process.env["TMPDIR"] || osTmpdir(),
        memTotalMb: totalmem() / 1024 / 1024,
        memFreeMb: freemem() / 1024 / 1024,
        providerId: config.providerId,
        model: config.model,
        keyPresent,
        keyStatus: provider ? keyLookup.status : "missing",
        keyEnv: provider?.authEnv?.[0],
        skillsInstalled,
        skillsRegistry: resolveRegistry(process.env["FASTCODE_SKILLS_REGISTRY"], config.skillsRegistry),
        debug: debugEnabled(),
        hooks: ["1", "true", "yes", "on"].includes((process.env["FASTCODE_HOOKS"] ?? "").trim().toLowerCase()),
        configCache: configCacheStatus().cached,
        pluginsInstalled,
        enabledSkills: (config.enabledSkills ?? []).length,
        enabledPlugins: (config.enabledPlugins ?? []).length,
        sessionLogEnabled: loggingEnabled(),
        sessionCacheMb: Math.round(sessionCacheLimitBytes() / (1024 * 1024)),
        sessionFsync: fsyncMode(),
        unclosedSessions: findUnclosedSessions().length,
        sessionsDir: paths?.sessions,
        sessionsCount: listSessions().length,
        sessionsBytes: listSessions().reduce((sum, entry) => sum + entry.bytes, 0),
        recentRepeatSession: recentRepeats?.session ?? null,
        recentRepeatTool: recentRepeats?.tool || null,
        recentRepeatCount: recentRepeats?.count ?? 0,
        usageSummary,
        trustFile: paths?.trust,
        trusted: isTrusted(process.cwd()),
        shellDenyPatterns: DEFAULT_DENY_PATTERNS.length,
        allowDangerous: ["1", "true", "yes", "on"].includes((process.env["FASTCODE_ALLOW_DANGEROUS"] ?? "").trim().toLowerCase()),
        toolOutputLimit: toolOutputLimit(),
        toolMessageLimit: toolMessageLimit(),
        toolResultTokenLimit: contextBudget.toolResultTokenLimit,
        toolResultPreviewLines: contextBudget.previewHeadLines,
        toolResultPreviewTailLines: contextBudget.previewTailLines,
        toolResultPreviewLineChars: contextBudget.previewLineChars,
        requestCheckpointMode: requestCheckpointModeFromEnv(),
        readMaxBytes: readMaxBytes(),
        readScanMaxBytes: readScanMaxBytes(),
        readManyMaxBytes: readManyMaxBytes(),
        grepMaxBytes: grepMaxBytes(),
        shellOutputLimit: SHELL_OUTPUT_LIMIT,
        egress: {
            enabled: egress.enabled,
            mode: egress.mode,
            maxScanBytes: egress.maxScanBytes,
            denyPaths: egress.denyPaths.length,
            denyGlobs: egress.denyGlobs.length,
            denyContentMarkers: egress.denyContentMarkers.length,
            scanToolOutput: egress.scanToolOutput,
        },
        tokenBudget: positiveEnv("FASTCODE_TOKEN_BUDGET"),
        costBudgetUsd: positiveEnv("FASTCODE_COST_BUDGET_USD"),
        compactionEnabled: compaction.enabled,
        compactionRatio: compaction.localThresholdRatio,
        compactionReserveTokens: compaction.reserveTokens,
        compactionMinReclaimTokens: compaction.minReclaimTokens,
        compactionFailureLimit: compaction.maxConsecutiveCompactionFailures,
        compactionKeepTurns: compaction.keepTurns,
        compactionSummaryTokens: compaction.maxSummaryTokens,
        compactionHeapMb: compaction.heapLimitMb,
        compactionHeapUsedMb: process.memoryUsage().heapUsed / 1024 / 1024,
        compactionForced: heapExceeded(compaction),
        serverCompactionAware: compaction.serverCompactionAware,
        longRun: ["1", "true", "yes", "on"].includes((process.env["FASTCODE_LONG_RUN"] ?? "").trim().toLowerCase()),
        anchorChars: compaction.anchorChars,
        shellActive: shells.active,
        shellPool: shells.pool,
        shellPoolMax: shells.maxPool,
        shellSpawns: shells.spawns,
        shellMaxSpawn: shells.maxSpawnPerTurn,
        requestIdleMs: Number(config.requestIdleTimeoutMs) > 0 ? Number(config.requestIdleTimeoutMs) : 60_000,
        sseIdleMs: positiveEnv("FASTCODE_SSE_IDLE_MS") || 25_000,
        customAuthHeader: (process.env["FASTCODE_AUTH_HEADER"] ?? "").trim() || null,
        customAuthPrefix: process.env["FASTCODE_AUTH_PREFIX"] !== undefined,
        customAuthExtraHeaders: Boolean((process.env["FASTCODE_EXTRA_HEADERS"] ?? "").trim()),
        toolProtocol: resolveToolProtocol(config, config.providerId, config.model),
        stdioBackend: process.env["FASTCODE_STDIO_COMMAND"] ? "configured" : "off",
        checkCommand: config.checkCommand || "off",
        checkTimeoutMs: Number(config.checkTimeoutMs) > 0 ? Number(config.checkTimeoutMs) : 15_000,
        checkFiles: process.env["FASTCODE_CHECK_FILES"] ?? "",
        checkMode: process.env["FASTCODE_CHECK_MODE"] ?? "",
        worktreesRoot: process.env["FASTCODE_WORKTREES_ROOT"] ?? join(paths?.root ?? getPaths().root, "worktrees"),
        atomicBackups: Array.from(new Set([
            ...atomicFile.backups(process.cwd()),
            ...atomicFile.backups(paths?.root ?? getPaths().root),
        ])),
        toolProtocolMode: (process.env["FASTCODE_TOOL_PROTOCOL"] ?? "auto").trim().toLowerCase(),
        toolCapability: runtimeToolCapability(config.providerId, config.model) ?? "unknown",
        persistedToolCapability: persistedToolCapability(config, config.providerId, config.model),
        loopExempt: Array.from(loopExemptTools()),
        loopDetection: loopDetectionFromEnv(),
        loopDetectionDefaults: DEFAULT_LOOP_DETECTION,
        repetitionGuard: repetitionGuardOptionsFromEnv(),
        shellTimeoutMs: shellDefaultTimeoutMs(),
        modelMetaFile: modelMetaOverridePath(),
        modelMeta: getModelMeta(config.providerId, config.model),
        modelMetaSource: modelMetaSource(config.providerId, config.model),
        modelMetaUpdated: MODEL_META_UPDATED,
        providers: PROVIDERS.map((p) => ({
            id: p.id,
            label: p.label,
            env: p.authEnv,
            keyPresent: p.authEnv.length === 0 || Boolean(resolveProviderKey(p.id, p.authEnv).key),
        })),
        providerCount: PROVIDERS.length,
        catalogCount: CATALOG_PROVIDERS.length,
    };
}
function positiveEnv(name) {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value > 0 ? value : 0;
}
export function formatDiagnostics(info) {
    const lines = [];
    lines.push(`FastCode ${info.version} — environment check`);
    lines.push("");
    lines.push(`  node          ${info.node}  (needs >= ${info.nodeRequired})  [${info.nodeOk ? "ok" : "TOO OLD"}]`);
    lines.push(`  platform      ${info.platformLabel}${info.termux ? " (Termux)" : ""}`);
    lines.push(`  terminal      ${info.tty ? "interactive TTY" : "NOT a TTY — the TUI needs a real terminal"}`);
    lines.push(`  stable UI     ${info.stableUi ? "on (anti-flicker)" : "off"}`);
    lines.push(`  language      ${info.language}${process.env["FASTCODE_LANG"] ? " (FASTCODE_LANG)" : ""}`);
    lines.push("  config root   " + (info.configRoot ?? "(unavailable)"));
    lines.push("  config file   " + (info.configFile ?? "(unavailable)"));
    lines.push("  keys file     " + (info.authFile ?? "(unavailable)") + "   mode " + info.authMode + (info.authMode !== "missing" && info.authMode !== "0600" ? "  [WARN: expected 0600]" : ""));
    lines.push("  tmpdir        " + info.tmpdir + (info.termux && !String(info.tmpdir).startsWith("/data/data/com.termux") ? "  [WARN: use $PREFIX/tmp]" : ""));
    lines.push("  memory        " + info.memFreeMb.toFixed(0) + "MB free / " + info.memTotalMb.toFixed(0) + "MB total");
    lines.push("  trusted cwd   " + (info.trusted ? "yes" : "NO - agent tools ask first or stay off") + "   (" + (info.trustFile ?? "?") + ")");
    lines.push("  session log   " + (info.sessionLogEnabled ? "on" : "off") + "   cache cap " + info.sessionCacheMb + "MB, " + info.sessionsCount + " file(s), " + (info.sessionsBytes / 1024 / 1024).toFixed(2) + "MB used");
    lines.push("  session fsync " + info.sessionFsync + "   unclosed " + info.unclosedSessions + "   " + (info.sessionsDir ?? "(unavailable)"));
    lines.push("  repeats       " + (info.recentRepeatSession
        ? (info.recentRepeatCount > 1
            ? `latest session ran ${info.recentRepeatTool} ×${info.recentRepeatCount} consecutively (${info.recentRepeatSession})`
            : `none in the latest session (${info.recentRepeatSession})`)
        : "no session log yet"));
    lines.push("  shell guard   " + info.shellDenyPatterns + " legacy soft patterns" + (info.allowDangerous ? "   [FASTCODE_ALLOW_DANGEROUS is ON]" : ""));
    lines.push(`  guard config  loop window ${info.loopDetection.window} · read-only ${info.loopDetection.readOnlyThreshold} · side-effect ${info.loopDetection.sideEffectThreshold} · exempt ${info.loopDetection.exemptReadOnly ? "on" : "off"} · shell timeout ${info.shellTimeoutMs}ms · repetition ${info.repetitionGuard.mode} (${info.repetitionGuard.minRepeats}×/${info.repetitionGuard.minCoveredChars} chars)`);
    lines.push("  tool output   " + info.toolOutputLimit + " chars max (streaming cap) · " + info.toolMessageLimit + " chars per tool message");
    lines.push(`  context budget tool result > ${info.toolResultTokenLimit} tokens offloads to rawRef (preview ${info.toolResultPreviewLines}+${info.toolResultPreviewTailLines} lines × ${info.toolResultPreviewLineChars} chars) · checkpoint ${info.requestCheckpointMode}`);
    lines.push(`  read limits   read ${info.readMaxBytes}B · scan ${info.readScanMaxBytes}B · read_many ${info.readManyMaxBytes}B · grep ${info.grepMaxBytes}B · shell ${info.shellOutputLimit}B`);
    lines.push(`  egress        ${info.egress.enabled ? "enforce" : "audit-only"} · mode ${info.egress.mode} · scan ${info.egress.maxScanBytes}B · paths ${info.egress.denyPaths} · globs ${info.egress.denyGlobs} · markers ${info.egress.denyContentMarkers}`);
    lines.push(`  budgets       ${info.tokenBudget > 0 ? "tokens ≤ " + info.tokenBudget : "token budget off"} · ${info.costBudgetUsd > 0 ? "$" + info.costBudgetUsd : "cost budget off"}`);
    lines.push(`  compaction    ${info.compactionEnabled ? "on" : "off"} · ${Math.round(info.compactionRatio * 100)}% · reserve ${info.compactionReserveTokens} tok · min reclaim ${info.compactionMinReclaimTokens} tok · failure limit ${info.compactionFailureLimit} · keep ${info.compactionKeepTurns} turns · summary ${info.compactionSummaryTokens} tok · anchor ${info.anchorChars} chars · heap ${info.compactionHeapUsedMb.toFixed(1)}/${info.compactionHeapMb}MB${info.compactionForced ? " [FORCED]" : ""}${info.serverCompactionAware ? " · server-aware" : ""}`);
    lines.push(`  shell pool    ${info.shellActive} active · ${info.shellPool}/${info.shellPoolMax} resident · ${info.shellSpawns} spawns · cap ${info.shellMaxSpawn}/turn`);
    lines.push(`  loop exempt   ${info.loopExempt.length > 0 ? info.loopExempt.join(", ") : "(none)"}`);
    lines.push(`  model meta    ctx ${info.modelMeta.contextWindow} · ~${info.modelMeta.charsPerToken} chars/token · ${info.modelMeta.supportsTools ? "tools" : "no tools"} · ${info.modelMetaFile}`);
    lines.push(`  model price   ${info.modelMeta.pricing ? `$${info.modelMeta.pricing.inputUsdPerM ?? 0}/$${info.modelMeta.pricing.outputUsdPerM ?? 0} per 1M tokens` : "pricing unknown"} · source ${info.modelMetaSource} · updated ${info.modelMetaUpdated}`);
    if (info.usageSummary) {
        const usage = info.usageSummary;
        const hit = usage.cacheHitRate === null ? "n/a" : `${(usage.cacheHitRate * 100).toFixed(1)}%`;
        lines.push(`  usage cache   req ${usage.requests} · in ${usage.inputTokens} / out ${usage.outputTokens} · cached ${usage.cachedInputTokens} (${hit}) · cacheWrite ${usage.cacheCreationInputTokens} · reasoning ${usage.reasoningTokens} · cost unknown req ${usage.costUnknownRequests}${usage.cacheMissReason ? ` · last miss ${usage.cacheMissReason}` : ""}`);
    }
    lines.push(`  sse timeout   ${info.requestIdleMs}ms request idle (config) · ${info.sseIdleMs}ms env fallback`);
    lines.push(`  tool protocol ${info.toolProtocol} (${info.toolProtocolMode}) · runtime ${info.toolCapability}${info.persistedToolCapability ? ` · persisted ${info.persistedToolCapability} (ignored in auto)` : ""}`);
    lines.push(`  provider      ${info.providerId} · model ${info.model}`);
    lines.push(`  stdio backend ${info.stdioBackend}${info.stdioBackend === "configured" ? " (FASTCODE_STDIO_COMMAND)" : ""}`);
    lines.push(`  post-write    ${info.checkCommand === "off" ? "off" : `${info.checkCommand} (${info.checkTimeoutMs}ms)`}`);
    lines.push(`  check env     FILES=${info.checkFiles ? "set" : "off"} · MODE=${info.checkMode || "off"}`);
    lines.push(`  worktrees     ${info.worktreesRoot}`);
    if (info.atomicBackups.length > 0)
        lines.push(`  backups       ${info.atomicBackups.length} residual atomic backup(s): ${info.atomicBackups.join(", ")}`);
    if (info.customAuthHeader || info.customAuthPrefix || info.customAuthExtraHeaders) {
        lines.push(`  custom auth   header ${info.customAuthHeader ?? "authorization"}` +
            `${info.customAuthPrefix ? " · prefix set" : ""}${info.customAuthExtraHeaders ? " · extra headers set" : ""}`);
    }
    lines.push(`  provider list ${info.providerCount} total (${info.catalogCount} catalog)`);
    lines.push(`  config cache  ${info.configCache ? "warm" : "cold"} · debug ${info.debug ? "on" : "off"} · hooks ${info.hooks ? "on (FASTCODE_HOOKS)" : "off"}`);
    let apiKeyStatus;
    if (info.keyPresent)
        apiKeyStatus = "present";
    else if (info.keyStatus === "unbound")
        apiKeyStatus = `UNBOUND — a stored ${info.providerId} key isn't tied to a model; re-bind with /login ${info.providerId} ${info.model} <key>`;
    else
        apiKeyStatus = `MISSING — set ${info.keyEnv ?? "the provider env var"} or /login ${info.providerId} ${info.model} <key>`;
    lines.push(`  api key       ${apiKeyStatus}`);
    lines.push(`  skills        ${info.skillsInstalled} installed, ${info.enabledSkills} enabled (${info.skillsRegistry || "no registry configured"})`);
    lines.push(`  plugins       ${info.pluginsInstalled} installed, ${info.enabledPlugins} enabled`);
    lines.push("");
    lines.push("  provider keys:");
    for (const p of info.providers) {
        lines.push(`    ${p.keyPresent ? "●" : "○"} ${p.id.padEnd(12)} ${p.env.join(" / ") || "(no key needed)"}`);
    }
    if (info.termux) {
        lines.push("");
        lines.push("  Termux tips:");
        lines.push("    - pkg install nodejs git");
        lines.push("    - keep the session alive with: termux-wake-lock");
        lines.push("    - add an extra-keys row for Esc/Ctrl in ~/.termux/termux.properties");
        lines.push("    - long tasks: export TMPDIR=$PREFIX/tmp and use termux-wake-lock");
        lines.push(`    - Android 12+ caps phantom processes (~32); background shells are pooled (${info.shellPool} resident, cap ${info.shellMaxSpawn}/turn)`);
    }
    return lines.join("\n");
}
