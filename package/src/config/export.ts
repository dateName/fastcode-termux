import { existsSync, readFileSync } from "node:fs";

export interface ConfigExportOptions {
    withKeys?: boolean;
}

function readJson(file: string): any {
    try {
        return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
    }
    catch {
        return undefined;
    }
}

const AUTH_METADATA_KEYS = new Set(["version", "provider", "model", "addedAt", "type"]);
function redactAuthValue(value: any, key?: string): any {
    if (typeof value === "string")
        return key && AUTH_METADATA_KEYS.has(key) ? value : "[REDACTED]";
    if (Array.isArray(value))
        return value.map((item) => redactAuthValue(item));
    if (!value || typeof value !== "object")
        return value;
    const out: Record<string, any> = {};
    for (const [entryKey, entryValue] of Object.entries(value))
        out[entryKey] = redactAuthValue(entryValue, entryKey);
    return out;
}
function redactAuth(auth: any): any {
    return redactAuthValue(auth);
}

/** Export only user config files; session raw outputs are never included. */
export function buildConfigExport(paths: { config: string; auth: string; trust: string; root: string }, options: ConfigExportOptions = {}): any {
    const config = readJson(paths.config);
    const auth = readJson(paths.auth);
    const trusted = readJson(paths.trust);
    const modelMeta = readJson(paths.root + "/model-meta.json");
    if ([config, auth, trusted, modelMeta].every((value) => value === undefined))
        return undefined;
    return {
        version: 1,
        exportedAt: new Date().toISOString(),
        config,
        auth: options.withKeys ? auth : redactAuth(auth),
        trusted,
        modelMeta,
        excluded: ["sessions/outputs/"],
    };
}
