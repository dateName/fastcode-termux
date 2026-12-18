#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const defaultManifest = join(here, "test-manifest.json");
const MANIFEST_KEYS = new Set(["version", "cases"]);
const CASE_KEYS = new Set(["id", "command", "required", "expectedFailure", "expectedSkip", "skipReason", "notes"]);
const RESULT_KEYS = new Set(["id", "status", "skipReason", "details"]);
const RESULT_STATUSES = new Set(["passed", "failed", "skipped"]);

function validateManifest(manifest) {
    const errors = [];
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
        return ["manifest must be an object"];
    for (const key of Object.keys(manifest)) {
        if (!MANIFEST_KEYS.has(key))
            errors.push(`manifest: unknown key "${key}"`);
    }
    if (manifest.version !== 1)
        errors.push("manifest.version must be 1");
    if (!Array.isArray(manifest.cases) || manifest.cases.length === 0)
        return [...errors, "manifest.cases must be a non-empty array"];
    const ids = new Set();
    manifest.cases.forEach((entry, index) => {
        const where = `cases[${index}]`;
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            errors.push(`${where}: must be an object`);
            return;
        }
        for (const key of Object.keys(entry)) {
            if (!CASE_KEYS.has(key))
                errors.push(`${where}: unknown key "${key}"`);
        }
        if (typeof entry.id !== "string" || !entry.id.trim()) {
            errors.push(`${where}.id must be a non-empty string`);
        }
        else if (ids.has(entry.id)) {
            errors.push(`${where}.id duplicate "${entry.id}"`);
        }
        else {
            ids.add(entry.id);
        }
        if (typeof entry.command !== "string" || !entry.command.trim())
            errors.push(`${where}.command must be a non-empty string`);
        if (entry.required !== undefined && typeof entry.required !== "boolean")
            errors.push(`${where}.required must be boolean`);
        if (entry.expectedFailure !== undefined && typeof entry.expectedFailure !== "boolean")
            errors.push(`${where}.expectedFailure must be boolean`);
        if (entry.expectedSkip !== undefined && typeof entry.expectedSkip !== "boolean")
            errors.push(`${where}.expectedSkip must be boolean`);
        if (entry.skipReason !== undefined && typeof entry.skipReason !== "string")
            errors.push(`${where}.skipReason must be a string`);
        if (entry.expectedSkip === true && (!entry.skipReason || !entry.skipReason.trim()))
            errors.push(`${where}.skipReason is required when expectedSkip is true`);
        if (entry.expectedSkip !== true && entry.skipReason !== undefined)
            errors.push(`${where}.skipReason requires expectedSkip:true`);
    });
    return errors;
}

function evaluateResults(manifest, results) {
    const errors = validateManifest(manifest);
    if (!Array.isArray(results))
        return [...errors, "results must be an array"];
    const cases = new Map((manifest.cases ?? []).map((entry) => [entry.id, entry]));
    const seen = new Set();
    for (let index = 0; index < results.length; index += 1) {
        const entry = results[index];
        const where = `results[${index}]`;
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            errors.push(`${where}: must be an object`);
            continue;
        }
        for (const key of Object.keys(entry)) {
            if (!RESULT_KEYS.has(key))
                errors.push(`${where}: unknown key "${key}"`);
        }
        const expected = cases.get(entry.id);
        if (!expected) {
            errors.push(`${where}: unknown case "${entry.id}"`);
            continue;
        }
        if (seen.has(entry.id)) {
            errors.push(`${where}: duplicate result for "${entry.id}"`);
            continue;
        }
        seen.add(entry.id);
        if (!RESULT_STATUSES.has(entry.status)) {
            errors.push(`${where}.status must be passed/failed/skipped`);
            continue;
        }
        const skipped = entry.status === "skipped";
        if (skipped && (!entry.skipReason || !entry.skipReason.trim()))
            errors.push(`${where}: skipped result "${entry.id}" needs skipReason`);
        if (skipped && expected.expectedSkip !== true)
            errors.push(`${where}: unmatched skip "${entry.id}"`);
        if (!skipped && expected.expectedSkip === true)
            errors.push(`${where}: expected skip "${entry.id}" did not skip`);
        if (expected.expectedFailure === true) {
            if (entry.status === "passed")
                errors.push(`${where}: expected failure "${entry.id}" passed (stale xfail)`);
            if (skipped && expected.expectedSkip !== true)
                errors.push(`${where}: expected failure "${entry.id}" was skipped without expectedSkip`);
        }
        else if (entry.status === "failed") {
            errors.push(`${where}: unexpected failure "${entry.id}"`);
        }
    }
    for (const entry of manifest.cases ?? []) {
        if (entry.required === true && !seen.has(entry.id))
            errors.push(`missing required result for case "${entry.id}"`);
    }
    return errors;
}

function selfTest() {
    const base = { version: 1, cases: [{ id: "a", command: "true", required: true }] };
    const errors = [];
    if (validateManifest({ ...base, extra: true }).length === 0)
        errors.push("unknown manifest key was accepted");
    if (validateManifest({ version: 1, cases: [{ ...base.cases[0], extra: true }] }).length === 0)
        errors.push("unknown case key was accepted");
    if (evaluateResults(base, [{ id: "a", status: "passed", extra: true }]).length === 0)
        errors.push("unknown result key was accepted");
    if (evaluateResults(base, [{ id: "a", status: "skipped", skipReason: "host" }]).length === 0)
        errors.push("unmatched skip was accepted");
    if (evaluateResults(base, [{ id: "a", status: "skipped" }]).length === 0)
        errors.push("skip without skipReason was accepted");
    const xfail = { version: 1, cases: [{ id: "x", command: "true", expectedFailure: true }] };
    if (evaluateResults(xfail, [{ id: "x", status: "passed" }]).length === 0)
        errors.push("stale expected-failure was accepted");
    if (evaluateResults(xfail, [{ id: "x", status: "failed" }]).length !== 0)
        errors.push("expected-failure failed unexpectedly");
    if (evaluateResults(base, [{ id: "a", status: "passed" }]).length !== 0)
        errors.push("valid result was rejected");
    const expectedSkip = { version: 1, cases: [{ id: "s", command: "true", expectedSkip: true, skipReason: "host limitation" }] };
    if (evaluateResults(expectedSkip, [{ id: "s", status: "skipped", skipReason: "host limitation" }]).length !== 0)
        errors.push("expected skip was rejected");
    if (evaluateResults(expectedSkip, [{ id: "s", status: "passed" }]).length === 0)
        errors.push("expected skip that passed was accepted");
    if (evaluateResults(expectedSkip, [{ id: "s", status: "skipped" }]).length === 0)
        errors.push("expected skip without a skip reason was accepted");
    if (errors.length > 0)
        throw new Error(errors.join("; "));
    console.log("test manifest: self-test PASS");
}

const args = process.argv.slice(2);
const manifestArg = args.find((arg) => arg.startsWith("--manifest="));
const resultsArg = args.find((arg) => arg.startsWith("--results="));
const manifestPath = manifestArg ? resolve(manifestArg.slice("--manifest=".length)) : defaultManifest;
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

if (args.includes("--self-test"))
    selfTest();

if (args.includes("--check") || resultsArg) {
    const errors = resultsArg
        ? evaluateResults(manifest, JSON.parse(readFileSync(resolve(resultsArg.slice("--results=".length)), "utf8")))
        : validateManifest(manifest);
    if (errors.length > 0) {
        for (const error of errors)
            console.error("test manifest: FAIL " + error);
        process.exit(1);
    }
    console.log(`test manifest: PASS (${manifest.cases.length} case(s))`);
}
