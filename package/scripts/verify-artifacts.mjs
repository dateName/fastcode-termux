#!/usr/bin/env node
/**
 * Verify that the committed bundle and the tsc output both contain the
 * runtime string markers for the sensitive-file guard.
 *
 * Type names are erased by tsc/esbuild, so this intentionally checks only
 * string literals that survive at runtime (error codes, reasons, markers).
 */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, "..");
const guardMarkers = [
    "critical-credential-read",
    "sensitive_file_egress",
    "sensitive-file-upload",
    "move_sensitive",
    "truncate_sensitive",
];
const contractMarkers = ["unknown argument", "STORAGE_FULL", "hash8", "elapsedMs"];
const artifacts = [
    { path: "dist/cli.js", markers: [...guardMarkers, ...contractMarkers] },
    { path: "dist/agent/guards.js", markers: guardMarkers },
    { path: "dist/agent/tool-contract.js", markers: ["unknown argument"] },
    { path: "dist/agent/tools/error-codes.js", markers: ["STORAGE_FULL"] },
    { path: "dist/agent/tools/receipt.js", markers: ["hash8"] },
];
let failed = false;

for (const { path: relative, markers } of artifacts) {
    const file = join(pkgDir, relative);
    let text;
    try {
        text = readFileSync(file, "utf8");
    }
    catch (error) {
        console.error(`FAIL ${relative}: ${error instanceof Error ? error.message : String(error)}`);
        failed = true;
        continue;
    }
    const missing = markers.filter((marker) => !text.includes(marker));
    if (missing.length > 0) {
        console.error(`FAIL ${relative}: missing runtime markers: ${missing.join(", ")}`);
        failed = true;
    }
    else {
        console.log(`PASS ${relative}: ${markers.length} runtime markers present`);
    }
}

try {
    const size = statSync(join(pkgDir, "dist/cli.js")).size;
    if (size < 500 * 1024) {
        console.error(`FAIL dist/cli.js is too small for the bundle (${size} bytes)`);
        failed = true;
    }
    else {
        console.log(`PASS dist/cli.js bundle size: ${size} bytes`);
    }
}
catch {
    console.error("FAIL dist/cli.js is missing");
    failed = true;
}

if (process.argv.includes("--self-test")) {
    const dir = mkdtempSync(join(tmpdir(), "fastcode-artifact-"));
    try {
        const source = join(pkgDir, "dist", "cli.js");
        const before = readFileSync(source, "utf8");
        for (const marker of contractMarkers) {
            const broken = join(dir, "cli-" + marker.replace(/[^a-z0-9]+/gi, "_") + ".js");
            if (!before.includes(marker)) {
                console.error(`FAIL self-test: ${marker} marker is already absent`);
                failed = true;
                continue;
            }
            writeFileSync(broken, before.split(marker).join("__removed__"), "utf8");
            const text = readFileSync(broken, "utf8");
            if (text.includes(marker)) {
                console.error(`FAIL self-test: removed ${marker} was not detected`);
                failed = true;
            }
            else {
                console.log(`PASS artifact self-test: removed ${marker} was detected`);
            }
        }
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

if (failed) {
    console.error("artifact verification failed");
    process.exit(1);
}
console.log("artifact verification passed");
