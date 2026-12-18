import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";

const home = await mkdtemp(join(tmpdir(), "fastcode-cli-"));
process.env.FASTCODE_HOME = home;
process.env.FASTCODE_TRUST_ALL = "1";

const cli = fileURLToPath(new URL("../package/dist/cli.js", import.meta.url));
const { createSessionLog, listSessions } = await import("../package/dist/session/log.js");
const { chooseSession, compareVersions, displayWidth, renderedRows } = await import("../package/dist/cli-main.js");
const { threadsCommand } = await import("../package/dist/commands/threads.js");
const { setShellPoolSize, shellPoolSize } = await import("../package/dist/agent/shell-session.js");
const { ctrlCConfirmDecision } = await import("../package/dist/app.js");

function run(args) {
    return spawnSync(process.execPath, [cli, ...args], {
        cwd: home,
        encoding: "utf8",
        env: { ...process.env, FASTCODE_HOME: home, FASTCODE_TRUST_ALL: "1" },
        timeout: 15_000,
    });
}

function runAsync(args, extraEnv = {}) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, ...args], {
            cwd: home,
            env: { ...process.env, FASTCODE_HOME: home, FASTCODE_TRUST_ALL: "1", ...extraEnv },
            stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk) => { out += chunk; });
        child.stderr.on("data", (chunk) => { err += chunk; });
        child.on("exit", (code) => resolve({ code, out, err }));
    });
}

for (let i = 1; i <= 3; i += 1) {
    const log = createSessionLog({ providerId: "deepseek", model: "deepseek-chat", cwd: home });
    log.append({ type: "user", content: "hello-" + i });
    log.append({ type: "assistant_raw", content: "A".repeat(3000) + "-" + i });
    log.close();
}

const sessions = listSessions();
const id = sessions[0].id;

after(async () => {
    await rm(home, { recursive: true, force: true });
});

test("X1 sessions --limit", () => {
    const out = run(["sessions", "--limit", "2"]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal((out.stdout.match(/msgs/g) ?? []).length, 2);
    assert.match(out.stdout, /1 more/);
});

test("X1 sessions --all", () => {
    const out = run(["sessions", "--all"]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal((out.stdout.match(/msgs/g) ?? []).length, 3);
});

test("X1 sessions show --full", () => {
    const out = run(["sessions", "show", id, "--full"]);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(out.stdout.includes("A".repeat(3000)));
});

test("X1 sessions show --max-chars", () => {
    const out = run(["sessions", "show", id, "--max-chars", "10"]);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(out.stdout.includes("..."));
    assert.ok(!out.stdout.includes("A".repeat(3000)));
});

test("B19 sessions show latest resolves the latest session", () => {
    const out = run(["sessions", "show", "latest"]);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /hello-/);
    assert.doesNotMatch(out.stderr, /No such session: latest/);
});

test("B21 config export with no source files fails without writing", () => {
    const file = join(home, "empty-backup.json");
    const out = run(["config", "export", "--out", file]);
    assert.notEqual(out.status, 0);
    assert.equal(existsSync(file), false);
    assert.match(out.stderr, /No exportable config found/);
});

test("X1 config export --out", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({ providerId: "deepseek", model: "deepseek-chat" }), "utf8");
    const file = join(home, "backup.json");
    const out = run(["config", "export", "--out", file]);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(existsSync(file), true);
    const text = await readFile(file, "utf8");
    assert.doesNotThrow(() => JSON.parse(text));
});

test("X1 config export --with-keys", () => {
    const out = run(["config", "export", "--with-keys"]);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stderr, /export contains API keys/);
});

test("X1a doctor backup hint is real", () => {
    const out = run(["doctor", "--backup-check"]);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /config\/trust/);
    assert.match(out.stdout, /auth keys need \/login/);
});

test("X1 unknown flag fails before TUI", () => {
    const out = run(["--nope"]);
    assert.notEqual(out.status, 0);
    assert.match(out.stderr, /Unknown flag/);
    assert.ok(!out.stderr.includes("TUI requires a TTY"));
});

test("X1b --force before/after spec", () => {
    const before = run(["skills", "install", "--force", "foo"]);
    const after = run(["skills", "install", "foo", "--force"]);
    assert.equal(before.status, 1);
    assert.equal(after.status, 1);
    assert.match(before.stderr, /No skills registry configured/);
    assert.match(after.stderr, /No skills registry configured/);
});

const pickerSessions = [
    { id: "会话一-very-long-session-id", messages: 1, modified: "2026-11-26", model: "deepseek::flash", cwd: "/中文/路径" },
    { id: "session-b-emoji-😀", messages: 2, modified: "2026-11-26", model: "deepseek::flash", cwd: "/b" },
    { id: "session-c", messages: 3, modified: "2026-11-26", model: "deepseek::flash", cwd: "/c" },
];

function pickerIo(columns, rows) {
    const input = new EventEmitter();
    input.isTTY = true;
    input.isRaw = false;
    input.setRawMode = () => {};
    input.resume = () => {};
    input.pause = () => {};
    input.setEncoding = () => {};
    const state = { output: "", columns, rows };
    const stdout = {
        isTTY: true,
        get columns() { return state.columns; },
        get rows() { return state.rows; },
        write: (text) => { state.output += text; return true; },
    };
    return { input, stdout, state };
}

function lastFrame(text) {
    const marker = "\r\x1b[0J";
    const index = text.lastIndexOf(marker);
    let body = text.slice(index + marker.length);
    body = body.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "");
    body = body.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "");
    const lines = body.split("\n");
    if (lines.at(-1) === "")
        lines.pop();
    return lines;
}

function lastCursorUp(text) {
    const matches = [...text.matchAll(/\r\x1b\[(\d+)A/g)];
    return matches.length ? Number(matches.at(-1)[1]) : -1;
}

async function pickWithSize(columns, rows, resize) {
    const { input, stdout, state } = pickerIo(columns, rows);
    const result = chooseSession(pickerSessions, { stdin: input, stdout });
    await new Promise((resolve) => setTimeout(resolve, 5));
    input.emit("keypress", "\u001b[B", { name: "down" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (resize) {
        state.columns = resize.columns;
        state.rows = resize.rows;
        input.emit("keypress", "\u001b[B", { name: "down" });
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const snapshot = state.output;
    input.emit("keypress", "\u001b", { name: "escape" });
    await result;
    return snapshot;
}

test("X2 displayWidth handles CJK and emoji", () => {
    assert.equal(displayWidth("中文"), 4);
    assert.equal(displayWidth("A中"), 3);
    assert.equal(displayWidth("😀"), 2);
    assert.equal(renderedRows(["中文"], 3), 2);
});

test("X2 picker redraw matches physical rows on 4 sizes", async () => {
    for (const [columns, rows] of [[80, 24], [40, 12], [60, 40], [100, 30]]) {
        const output = await pickWithSize(columns, rows);
        const frame = lastFrame(output);
        assert.equal(lastCursorUp(output), renderedRows(frame, columns), `${columns}x${rows}`);
    }
});

test("X2 picker rereads terminal size after resize", async () => {
    const columns = 40;
    const rows = 12;
    const output = await pickWithSize(columns, rows, { columns: 100, rows: 30 });
    const frame = lastFrame(output);
    assert.equal(lastCursorUp(output), renderedRows(frame, 100));
});

test("X3 update honors the 3s timeout", async () => {
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => { });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const started = Date.now();
    const out = spawnSync(process.execPath, [cli, "update"], {
        cwd: home,
        encoding: "utf8",
        env: {
            ...process.env,
            FASTCODE_HOME: home,
            FASTCODE_UPDATE_REGISTRY: `http://127.0.0.1:${port}/latest`,
        },
        timeout: 8_000,
    });
    const elapsed = Date.now() - started;
    server.closeAllConnections?.();
    server.close();
    assert.equal(out.status, 0, out.stderr);
    assert.ok(elapsed < 5_000, `elapsed=${elapsed}`);
    assert.match(out.stdout, /Could not reach the registry/);
});

test("X4 semver prerelease compare", () => {
    assert.equal(compareVersions("0.1.9", "0.1.9-beta.2"), 1);
    assert.equal(compareVersions("0.1.9-beta.2", "0.1.9"), -1);
    assert.equal(compareVersions("0.1.10", "0.1.9"), 1);
    assert.equal(compareVersions("0.1.9-beta.2", "0.1.9-beta.10"), -1);
    assert.equal(compareVersions("0.1.9-rc.1", "0.1.9-beta.9"), 1);
    assert.equal(compareVersions("0.1.9+build", "0.1.9"), 0);
});

test("X7 compact separator uses middle dot", () => {
    const source = readFileSync(new URL("../package/src/commands/compact.ts", import.meta.url), "utf8");
    const dist = readFileSync(new URL("../package/dist/commands/compact.js", import.meta.url), "utf8");
    for (const text of [source, dist]) {
        assert.ok(text.includes("· dropped="));
        assert.ok(!text.includes("? dropped="));
    }
});

test("N5 /threads marks clamped values", () => {
    const actions = { setShellPoolSize: (size) => setShellPoolSize(size) };
    const fraction = threadsCommand.run({ args: ["1.7"], actions });
    assert.match(fraction.message, /clamped from 1\.7/);
    assert.equal(shellPoolSize(), 1);
    const overflow = threadsCommand.run({ args: ["200"], actions });
    assert.match(overflow.message, /clamped from 200/);
    assert.equal(shellPoolSize(), 128);
    const normal = threadsCommand.run({ args: ["2"], actions });
    assert.ok(!normal.message.includes("clamped"));
    assert.match(normal.message, /execute serially/);
    assert.match(threadsCommand.description, /execute serially/);
    assert.equal(shellPoolSize(), 2);
});

test("N6 double Ctrl+C decision uses a 3250ms window", () => {
    const first = ctrlCConfirmDecision(null, 1_000, 3_250);
    assert.deepEqual(first, { quit: false, firstAt: 1_000 });
    assert.deepEqual(ctrlCConfirmDecision(1_000, 4_000, 3_250), { quit: true, firstAt: null });
    assert.deepEqual(ctrlCConfirmDecision(1_000, 4_300, 3_250), { quit: false, firstAt: 4_300 });
});

test("X6 sessions show fails explicitly on corrupt files", async () => {
    const sessionsDir = join(home, "sessions");
    await mkdir(sessionsDir, { recursive: true });
    const cases = [
        ["empty", ""],
        ["binary", Buffer.from([0, 1, 2, 3, 255])],
        ["truncated", '{"type":"user","content":"x"'],
    ];
    for (const [id, content] of cases) {
        await writeFile(join(sessionsDir, id + ".jsonl"), content);
        const out = run(["sessions", "show", id]);
        assert.equal(out.status, 1, `${id}: ${out.stderr}`);
        assert.match(out.stderr, /session corrupt/);
        assert.ok(!out.stdout.includes("[projection] (none)"), id);
    }
});

test("X5 bare unknown command fails before any model request", () => {
    const out = run(["--ui", "json", "nosuchcmd"]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /Unknown command/);
});

test("X5 -p and -- carry the prompt", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: true,
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const env = {
        FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
        FASTCODE_MODEL: "mock",
    };
    try {
        const dashP = await runAsync(["--ui", "json", "-p", "hi"], env);
        assert.equal(dashP.code, 0, dashP.err);
        assert.match(dashP.out, /"event":"done"/);
        const dashDash = await runAsync(["--ui", "json", "--", "hi"], env);
        assert.equal(dashDash.code, 0, dashDash.err);
        assert.match(dashDash.out, /"event":"done"/);
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("N1-05 headless log tiers: metadata default, redacted, full, off", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: true,
        egress: { enabled: false, mode: "off" },
    }));
    const secret = "sk-" + "d".repeat(40) + "\nPASSWORD=hunter2\n";
    await writeFile(join(home, "secret.txt"), secret);
    let requests = 0;
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            requests += 1;
            res.writeHead(200, { "content-type": "text/event-stream" });
            const text = (requests - 1) % 2 === 0
                ? 'Reading.\n<fastcode_tool>{"tool":"read_file","path":"secret.txt"}</fastcode_tool>'
                : "Done.";
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const sessionsDir = join(home, "sessions");
    const before = new Set(existsSync(sessionsDir) ? readdirSync(sessionsDir) : []);
    const runWithLevel = (level) => runAsync(["--ui", "json", "-p", "read secret"], {
        FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
        FASTCODE_MODEL: "mock",
        FASTCODE_TOOL_PROTOCOL: "legacy",
        FASTCODE_HEADLESS_SESSION_LOG: level,
    });
    try {
        for (const level of ["", "metadata", "redacted", "full", "off"]) {
            const result = await runWithLevel(level);
            assert.equal(result.code, 0, `${level}: ${result.err}`);
            const created = (existsSync(sessionsDir) ? readdirSync(sessionsDir) : []).filter((name) => name.endsWith(".jsonl") && !before.has(name));
            for (const name of created) before.add(name);
            if (level === "off") {
                assert.equal(created.length, 0);
                continue;
            }
            assert.equal(created.length, 1, `${level}: ${JSON.stringify(created)}`);
            const facts = readFileSync(join(sessionsDir, created[0]), "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line));
            const toolResult = facts.find((fact) => fact.type === "tool_result");
            const text = JSON.stringify(facts);
            assert.equal(facts[0].headlessLogLevel, level === "" ? "metadata" : level);
            if (level === "" || level === "metadata") {
                assert.equal(toolResult.output, undefined);
                assert.ok(toolResult.outputChars > 0);
                assert.ok(!text.includes("sk-"));
            }
            else if (level === "redacted") {
                assert.ok(toolResult.output.includes("[REDACTED]"));
                assert.ok(!text.includes("sk-"));
            }
            else if (level === "full") {
                assert.ok(toolResult.output.includes("sk-"));
            }
        }
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});


test("I18N: -h follows FASTCODE_LANG and slash help has zh descriptions", async () => {
    const zh = spawnSync(process.execPath, [cli, "-h"], {
        cwd: home,
        encoding: "utf8",
        env: { ...process.env, FASTCODE_HOME: home, FASTCODE_LANG: "zh" },
        timeout: 15_000,
    });
    assert.equal(zh.status, 0);
    assert.match(zh.stdout, /用法/);
    assert.match(zh.stdout, /多模型 TUI/);
    assert.match(zh.stdout, /启动 TUI/);
    assert.match(zh.stdout, /卸载程序/);
    assert.match(zh.stdout, /更新全局安装/);
    assert.match(zh.stdout, /FASTCODE_HEADLESS_SESSION_LOG=metadata\|redacted\|full/);
    const en = spawnSync(process.execPath, [cli, "-h"], {
        cwd: home,
        encoding: "utf8",
        env: { ...process.env, FASTCODE_HOME: home, FASTCODE_LANG: "en" },
        timeout: 15_000,
    });
    assert.equal(en.status, 0);
    assert.match(en.stdout, /Usage/);
    assert.match(en.stdout, /Launch the TUI/);
    assert.match(en.stdout, /npm uninstall -g @datename\/fastcode-termux/);
    assert.match(en.stdout, /npm install -g @datename\/fastcode-termux@latest/);
    assert.match(en.stdout, /FASTCODE_HEADLESS_SESSION_LOG=metadata\|redacted\|full/);

    const { setLocale } = await import("../package/dist/i18n/index.js");
    const { helpCommand } = await import("../package/dist/commands/help.js");
    setLocale("zh");
    const zhHelp = helpCommand.run({});
    assert.match(zhHelp.message, /显示所有可用斜杠命令/);
    assert.match(zhHelp.message, /显示版本、平台与链接/);
    setLocale("en");
});


test("N1 redaction rules cover short sk, Authorization and Cookie", async () => {
    const { redactSensitive } = await import("../package/dist/agent/policy/sensitive.js");
    const cases = [
        "sk-B93SECRET0001",
        "sk-proj-abcdefghijklmnop",
        "Cookie: session=abcdef123456",
        "Authorization: Bearer abcdefghijklmnop",
        "PASSWORD=hunter2",
    ];
    for (const input of cases) {
        const result = redactSensitive(input);
        assert.ok(result.redacted > 0, input);
        assert.ok(result.text.includes("[REDACTED]"), input);
        assert.ok(!result.text.includes(input.slice(input.indexOf("=") + 1)), input);
    }
});

test("Y6 -- carries trailing flags as prompt", () => {
    const out = run(["--ui", "plain", "--", "hello", "--ui", "json"]);
    assert.ok(!/Unknown flag/.test(out.stderr), out.stderr);
});

test("Y2 plain finalText is redacted", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: false,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "answer sk-B93SECRET0001" } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "plain", "-p", "hi"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 0, out.err);
        assert.match(out.out, /\[REDACTED\]/);
        assert.ok(!out.out.includes("sk-B93SECRET0001"));
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("Y7 unknown flag exits 1 like unknown command", () => {
    const out = run(["--nope"]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /Unknown flag/);
});


test("D3/C2 max_turns exits 2 with terminal summary turn", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: true,
        maxAgentTurns: 1,
        egress: { enabled: false, mode: "off" },
    }));
    let requests = 0;
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            requests += 1;
            res.writeHead(200, { "content-type": "text/event-stream" });
            const text = requests === 1
                ? 'Running.\n<fastcode_tool>{"tool":"pwd"}</fastcode_tool>'
                : "Done.";
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "run"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 2, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        const done = events.find((event) => event.event === "done");
        const summary = events.find((event) => event.event === "summary");
        assert.equal(done.stop_reason, "max_turns");
        assert.equal(summary.stop_reason, "max_turns");
        assert.equal(summary.turn, done.turn);
        assert.equal(events.at(-1).event, "summary");
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("D3 gate accepts type or event and rejects conflict", async () => {
    const { parseGateDecision } = await import("../package/dist/agent/approval-json.js");
    const request = {
        id: "gate-type-test",
        tool: "shell",
        args: {},
        reason: "test",
        options: [
            { label: "Allow once", kind: "allow", scope: "once" },
            { label: "Deny", kind: "deny" },
        ],
        defaultIndex: 1,
    };
    const base = { v: 1, id: request.id, option: "allow-0" };
    const byType = parseGateDecision(request, JSON.stringify({ ...base, type: "gate:decision" }));
    const byEvent = parseGateDecision(request, JSON.stringify({ ...base, event: "gate:decision" }));
    const conflict = parseGateDecision(request, JSON.stringify({ ...base, type: "gate:decision", event: "gate:ask" }));
    const wrongType = parseGateDecision(request, JSON.stringify({ ...base, type: "gate:ask" }));
    assert.equal(byType.decision.kind, "allow");
    assert.equal(byEvent.decision.kind, "allow");
    assert.equal(conflict.decision.kind, "deny");
    assert.equal(wrongType.decision.kind, "deny");
});

test("D3 exitCodeForStopReason maps all terminal reasons", async () => {
    const { exitCodeForStopReason } = await import("../package/dist/headless.js");
    assert.equal(exitCodeForStopReason("complete"), 0);
    for (const reason of ["max_turns", "token_budget", "cost_budget", "loop_detected", "aborted", "incomplete", "stream_error", "protocol_error"]) {
        assert.equal(exitCodeForStopReason(reason), 2, reason);
    }
    assert.equal(exitCodeForStopReason("unknown"), 3);
});

test("D3 exit 2: token budget", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: true,
        egress: { enabled: false, mode: "off" },
    }));
    const out = await runAsync(["--ui", "json", "-p", "hi"], {
        FASTCODE_TOKEN_BUDGET: "1",
    });
    assert.equal(out.code, 2, out.err);
    const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const done = events.find((event) => event.event === "done");
    const summary = events.find((event) => event.event === "summary");
    assert.equal(done.stop_reason, "token_budget");
    assert.equal(summary.stop_reason, "token_budget");
});

test("D3 exit 2: premature stream end is incomplete", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: false,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`);
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "hi"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 2, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        assert.equal(events.find((event) => event.event === "done").stop_reason, "incomplete");
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("D3 exit 2: repeated side-effecting calls stop as loop_detected", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: true,
        maxAgentTurns: 8,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<fastcode_tool>{"tool":"write_file","path":"out.txt","content":"x"}</fastcode_tool>' } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "loop"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 2, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        assert.equal(events.find((event) => event.event === "done").stop_reason, "loop_detected");
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("D3 exit 2: connection reset is a run failure", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: false,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => { res.destroy(); });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "hi"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 2, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        const done = events.find((event) => event.event === "done");
        assert.ok(["stream_error", "incomplete"].includes(done.stop_reason));
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("D3 exit 2: persistent malformed tool markup is protocol_error", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: true,
        maxAgentTurns: 4,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<fastcode_tool>{"tool":</fastcode_tool>' } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "bad"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 2, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        const done = events.find((event) => event.event === "done");
        assert.equal(done.stop_reason, "protocol_error");
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("D3 exit 2: cost budget", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "gpt-4o",
        agentMode: true,
        maxAgentTurns: 3,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<fastcode_tool>{"tool":"pwd"}</fastcode_tool>' } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 1000, total_tokens: 2000 } })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "cost"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "gpt-4o",
            FASTCODE_TOOL_PROTOCOL: "legacy",
            FASTCODE_COST_BUDGET_USD: "0.000001",
        });
        assert.equal(out.code, 2, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        const done = events.find((event) => event.event === "done");
        const summary = events.find((event) => event.event === "summary");
        assert.equal(done.stop_reason, "cost_budget");
        assert.equal(summary.stop_reason, "cost_budget");
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});

test("D3 v1: canonical fields and compatibility aliases coexist", async () => {
    await writeFile(join(home, "config.json"), JSON.stringify({
        providerId: "custom",
        model: "mock",
        agentMode: false,
        egress: { enabled: false, mode: "off" },
    }));
    const server = createServer((req, res) => {
        req.on("data", () => { });
        req.on("end", () => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\n`);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const out = await runAsync(["--ui", "json", "-p", "alias"], {
            FASTCODE_BASE_URL: `http://127.0.0.1:${port}/v1`,
            FASTCODE_MODEL: "mock",
            FASTCODE_TOOL_PROTOCOL: "legacy",
        });
        assert.equal(out.code, 0, out.err);
        const events = out.out.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
        for (const event of events) {
            assert.equal(event.type, event.event);
        }
        const done = events.find((event) => event.type === "done");
        assert.equal(done.stop_reason, done.stopReason);
        assert.equal(done.final_text, done.finalText);
    }
    finally {
        server.closeAllConnections?.();
        server.close();
    }
});
