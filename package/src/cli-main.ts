/**
 * CLI argument parsing.
 *
 * \`fastcode\` launches the TUI. The non-interactive helpers let you configure
 * and script FastCode straight from a Termux shell, without starting Ink:
 * provider/model selection, config paths, skills, doctor and update.
 */
import meow from "meow";
import { emitKeypressEvents } from "node:readline";
import { readPackageMeta } from "./lib/pkg.js";
import { installSkill, listInstalledSkills, uninstallSkill, searchRegistry, resolveRegistry } from "./skills/manager.js";
import { loadConfig, saveConfig, resolveProviderKey } from "./config/store.js";
import { getPaths } from "./config/paths.js";
import { buildConfigExport } from "./config/export.js";
import { writeFileSync } from "node:fs";
import { PROVIDERS, getProvider } from "./providers/index.js";
import { collectDiagnostics, formatDiagnostics } from "./lib/diagnostics.js";
import { probeConnectivity } from "./lib/http.js";
import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { inspectSession, latestSessionFile, listSessions, projectionPath, resolveResumeFile, resolveSessionFile } from "./session/log.js";
import { readProjection, sessionMetaFromFile } from "./session/projection.js";
import { buildProvenance } from "./session/provenance.js";
import { forgetToolApproval, listToolApprovals, listTrusted, trustProject, untrustProject } from "./config/trust.js";
import { isValidModelId } from "./commands/model.js";
import { toolCatalogHash } from "./agent/registry.js";
import { getLocale } from "./i18n/index.js";
import { cliHelp } from "./i18n/cli-help.js";
const NL = String.fromCharCode(10);
function isWideCodePoint(cp: number): boolean {
    return (cp >= 0x1100 && cp <= 0x115f) ||
        cp === 0x2329 || cp === 0x232a ||
        (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe10 && cp <= 0xfe19) ||
        (cp >= 0xfe30 && cp <= 0xfe6f) ||
        (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0xffe0 && cp <= 0xffe6) ||
        (cp >= 0x1f300 && cp <= 0x1faff) ||
        (cp >= 0x20000 && cp <= 0x3fffd);
}

function isZeroWidthCodePoint(cp: number): boolean {
    return cp === 0x200d ||
        (cp >= 0x0300 && cp <= 0x036f) ||
        (cp >= 0x1ab0 && cp <= 0x1aff) ||
        (cp >= 0x1dc0 && cp <= 0x1dff) ||
        (cp >= 0x20d0 && cp <= 0x20ff) ||
        (cp >= 0xfe00 && cp <= 0xfe0f) ||
        (cp >= 0xfe20 && cp <= 0xfe2f);
}

export function displayWidth(text: string): number {
    const stripped = text.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "");
    let width = 0;
    for (const ch of stripped) {
        const cp = ch.codePointAt(0)!;
        if (cp === 0x0a || cp === 0x0d || cp < 0x20 || (cp >= 0x7f && cp < 0xa0))
            continue;
        if (isZeroWidthCodePoint(cp))
            continue;
        width += isWideCodePoint(cp) ? 2 : 1;
    }
    return width;
}

function truncateDisplay(text: string, maxWidth: number): string {
    if (maxWidth <= 0)
        return "";
    let out = "";
    let width = 0;
    for (const ch of text) {
        const next = displayWidth(ch);
        if (width + next > maxWidth)
            break;
        out += ch;
        width += next;
    }
    return out;
}

export function renderedRows(lines: string[], columns: number): number {
    const cols = Math.max(1, columns);
    return lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(displayWidth(line) / cols)), 0);
}

export async function chooseSession(
    sessions: any[],
    io: { stdin?: any; stdout?: any } = {},
): Promise<string | undefined> {
    if (sessions.length === 0)
        return undefined;
    const stdin = io.stdin ?? process.stdin;
    const stdout = io.stdout ?? process.stdout;
    if (!stdin.isTTY || !stdout.isTTY)
        return sessions[0].id;
    if (sessions.length === 1)
        return sessions[0].id;
    return await new Promise<string | undefined>((resolve) => {
        const wasRaw = Boolean(stdin.isRaw);
        let windowSize = 10;
        let index = 0;
        let rowsUsed = 0;
        let finished = false;
        const start = () => Math.max(0, Math.min(index - Math.floor(windowSize / 2), Math.max(0, sessions.length - windowSize)));
        const label = (entry: any) => {
            const model = entry.model ? "  " + entry.model : "";
            const cwd = entry.cwd ? "  " + entry.cwd : "";
            return entry.id + "  " + entry.messages + " msgs  " + entry.modified + model + cwd;
        };
        const render = () => {
            const columns = Math.max(40, stdout.columns ?? 80);
            const rows = Math.max(1, stdout.rows ?? 24);
            windowSize = Math.max(1, Math.min(10, rows - 6));
            if (rowsUsed > 0)
                stdout.write("\r\x1b[" + rowsUsed + "A");
            stdout.write("\r\x1b[0J");
            const first = start();
            const visible = sessions.slice(first, first + windowSize);
            const lines = [
                "Resume a session",
                ...visible.map((entry, offset) => {
                    const selected = first + offset === index;
                    const line = (selected ? "❯ " : "  ") + (offset + 1) + ". " + label(entry);
                    return truncateDisplay(line, columns - 1);
                }),
                "",
                truncateDisplay("  ↑/↓ select · 1-9 jump · Enter resume · Esc cancel", columns - 1),
            ];
            stdout.write(lines.join(NL) + NL);
            rowsUsed = renderedRows(lines, columns);
        };
        const cleanup = () => {
            stdin.removeListener("keypress", onKey);
            if (!wasRaw)
                stdin.setRawMode(false);
            stdin.pause();
            stdout.write("\x1b[?25h");
        };
        const finish = (value: string | undefined) => {
            if (finished)
                return;
            finished = true;
            cleanup();
            stdout.write("\x1b[0J");
            resolve(value);
        };
        const onKey = (input: string, key: any) => {
            if ((key?.ctrl && input === "c") || key?.name === "escape") {
                finish(undefined);
                return;
            }
            if (key?.name === "up") {
                index = (index - 1 + sessions.length) % sessions.length;
                render();
                return;
            }
            if (key?.name === "down") {
                index = (index + 1) % sessions.length;
                render();
                return;
            }
            if (key?.name === "return") {
                finish(sessions[index].id);
                return;
            }
            if (/^[1-9]$/.test(input ?? "")) {
                const target = start() + Number(input) - 1;
                if (target < sessions.length) {
                    index = target;
                    render();
                }
            }
        };
        stdout.write("\x1b[?25l");
        emitKeypressEvents(stdin);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on("keypress", onKey);
        render();
    });
}

const KNOWN_LONG_FLAGS = new Set([
    "version", "help", "prompt", "ui", "forget", "net", "backup-check",
    "full-access", "long-run", "cost-cap", "out", "with-keys", "full",
    "max-chars", "all", "limit", "force",
]);
const VALUE_LONG_FLAGS = new Set([
    "prompt", "ui", "forget", "cost-cap", "out", "max-chars", "limit",
]);

/** Return the first unknown flag before `--`, or undefined. */
function firstUnknownFlag(args: string[]): string | undefined {
    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index];
        if (arg === "--")
            break;
        if (arg.startsWith("--")) {
            const [name, value] = arg.slice(2).split("=", 2);
            if (!KNOWN_LONG_FLAGS.has(name))
                return arg;
            if (VALUE_LONG_FLAGS.has(name) && value === undefined)
                index += 1;
            continue;
        }
        if (arg.startsWith("-") && arg !== "-") {
            const short = arg.slice(1);
            if (short === "v" || short === "h")
                continue;
            if (short === "p") {
                index += 1;
                continue;
            }
            if (short.startsWith("p") && short.length > 1)
                continue;
            return arg;
        }
    }
    return undefined;
}
export async function parseCli(): Promise<any> {
    // meow's autoHelp covers `--help` but not `-h`; handle both (and `help`)
    // here so every documented spelling prints the same formatted help.
    const argv = process.argv.slice(2);
    const separatorIndex = argv.indexOf("--");
    const headArgv = separatorIndex >= 0 ? argv.slice(0, separatorIndex) : argv;
    if (headArgv.includes("-h") || headArgv.includes("--help") || headArgv[0] === "help") {
        console.log(cliHelp(getLocale()));
        return { done: true };
    }
    if (headArgv.includes("-v") || headArgv.includes("--version")) {
        console.log(readPackageMeta().version);
        return { done: true };
    }
    const unknownFlag = firstUnknownFlag(headArgv);
    if (unknownFlag) {
        console.error("Unknown flag: " + unknownFlag);
        process.exitCode = 1;
        return { done: true };
    }
    const savedArgv = process.argv;
    if (separatorIndex >= 0)
        process.argv = process.argv.slice(0, separatorIndex + 2);
    const cli = meow(cliHelp(getLocale()), {
        importMeta: import.meta,
        flags: {
            version: { type: "boolean", shortFlag: "v" },
            prompt: { type: "string", shortFlag: "p" },
            ui: { type: "string", default: "tty" },
            forget: { type: "string" },
            net: { type: "boolean", default: false },
            backupCheck: { type: "boolean", default: false },
            fullAccess: { type: "boolean", default: false },
            longRun: { type: "boolean", default: false },
            costCap: { type: "string" },
            out: { type: "string" },
            withKeys: { type: "boolean", default: false },
            full: { type: "boolean", default: false },
            maxChars: { type: "string" },
            all: { type: "boolean", default: false },
            limit: { type: "string" },
            force: { type: "boolean", default: false },
        },
        allowUnknownFlags: false,
        autoHelp: true,
        autoVersion: true,
    });
    process.argv = savedArgv;
    const uiMode = String(cli.flags.ui ?? "tty").toLowerCase();
    const longRun = Boolean(cli.flags.fullAccess || cli.flags.longRun);
    if (longRun)
        process.env.FASTCODE_LONG_RUN = "1";
    if (typeof cli.flags.costCap === "string") {
        const cap = Number(cli.flags.costCap);
        if (!Number.isFinite(cap) || cap <= 0) {
            console.error("Invalid --cost-cap: " + cli.flags.costCap);
            process.exit(1);
        }
        process.env.FASTCODE_COST_BUDGET_USD = String(cap);
    }
    if (!["tty", "native", "plain", "json"].includes(uiMode)) {
        console.error("Unknown --ui mode: " + uiMode + " (use tty, native, plain, or json)");
        process.exit(1);
    }
    const afterSeparator = separatorIndex >= 0 ? argv.slice(separatorIndex + 1).join(" ").trim() : "";
    const explicitPrompt = typeof cli.flags.prompt === "string"
        ? cli.flags.prompt
        : afterSeparator || undefined;
    if (explicitPrompt !== undefined) {
        if (explicitPrompt.trim().length === 0) {
            console.error("Usage: fastcode -p \"<prompt>\" (or fastcode -- <prompt>)");
            process.exit(1);
        }
        return { prompt: explicitPrompt, done: false, ui: uiMode, longRun };
    }
    // First positional must be a known sub-command; prompts need -p/--prompt or --.
    const [rawFirst, ...rest] = cli.input;
    const first = rawFirst === "sess" || rawFirst === "ls" ? "sessions" : rawFirst;
    const knownCommands = new Set([
        "provider", "model", "config", "sessions", "resume",
        "trust", "untrust", "trusted", "skills", "doctor", "update",
    ]);
    if (first !== undefined && !knownCommands.has(first)) {
        console.error("Unknown command: " + rawFirst);
        console.error("Run `fastcode --help` for usage, or `fastcode -p \"<prompt>\"` to start a chat.");
        process.exit(1);
    }
    if (first === "provider") {
        const cfg = loadConfig();
        const paths = getPaths();
        if (rest.length === 0) {
            const lines = ["Providers (current: " + cfg.providerId + ")"];
            for (const p of PROVIDERS) {
                const marker = p.id === cfg.providerId ? "●" : " ";
                const auth = p.authEnv.length === 0 ? "(no key needed)" : "[" + p.authEnv.join(", ") + "]";
                lines.push("  " + marker + " " + p.id.padEnd(12) + " " + p.label + "  " + auth);
            }
            lines.push("");
            lines.push("Switch:  fastcode provider <id>");
            lines.push("Or edit: " + paths.config);
            console.log(lines.join(NL));
            return { done: true };
        }
        const next = getProvider(rest[0]);
        if (!next) {
            console.error("Unknown provider: " + rest[0] + ". Run: fastcode provider");
            process.exit(1);
        }
        const modelArg = rest.slice(1).join(" ").trim();
        if (!next.defaultModel && !modelArg) {
            console.error("Provider " + next.id + " has no verified default model. Use: fastcode provider " + next.id + " <model>");
            process.exit(1);
        }
        if (modelArg && !isValidModelId(modelArg)) {
            console.error("Invalid model ID. Use 1-200 letters, numbers, or . _ : / + -; configuration was not changed.");
            process.exit(1);
        }
        const nextModel = modelArg || next.defaultModel;
        saveConfig({ ...cfg, providerId: next.id, model: nextModel });
        console.log("Provider: " + next.id + " (" + next.label + ")");
        console.log("Model:    " + nextModel);
        console.log("Saved to " + paths.config);
        console.log("API keys stay in " + paths.auth + " (untouched)");
        return { done: true };
    }
    if (first === "model") {
        const cfg = loadConfig();
        const paths = getPaths();
        if (rest.length === 0) {
            const provider = getProvider(cfg.providerId);
            console.log("Provider: " + cfg.providerId + "   Model: " + (cfg.model || "(not set)"));
            if (provider) {
                let models = [];
                try {
                    const { key } = resolveProviderKey(provider.id, provider.authEnv);
                    models = await provider.listModels(key);
                }
                catch {
                    models = [];
                }
                if (models.length > 0) {
                    console.log("");
                    console.log("Known models for " + provider.label + " (live when reachable; /model in the TUI opens the picker):");
                    for (const m of models.slice(0, 40)) {
                        const marker = m.id === cfg.model ? "●" : " ";
                        console.log("  " + marker + " " + m.id + (m.label ? "  — " + m.label : ""));
                    }
                }
            }
            console.log("");
            console.log("Switch:  fastcode model <id>");
            console.log("Or edit: " + paths.config);
            return { done: true };
        }
        const id = rest.join(" ").trim();
        if (!isValidModelId(id)) {
            console.error("Invalid model ID. Use 1-200 letters, numbers, or . _ : / + -; configuration was not changed.");
            process.exit(1);
        }
        saveConfig({ ...cfg, model: id });
        console.log("Model: " + id + "   (provider " + cfg.providerId + ")");
        console.log("Saved to " + paths.config);
        return { done: true };
    }
    if (first === "config") {
        const paths = getPaths();
        if (rest[0] === "path") {
            console.log(paths.config);
            return { done: true };
        }
        if (rest[0] === "export") {
            const out = typeof cli.flags.out === "string" ? cli.flags.out : undefined;
            const withKeys = cli.flags.withKeys === true;
            const data = buildConfigExport(paths, { withKeys });
            if (!data) {
                console.error("No exportable config found: config, auth, trusted, and model-meta are missing or unreadable.");
                process.exit(1);
            }
            const text = JSON.stringify(data, null, 2);
            if (out) {
                writeFileSync(out, text + "\n", { encoding: "utf8", mode: 0o600 });
                if (!existsSync(out))
                    throw new Error("config export failed: " + out + " was not created");
                console.log("Exported config to " + out);
            }
            else {
                console.log(text);
            }
            if (withKeys)
                console.error("[fastcode] warning: export contains API keys; protect the file.");
            return { done: true };
        }
        if (rest[0] === "import") {
            const file = rest[1];
            if (!file || !existsSync(file)) {
                console.error("Usage: fastcode config import <file>");
                process.exit(1);
            }
            const data = JSON.parse(readFileSync(file, "utf8"));
            const targets = [
                ["config", paths.config],
                ["auth", paths.auth],
                ["trusted", paths.trust],
                ["modelMeta", paths.root + "/model-meta.json"],
            ];
            const stamp = Date.now();
            for (const [key, target] of targets) {
                if (!(key in data) || data[key] === undefined)
                    continue;
                if (key === "auth" && JSON.stringify(data.auth).includes("[REDACTED]")) {
                    console.error("[fastcode] auth export is redacted; keys were not imported. Re-export with --with-keys first.");
                    continue;
                }
                if (existsSync(target))
                    copyFileSync(target, target + ".import.bak." + stamp);
                writeFileSync(target, JSON.stringify(data[key], null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
            }
            const currentCatalog = toolCatalogHash();
            const staleApprovals = data?.trusted?.tools && typeof data.trusted.tools === "object"
                ? Object.values(data.trusted.tools).filter((entry: any) => entry?.catalogHash && entry.catalogHash !== currentCatalog).length
                : 0;
            console.log("Imported config from " + file);
            console.log("  imported: " + targets.filter(([key]) => key in data && data[key] !== undefined).map(([key]) => key).join(", "));
            console.log("  backups:  " + targets.filter(([, target]) => existsSync(target)).length + " target(s), suffix .import.bak");
            console.error("[fastcode] remembered approvals may be invalid if the tool catalog changed; re-approve affected tools.");
            if (staleApprovals > 0)
                console.error("           " + staleApprovals + " remembered approval(s) use an older catalogHash and will require re-approval.");
            return { done: true };
        }
        const cfg = loadConfig();
        console.log("Config file: " + paths.config);
        console.log("Keys file:   " + paths.auth + "   (separate file, chmod 0600)");
        console.log("");
        console.log(JSON.stringify(cfg, null, 2));
        return { done: true };
    }
    if (first === "sessions") {
        const all = listSessions();
        if (all.length === 0) {
            console.log("No sessions yet. They are appended to " + getPaths().sessions);
            return { done: true };
        }
        if (rest[0] === "show") {
            const requested = rest[1] ?? all[0].id;
            const file = requested === "latest" ? latestSessionFile() : resolveSessionFile(requested);
            if (!file || (rest[1] && !existsSync(file) && !existsSync(projectionPath(file)))) {
                console.error("No such session: " + requested);
                process.exit(1);
            }
            const full = cli.flags.full === true;
            const maxChars = (() => {
                const value = cli.flags.maxChars === undefined ? 2000 : Number(cli.flags.maxChars);
                return Number.isFinite(value) && value > 0 ? Math.floor(value) : 2000;
            })();
            const clip = (value: unknown) => {
                const text = String(value ?? "");
                return full || text.length <= maxChars ? text : text.slice(0, maxChars) + "...";
            };
            const inspection = inspectSession(file);
            if (inspection.status === "corrupt") {
                console.error("[fastcode] session corrupt: " + inspection.reason);
                process.exit(1);
            }
            const entries = inspection.entries;
            for (const entry of entries) {
                if (entry.type === "message")
                    console.log("[" + entry.role + "] " + clip(entry.content));
                else if (["user", "assistant_raw", "assistant_text"].includes(entry.type))
                    console.log("[" + entry.type + "] " + clip(entry.content));
                else if (entry.type === "tool_call")
                    console.log("[tool_call] " + entry.tool + " " + clip(JSON.stringify(entry.args ?? {})));
                else if (entry.type === "tool_result")
                    console.log("[tool_result] " + clip(entry.output));
                else if (entry.type === "compacted")
                    console.log("[compacted] " + (entry.summaryRef ?? "(no summary)") + " dropped=" + (entry.droppedCount ?? "unmapped") + " range=" + (entry.droppedFromSeq ?? "?") + ".." + (entry.droppedToSeq ?? "?"));
                else if (entry.type === "checkpoint")
                    console.log("[checkpoint] " + (entry.lastFactSeq ?? "?"));
                else
                    console.log("[" + entry.type + "]");
            }
            const projection = readProjection(file);
            const provenance = entries.length > 0 || existsSync(projectionPath(file)) ? buildProvenance(file) : undefined;
            console.log("");
            if (projection) {
                console.log("[projection] " + projectionPath(file));
                console.log("  messages: " + projection.messages.length + " · activeFiles: " + projection.activeFiles.length + " · lastFactSeq: " + projection.lastFactSeq);
            }
            else {
                console.log("[projection] (none)");
            }
            if (provenance?.warnings.length)
                console.log("[provenance] " + provenance.warnings.join(" | "));
            return { done: true };
        }
        console.log("Sessions (newest first):");
        const showAll = cli.flags.all === true;
        const limit = showAll ? all.length : Math.max(1, Number(cli.flags.limit) || 20);
        for (const entry of all.slice(0, limit)) {
            const cwd = entry.cwd ? "   " + entry.cwd : "";
            const model = entry.model ? "   " + entry.model : "";
            console.log("  " + entry.id + "   " + (entry.bytes / 1024).toFixed(1) + "KB   " + entry.messages + " msgs   " + entry.modified + model + cwd);
        }
        if (!showAll && all.length > limit)
            console.log("  ... " + (all.length - limit) + " more (use --all or --limit N)");
        console.log("");
        console.log("Resume:  fastcode resume [id|latest]   (omit id to pick)");
        console.log("Show:    fastcode sessions show <id>");
        return { done: true };
    }
    if (first === "resume") {
        let target = rest[0];
        if (!target) {
            const all = listSessions();
            if (all.length === 0) {
                console.error("No saved session to resume. Start one with: fastcode");
                process.exit(1);
            }
            target = await chooseSession(all);
            if (!target) {
                console.log("Resume cancelled.");
                return { done: true };
            }
        }
        const file = target === "latest" ? latestSessionFile() : resolveResumeFile(target);
        if (!file) {
            console.error("Resume expects a session id or a .jsonl file inside the sessions directory.");
            process.exit(1);
        }
        const projection = projectionPath(file);
        if (!existsSync(file) && !existsSync(projection)) {
            console.error("No saved session to resume. Start one with: fastcode");
            process.exit(1);
        }
        if (!existsSync(file))
            console.error("[fastcode] session JSONL is gone; resuming from its projection " + projection);
        const meta = sessionMetaFromFile(file);
        if (meta.cwd) {
            if (existsSync(meta.cwd)) {
                process.chdir(meta.cwd);
                console.log("Working directory: " + meta.cwd);
            }
            else {
                console.log("Session directory no longer exists: " + meta.cwd + " (staying in " + process.cwd() + ")");
            }
        }
        if (meta.providerId)
            console.log("Session model: " + meta.providerId + "::" + meta.model);
        console.log("Resuming " + file);
        return { done: false, resume: file };
    }
    if (first === "trust" || first === "untrust" || first === "trusted") {
        if (first === "trusted") {
            const all = listTrusted();
            if (all.length === 0)
                console.log("No trusted folders yet. Run: fastcode trust");
            for (const entry of all)
                console.log("  " + entry.path + "   (" + entry.addedAt + ")");
            const approvals = listToolApprovals();
            if (approvals.length > 0) {
                console.log("");
                console.log("Remembered tool approvals:");
                for (const entry of approvals)
                    console.log("  " + entry.key + "   catalog=" + entry.catalogHash);
            }
            return { done: true };
        }
        if (first === "trust" && typeof cli.flags.forget === "string") {
            const key = String(cli.flags.forget).trim();
            if (!key) {
                console.error("Usage: fastcode trust --forget <key>");
                process.exit(1);
            }
            const forgotten = forgetToolApproval(key);
            console.log(forgotten ? "Forgot approval: " + key : "No such approval: " + key);
            if (!forgotten)
                process.exitCode = 1;
            return { done: true };
        }
        const dir = rest[0] ?? process.cwd();
        if (first === "trust") {
            console.log("Trusted: " + trustProject(dir));
        }
        else {
            console.log(untrustProject(dir) ? "Removed from the trusted list: " + dir : "Not in the trusted list: " + dir);
        }
        return { done: true };
    }
    if (first === "skills") {
        const sub = rest[0] ?? "list";
        const args = rest.slice(1);
        if (sub === "list" || sub === "ls") {
            const installed = listInstalledSkills();
            if (installed.length === 0) {
                console.log("No skills installed. Try: fastcode skills install <id>");
            }
            else {
                const widest = Math.max(...installed.map((s) => s.name.length));
                console.log("Installed skills (" + installed.length + "):");
                for (const s of installed)
                    console.log("  " + s.name.padEnd(widest) + "  " + s.source + "  " + s.path);
            }
            return { done: true };
        }
        if (sub === "install" || sub === "add") {
            if (args.length === 0) {
                console.error("Usage: fastcode skills install <id|owner/repo|url>");
                process.exit(1);
            }
            const cfg = loadConfig();
            const force = cli.flags.force === true;
            const spec = args.join(" ");
            const skill = await installSkill(spec, { registry: cfg.skillsRegistry, force });
            console.log("Installed " + skill.name + " -> " + skill.path);
            return { done: true };
        }
        if (sub === "uninstall" || sub === "remove" || sub === "rm") {
            if (args.length === 0) {
                console.error("Usage: fastcode skills uninstall <id>");
                process.exit(1);
            }
            const ok = uninstallSkill(args[0]);
            console.log(ok ? "Removed " + args[0] + "." : "No skill named " + args[0] + ".");
            return { done: true };
        }
        if (sub === "search") {
            if (args.length === 0) {
                console.error("Usage: fastcode skills search <query>");
                process.exit(1);
            }
            const cfg = loadConfig();
            const registry = resolveRegistry(process.env["FASTCODE_SKILLS_REGISTRY"], cfg.skillsRegistry);
            if (!registry) {
                console.error("No skills registry configured. Set FASTCODE_SKILLS_REGISTRY or config.skillsRegistry.");
                process.exit(1);
            }
            const hits = await searchRegistry(args.join(" "), registry);
            if (hits.length === 0) {
                console.log("No matches.");
            }
            else {
                const shown = hits.slice(0, 20);
                const widest = Math.max(...shown.map((h) => h.slug.length));
                console.log("Matches (" + hits.length + ", showing " + shown.length + "):");
                for (const h of shown)
                    console.log("  " + h.slug.padEnd(widest) + "  " + (h.description ?? ""));
            }
            return { done: true };
        }
        console.error("Unknown skills sub-command: " + sub);
        process.exit(1);
    }
    if (first === "doctor") {
        console.log(formatDiagnostics(collectDiagnostics()));
        if (cli.flags.backupCheck === true) {
            const paths = getPaths();
            const entries = [["config", paths.config], ["auth", paths.auth], ["trusted", paths.trust], ["model-meta", paths.root + "/model-meta.json"]];
            for (const [label, file] of entries) {
                const present = existsSync(file);
                const mode = present && process.platform !== "win32" ? (statSync(file).mode & 0o777).toString(8).padStart(4, "0") : "n/a";
                console.log("  " + label.padEnd(12) + (present ? "present" : "missing") + "  mode " + mode + "  " + file);
                if (!present && label === "auth")
                    console.log("    fix: run /login (or set the provider ENV key) to create auth.json");
                if (present && label === "auth" && process.platform !== "win32" && mode !== "0600")
                    console.log("    fix: chmod 600 " + file);
            }
            console.log("  backups     run `fastcode config export --out <file>` for config/trust");
            console.log("              auth keys need /login; --with-keys export is explicit and sensitive");
            return { done: true };
        }
        if (cli.flags.net === true) {
            const url = "https://registry.npmjs.org/";
            const reachable = await probeConnectivity(url);
            console.log(`  network       ${reachable ? "reachable" : "unreachable"} (${url})`);
        }
        return { done: true };
    }
    if (first === "update") {
        console.log(await updateReport());
        return { done: true };
    }
    // No sub-command and no explicit prompt → launch the TUI without input.
    return { done: false, ui: uiMode, longRun };
}
export function compareVersions(a, b) {
    const parse = (value: string) => {
        const raw = value.trim().replace(/^v/, "").split("+")[0];
        const dash = raw.indexOf("-");
        const core = dash >= 0 ? raw.slice(0, dash) : raw;
        const pre = dash >= 0 ? raw.slice(dash + 1).split(".") : [];
        return {
            core: core.split(".").map((part) => parseInt(part, 10) || 0),
            pre,
        };
    };
    const pa = parse(a);
    const pb = parse(b);
    for (let i = 0; i < Math.max(pa.core.length, pb.core.length); i += 1) {
        const d = (pa.core[i] ?? 0) - (pb.core[i] ?? 0);
        if (d !== 0)
            return d > 0 ? 1 : -1;
    }
    if (pa.pre.length === 0 && pb.pre.length > 0)
        return 1;
    if (pb.pre.length === 0 && pa.pre.length > 0)
        return -1;
    for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i += 1) {
        if (pa.pre[i] === undefined)
            return -1;
        if (pb.pre[i] === undefined)
            return 1;
        const an = /^\d+$/.test(pa.pre[i]);
        const bn = /^\d+$/.test(pb.pre[i]);
        if (an && bn) {
            const d = Number(pa.pre[i]) - Number(pb.pre[i]);
            if (d !== 0)
                return d > 0 ? 1 : -1;
            continue;
        }
        if (an !== bn)
            return an ? -1 : 1;
        if (pa.pre[i] !== pb.pre[i])
            return pa.pre[i] > pb.pre[i] ? 1 : -1;
    }
    return 0;
}
async function updateReport() {
    const meta = readPackageMeta();
    const lines = ["FastCode " + meta.version, ""];
    const registry = process.env["FASTCODE_UPDATE_REGISTRY"] ??
        "https://registry.npmjs.org/" + encodeURIComponent(meta.name) + "/latest";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
        const res = await fetch(registry, { headers: { accept: "application/json" }, signal: controller.signal });
        if (!res.ok)
            throw new Error(res.status + " " + res.statusText);
        const payload: any = await res.json();
        const latest = payload.version;
        const cmp = compareVersions(latest, meta.version);
        lines.push("Published latest: " + latest);
        lines.push(cmp > 0
            ? "Update available: " + meta.version + " -> " + latest
            : cmp < 0
                ? "This build (" + meta.version + ") is newer than the published " + latest + "."
                : "You are up to date.");
    }
    catch (err) {
        lines.push("Could not reach the registry: " + err.message);
    }
    finally {
        clearTimeout(timer);
    }
    lines.push("");
    lines.push("Update with one of:");
    lines.push("  npm install -g " + meta.name + "@latest");
    lines.push("  # or from a checkout:  git pull && npm install -g .");
    return lines.join(NL);
}
