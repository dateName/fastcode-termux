import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { globSafetyError, regexSafetyError } from "../../lib/glob.js";
import { isTrusted } from "../../config/trust.js";
import { loadConfig } from "../../config/store.js";
const reportedPermissionWarnings = new Set();
function strings(value) {
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string" && entry.trim().length > 0) : [];
}
function normalizeLayer(raw, source = "permissions") {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return raw === undefined ? {} : { warnings: [`${source}: expected an object; ignored.`] };
    const warnings = [];
    for (const key of Object.keys(raw)) {
        if (key !== "shell")
            warnings.push(`${source}: unsupported permission key "${key}"; only shell.allow/shell.deny are supported.`);
    }
    if (raw.shell !== undefined && (!raw.shell || typeof raw.shell !== "object" || Array.isArray(raw.shell))) {
        warnings.push(`${source}: "shell" must be an object with allow/deny arrays; ignored.`);
    }
    else if (raw.shell) {
        for (const key of Object.keys(raw.shell)) {
            if (key !== "allow" && key !== "deny")
                warnings.push(`${source}: unsupported key "shell.${key}"; only allow/deny are supported.`);
        }
    }
    const policy = {
        shell: {
            allow: strings(raw.shell?.allow),
            deny: strings(raw.shell?.deny),
        },
    };
    if (warnings.length > 0)
        policy.warnings = warnings;
    return policy;
}
function mergeLayers(...layers) {
    const shell = { allow: [], deny: [] };
    const warnings = [];
    for (const layer of layers) {
        shell.allow.push(...(layer.shell?.allow ?? []));
        shell.deny.push(...(layer.shell?.deny ?? []));
        warnings.push(...(layer.warnings ?? []));
    }
    return warnings.length > 0 ? { shell, warnings } : { shell };
}
function isBroadProjectAllow(pattern) {
    const value = pattern.trim();
    if (value === "*" || value === "**")
        return true;
    const match = /^\/(.*)\/([a-z]*)$/.exec(value);
    if (!match)
        return false;
    const body = match[1].replace(/^\^/, "").replace(/\$/, "");
    return body === ".*";
}
function readLayer(file, source) {
    try {
        if (!existsSync(file))
            return {};
        return normalizeLayer(JSON.parse(readFileSync(file, "utf8")), source);
    }
    catch (err) {
        return { warnings: [`${source}: invalid permissions file; ignored (${String(err?.message ?? err)}).`] };
    }
}
function reportWarnings(policy) {
    for (const warning of policy.warnings ?? []) {
        if (reportedPermissionWarnings.has(warning))
            continue;
        reportedPermissionWarnings.add(warning);
        process.stderr.write(`[fastcode] permissions: ${warning}\n`);
    }
    return policy;
}
/** Global config + trusted project/local .fastcode permission layers. */
export function loadPermissionPolicy(cwd = process.cwd()) {
    const global = normalizeLayer(loadConfig().permissions, "global config.permissions");
    if (!isTrusted(cwd))
        return reportWarnings(mergeLayers(global));
    const root = resolve(cwd);
    const project = mergeLayers(readLayer(join(root, ".fastcode", "permissions.json"), ".fastcode/permissions.json"), readLayer(join(root, ".fastcode", "permissions.local.json"), ".fastcode/permissions.local.json"));
    // A trusted project must not silently become "allow everything" through
    // a catch-all pattern. Deny rules are kept as-is (deny is already fail-closed).
    const projectAllow = (project.shell?.allow ?? []).filter((pattern) => !isBroadProjectAllow(pattern));
    return reportWarnings(mergeLayers(global, { shell: { allow: projectAllow, deny: project.shell?.deny ?? [] }, ...(project.warnings ? { warnings: project.warnings } : {}) }));
}
function patternMatcher(pattern) {
    const trimmed = pattern.trim();
    if (!trimmed)
        return undefined;
    const regex = /^\/(.+)\/([dgimsuvy]*)$/.exec(trimmed);
    if (regex) {
        const body = regex[1];
        const flags = regex[2];
        // Treat `/path/` and `/path/foo` as globs. Only an explicit flag set,
        // whitespace, or a regex metacharacter makes the body a regex.
        if (flags || /\s/.test(body) || /[.+^${}()|[\]\\]/.test(body)) {
            if (regexSafetyError(body))
                return undefined;
            try {
                return new RegExp("^(?:" + body + ")$", flags || "i");
            }
            catch {
                return undefined;
            }
        }
    }
    if (globSafetyError(trimmed))
        return undefined;
    const escaped = trimmed
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "\u0000")
        .replace(/\*/g, "[^/]*")
        .replace(/\?/g, "[^/]")
        .replace(/\u0000/g, ".*");
    return new RegExp("^" + escaped + "$", "i");
}
function matchesAny(patterns, command) {
    for (const pattern of patterns ?? []) {
        const matcher = patternMatcher(pattern);
        if (matcher?.test(command))
            return true;
    }
    return false;
}
/** Deny wins over allow; no match means normal guard behavior. */
export function evaluateShellPermission(command, policy) {
    if (matchesAny(policy.shell?.deny, command))
        return "deny";
    if (matchesAny(policy.shell?.allow, command))
        return "allow";
    return "none";
}
