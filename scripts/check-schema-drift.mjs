#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const cwd = process.cwd();
const root = resolve(cwd, "..");
const docPath = join(root, "docs", "TOOL_CONTRACT.md");
const dist = (relative) => pathToFileURL(join(root, "package", "dist", relative)).href;

function missingCodes(docText, codes) {
    return codes.filter((code) => !docText.includes(code));
}

function fail(message) {
    console.error("schema drift: FAIL " + message);
    process.exit(1);
}

const { TOOL_ERROR_CODES } = await import(dist("agent/tools/error-codes.js"));
const { toolSchemas } = await import(dist("agent/tool-schemas.js"));
const { registry } = await import(dist("agent/registry.js"));

const doc = readFileSync(docPath, "utf8");
const missing = missingCodes(doc, TOOL_ERROR_CODES);
if (missing.length > 0)
    fail("docs/TOOL_CONTRACT.md is missing error codes: " + missing.join(", "));

const schemaNames = toolSchemas().map((schema) => schema.function.name).sort();
const registryNames = registry.list().map((tool) => tool.name).sort();
if (JSON.stringify(schemaNames) !== JSON.stringify(registryNames))
    fail("tool schema/registry drift: schemas=" + schemaNames.join(",") + " registry=" + registryNames.join(","));

if (process.argv.includes("--self-test")) {
    const mutated = doc.replaceAll("STORAGE_FULL", "__removed__");
    if (!missingCodes(mutated, TOOL_ERROR_CODES).includes("STORAGE_FULL"))
        fail("self-test did not detect a removed contract error code");
    console.log("schema drift: self-test PASS");
}

console.log(`schema drift: PASS (${schemaNames.length} tools, ${TOOL_ERROR_CODES.length} error codes)`);
