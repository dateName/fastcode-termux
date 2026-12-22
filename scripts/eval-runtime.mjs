#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const TOP_KEYS = new Set(["version", "cases"]);
const CASE_KEYS = new Set(["id", "command", "cwd", "env", "repeats", "oracle", "artifacts", "required"]);
const ORACLE_KEYS = new Set(["exitCode", "stdoutContains", "stderrContains", "stdoutEquals", "fileExists"]);

function fail(message) {
    console.error("eval runtime: FAIL " + message);
    process.exit(1);
}

function validateCase(entry, id) {
    const errors = [];
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
        return ["case must be an object"];
    for (const key of Object.keys(entry)) {
        if (!CASE_KEYS.has(key))
            errors.push(`${id}: unknown case key "${key}"`);
    }
    if (typeof entry.id !== "string" || !entry.id.trim())
        errors.push("case.id must be non-empty string");
    if (!Array.isArray(entry.command) || entry.command.length === 0 || !entry.command.every((arg) => typeof arg === "string"))
        errors.push(`${id}: command must be a non-empty string array`);
    if (entry.cwd !== undefined && typeof entry.cwd !== "string")
        errors.push(`${id}: cwd must be a string`);
    if (entry.env !== undefined && (!entry.env || typeof entry.env !== "object" || Array.isArray(entry.env)))
        errors.push(`${id}: env must be an object`);
    if (entry.repeats !== undefined && (!Number.isInteger(entry.repeats) || entry.repeats < 1))
        errors.push(`${id}: repeats must be positive integer`);
    if (entry.required !== undefined && typeof entry.required !== "boolean")
        errors.push(`${id}: required must be boolean`);
    if (entry.oracle !== undefined && (!entry.oracle || typeof entry.oracle !== "object" || Array.isArray(entry.oracle)))
        errors.push(`${id}: oracle must be an object`);
    if (entry.oracle) {
        for (const key of Object.keys(entry.oracle)) {
            if (!ORACLE_KEYS.has(key))
                errors.push(`${id}: unknown oracle key "${key}"`);
        }
    }
    if (entry.artifacts !== undefined && (!Array.isArray(entry.artifacts) || !entry.artifacts.every((item) => typeof item === "string")))
        errors.push(`${id}: artifacts must be an array of paths`);
    return errors;
}

function validateManifest(manifest) {
    const errors = [];
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
        return ["manifest must be an object"];
    for (const key of Object.keys(manifest)) {
        if (!TOP_KEYS.has(key))
            errors.push(`manifest: unknown key "${key}"`);
    }
    if (manifest.version !== 1)
        errors.push("manifest.version must be 1");
    if (!Array.isArray(manifest.cases) || manifest.cases.length === 0)
        return [...errors, "manifest.cases must be a non-empty array"];
    const ids = new Set();
    manifest.cases.forEach((entry, index) => {
        const id = entry?.id ?? `cases[${index}]`;
        errors.push(...validateCase(entry, id));
        if (entry?.id) {
            if (ids.has(entry.id))
                errors.push(`${id}: duplicate case id`);
            ids.add(entry.id);
        }
    });
    return errors;
}

function discoverManifest(input) {
    const target = resolve(input);
    if (!existsSync(target))
        throw new Error(`manifest not found: ${target}`);
    const files = statSync(target).isDirectory()
        ? readdirSync(target).filter((name) => name.endsWith(".json")).sort().map((name) => join(target, name))
        : [target];
    const cases = [];
    for (const file of files) {
        const manifest = JSON.parse(readFileSync(file, "utf8"));
        const errors = validateManifest(manifest);
        if (errors.length > 0)
            throw new Error(`${file}: ${errors.join("; ")}`);
        cases.push(...manifest.cases);
    }
    return cases;
}

function checkOracle(oracle, result, cwd) {
    if (!oracle)
        return { ok: result.status === 0, reason: result.status === 0 ? "exit 0" : `exit ${result.status}` };
    if (oracle.exitCode !== undefined && result.status !== oracle.exitCode)
        return { ok: false, reason: `exit ${result.status} !== ${oracle.exitCode}` };
    if (oracle.stdoutContains !== undefined && !result.stdout.includes(oracle.stdoutContains))
        return { ok: false, reason: `stdout missing ${JSON.stringify(oracle.stdoutContains)}` };
    if (oracle.stderrContains !== undefined && !result.stderr.includes(oracle.stderrContains))
        return { ok: false, reason: `stderr missing ${JSON.stringify(oracle.stderrContains)}` };
    if (oracle.stdoutEquals !== undefined && result.stdout !== oracle.stdoutEquals)
        return { ok: false, reason: "stdout does not equal expected" };
    if (oracle.fileExists !== undefined && !existsSync(resolve(cwd, oracle.fileExists)))
        return { ok: false, reason: `missing artifact ${oracle.fileExists}` };
    return { ok: true, reason: "oracle matched" };
}

function runCase(entry, outDir, priorCase) {
    const cwd = entry.cwd ? resolve(entry.cwd) : root;
    const previousRuns = Array.isArray(priorCase?.runs) ? priorCase.runs : [];
    const runs = [];
    const caseDir = join(outDir, entry.id);
    mkdirSync(caseDir, { recursive: true });
    for (let index = 0; index < (entry.repeats ?? 1); index += 1) {
        const attempt = previousRuns.length + index + 1;
        const started = Date.now();
        const result = spawnSync(entry.command[0], entry.command.slice(1), {
            cwd,
            env: { ...process.env, ...(entry.env ?? {}) },
            encoding: "utf8",
            timeout: 120_000,
        });
        const durationMs = Date.now() - started;
        const status = result.error ? 1 : (result.status ?? 1);
        const stdout = result.stdout ?? "";
        const stderr = result.stderr ? String(result.stderr) : "";
        const stdoutFile = join(caseDir, `${attempt}.stdout.txt`);
        const stderrFile = join(caseDir, `${attempt}.stderr.txt`);
        writeFileSync(stdoutFile, stdout, "utf8");
        writeFileSync(stderrFile, stderr, "utf8");
        const oracle = checkOracle(entry.oracle, { status, stdout, stderr }, cwd);
        const missingArtifacts = (entry.artifacts ?? []).filter((artifact) => !existsSync(resolve(cwd, artifact)));
        runs.push({
            attempt,
            status,
            ok: oracle.ok && missingArtifacts.length === 0,
            reason: missingArtifacts.length > 0 ? `missing artifacts: ${missingArtifacts.join(", ")}` : oracle.reason,
            durationMs,
            stdout: stdoutFile,
            stderr: stderrFile,
            error: result.error ? String(result.error.message ?? result.error) : undefined,
        });
    }
    const passed = runs.every((run) => run.ok);
    const allRuns = [...previousRuns, ...runs];
    return {
        id: entry.id,
        required: entry.required !== false,
        repeats: allRuns.length,
        passed,
        reused: false,
        recovered: Boolean(priorCase && !priorCase.passed && passed),
        runs: allRuns,
    };
}

function aggregate(results) {
    const total = results.length;
    const passed = results.filter((result) => result.passed).length;
    const failed = results.filter((result) => !result.passed);
    const repeats = results.reduce((sum, result) => sum + result.repeats, 0);
    const durationMs = results.reduce((sum, result) => sum + result.runs.reduce((inner, run) => inner + run.durationMs, 0), 0);
    const attempts = results.reduce((sum, result) => sum + result.runs.length, 0);
    return {
        version: 1,
        generatedAt: new Date().toISOString(),
        total,
        passed,
        failed: failed.length,
        requiredFailed: failed.filter((result) => result.required).length,
        recovered: results.filter((result) => result.recovered).length,
        repeats,
        metrics: {
            attempts,
            passed,
            failed: failed.length,
            requiredFailed: failed.filter((result) => result.required).length,
            passRate: total > 0 ? passed / total : 0,
            durationMs,
        },
        cases: results,
        failureSamples: results.flatMap((result) => result.runs.filter((run) => !run.ok).map((run) => ({ caseId: result.id, ...run }))),
    };
}

function runCases(cases, outDir, priorSummary) {
    const priorById = new Map((priorSummary?.cases ?? []).map((entry) => [entry.id, entry]));
    const results = cases.map((entry) => {
        const prior = priorById.get(entry.id);
        if (prior?.passed)
            return { ...prior, reused: true, runs: prior.runs ?? [], repeats: prior.repeats ?? 0 };
        return runCase(entry, outDir, prior);
    });
    return aggregate(results);
}

function summarizeSessionLog(file) {
    const lines = readFileSync(resolve(file), "utf8").split(/\r?\n/).filter((line) => line.trim());
    const facts = [];
    let invalidLines = 0;
    for (const line of lines) {
        try {
            facts.push(JSON.parse(line));
        }
        catch {
            invalidLines += 1;
        }
    }
    let firstTs;
    let lastTs;
    let toolCalls = 0;
    let toolResults = 0;
    let toolErrors = 0;
    let checkpoints = 0;
    let compactions = 0;
    const usage = {
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        cacheCreationInputTokens: 0,
        reasoningTokens: 0,
        costUsd: 0,
        costUnknownRequests: 0,
        cacheHitRate: null,
        cacheMissReason: null,
    };
    let latestCheckpoint;
    let previousCheckpoint;
    let latestUsage;
    const toolNames = new Map();
    for (const fact of facts) {
        const ts = Number(fact?.ts);
        if (Number.isFinite(ts)) {
            if (firstTs === undefined || ts < firstTs)
                firstTs = ts;
            if (lastTs === undefined || ts > lastTs)
                lastTs = ts;
        }
        if (fact?.type === "tool_call") {
            toolCalls += 1;
            const name = String(fact.tool ?? "unknown");
            toolNames.set(name, (toolNames.get(name) ?? 0) + 1);
        }
        else if (fact?.type === "tool_result") {
            toolResults += 1;
            if (fact.ok === false)
                toolErrors += 1;
        }
        else if (fact?.type === "checkpoint")
            checkpoints += 1;
        else if (fact?.type === "compacted")
            compactions += 1;
        else if (fact?.type === "request_checkpoint" && fact.version === 2 && fact.mode === "compact") {
            previousCheckpoint = latestCheckpoint;
            latestCheckpoint = fact;
        }
        else if (fact?.type === "usage" && fact.usage) {
            latestUsage = fact.usage;
            usage.inputTokens += Number(fact.usage.inputTokens ?? 0) || 0;
            usage.outputTokens += Number(fact.usage.outputTokens ?? 0) || 0;
            usage.cachedInputTokens += Number(fact.usage.cachedInputTokens ?? 0) || 0;
            usage.cacheCreationInputTokens += Number(fact.usage.cacheCreationInputTokens ?? 0) || 0;
            usage.reasoningTokens += Number(fact.usage.reasoningTokens ?? 0) || 0;
            const cost = Number(fact.usage.costUsd);
            if (Number.isFinite(cost) && fact.usage.costUsd !== undefined)
                usage.costUsd += cost;
            if (fact.usage.costUnknown === true || (fact.usage.costUsd === undefined && (fact.usage.inputTokens !== undefined || fact.usage.outputTokens !== undefined)))
                usage.costUnknownRequests += 1;
        }
    }
    usage.cacheHitRate = usage.inputTokens > 0 ? usage.cachedInputTokens / usage.inputTokens : null;
    if (latestUsage) {
        const cached = Number(latestUsage.cachedInputTokens);
        if (latestUsage.cachedInputTokens === undefined)
            usage.cacheMissReason = "cache_not_reported";
        else if (cached === 0) {
            if (!previousCheckpoint || !latestCheckpoint)
                usage.cacheMissReason = "first_request_or_no_checkpoint";
            else if (previousCheckpoint.systemHash !== latestCheckpoint.systemHash)
                usage.cacheMissReason = "system_changed";
            else if (JSON.stringify(previousCheckpoint.toolNames ?? []) !== JSON.stringify(latestCheckpoint.toolNames ?? []))
                usage.cacheMissReason = "tools_changed";
            else {
                const previousCount = Number(previousCheckpoint.messageCount);
                const latestCount = Number(latestCheckpoint.messageCount);
                usage.cacheMissReason = Number.isFinite(previousCount) && Number.isFinite(latestCount) &&
                    (latestCount < previousCount || (latestCount === previousCount && previousCheckpoint.historyHash !== latestCheckpoint.historyHash))
                    ? "history_rewritten"
                    : "prefix_stable_cache_miss";
            }
        }
    }
    return {
        version: 1,
        sessionFile: resolve(file),
        metrics: {
            facts: facts.length,
            invalidLines,
            toolCalls,
            toolResults,
            toolErrors,
            checkpoints,
            compactions,
            durationMs: firstTs !== undefined && lastTs !== undefined ? Math.max(0, lastTs - firstTs) : 0,
            usage,
        },
        tools: Object.fromEntries(Array.from(toolNames).sort(([a], [b]) => a.localeCompare(b))),
    };
}

function selfTest() {
    const temp = mkdtempSync(join(tmpdir(), "fastcode-eval-"));
    try {
        const out = join(temp, "out");
        const manifestFile = join(temp, "manifest.json");
        const manifest = {
            version: 1,
            cases: [
                { id: "ok", command: [process.execPath, "-e", "console.log('eval-ok')"], repeats: 2, oracle: { stdoutContains: "eval-ok" } },
                { id: "bad", command: [process.execPath, "-e", "process.exit(3)"], oracle: { exitCode: 0 }, required: true },
            ],
        };
        writeFileSync(manifestFile, JSON.stringify(manifest), "utf8");
        const cases = discoverManifest(manifestFile);
        const summary = runCases(cases, out);
        if (summary.total !== 2 || summary.passed !== 1 || summary.failed !== 1 || summary.requiredFailed !== 1)
            throw new Error("self-test aggregate mismatch: " + JSON.stringify(summary));
        if (summary.metrics.attempts !== 3 || summary.failureSamples.length !== 1 || !existsSync(summary.cases[0].runs[0].stdout))
            throw new Error("self-test artifacts/metrics/failure samples missing");
        const fixedManifest = {
            version: 1,
            cases: [
                manifest.cases[0],
                { id: "bad", command: [process.execPath, "-e", "process.exit(0)"], oracle: { exitCode: 0 }, required: true },
            ],
        };
        const resumed = runCases(fixedManifest.cases, out, summary);
        if (!resumed.cases[0].reused || !resumed.cases[1].recovered || resumed.cases[1].runs.length !== 2 ||
            resumed.metrics.attempts !== 4 || resumed.failed !== 0)
            throw new Error("self-test resume/recovery mismatch: " + JSON.stringify(resumed));
        writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2), "utf8");
        const badKeys = validateManifest({ version: 1, cases: [{ id: "x", command: ["node"], extra: true }] });
        if (badKeys.length === 0)
            throw new Error("self-test unknown key was accepted");
        const sessionFile = join(temp, "session.jsonl");
        writeFileSync(sessionFile, [
            { ts: 1000, seq: 1, type: "session_start" },
            { ts: 1100, seq: 2, type: "user", content: "hi" },
            { ts: 1200, seq: 3, type: "tool_call", id: "t1", tool: "read_file" },
            { ts: 1300, seq: 4, type: "tool_result", id: "t1", tool: "read_file", ok: false },
            { ts: 1400, seq: 5, type: "checkpoint", turn: 1 },
            { ts: 1500, seq: 6, type: "usage", usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 4, costUsd: 0.01 } },
            { ts: 1600, seq: 7, type: "usage", usage: { inputTokens: 20, outputTokens: 5, cachedInputTokens: 0, costUnknown: true } },
        ].map((fact) => JSON.stringify(fact)).join("\n") + "\n", "utf8");
        const sessionSummary = summarizeSessionLog(sessionFile);
        if (sessionSummary.metrics.toolCalls !== 1 || sessionSummary.metrics.toolErrors !== 1 ||
            sessionSummary.metrics.checkpoints !== 1 || sessionSummary.metrics.usage.inputTokens !== 30 ||
            sessionSummary.metrics.usage.cachedInputTokens !== 4 ||
            sessionSummary.metrics.usage.costUnknownRequests !== 1 ||
            sessionSummary.tools.read_file !== 1)
            throw new Error("self-test session summary mismatch: " + JSON.stringify(sessionSummary));
        console.log("eval runtime: self-test PASS");
    }
    finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

const args = process.argv.slice(2);
if (args.includes("--self-test"))
    selfTest();

const sessionArg = args.find((arg) => arg.startsWith("--session-log="));
if (sessionArg) {
    const summary = summarizeSessionLog(sessionArg.slice("--session-log=".length));
    const text = JSON.stringify(summary, null, 2);
    const outArg = args.find((arg) => arg.startsWith("--out="));
    if (outArg) {
        const outFile = resolve(outArg.slice("--out=".length));
        mkdirSync(dirname(outFile), { recursive: true });
        writeFileSync(outFile, text + "\n", "utf8");
        console.log(`eval runtime: wrote ${outFile}`);
    }
    else {
        console.log(text);
    }
    process.exit(0);
}
const manifestArg = args.find((arg) => arg.startsWith("--manifest="));
const outArg = args.find((arg) => arg.startsWith("--out="));
const resumeArg = args.find((arg) => arg.startsWith("--resume="));
if (!manifestArg) {
    if (!args.includes("--self-test"))
        fail("usage: node scripts/eval-runtime.mjs --manifest=<file|dir> [--out=<dir>] [--resume=<summary.json>] | --self-test");
    process.exit(0);
}
const cases = discoverManifest(manifestArg.slice("--manifest=".length));
const outDir = outArg ? resolve(outArg.slice("--out=".length)) : join(root, "eval-out");
mkdirSync(outDir, { recursive: true });
const priorSummary = resumeArg ? JSON.parse(readFileSync(resolve(resumeArg.slice("--resume=".length)), "utf8")) : undefined;
const summary = runCases(cases, outDir, priorSummary);
writeFileSync(join(outDir, "summary.json"), JSON.stringify(summary, null, 2), "utf8");
if (summary.requiredFailed > 0)
    fail(`${summary.requiredFailed} required case(s) failed; see ${join(outDir, "summary.json")}`);
console.log(`eval runtime: PASS (${summary.passed}/${summary.total} cases, ${summary.metrics.attempts} attempts, ${summary.recovered} recovered, ${summary.metrics.durationMs}ms)`);
