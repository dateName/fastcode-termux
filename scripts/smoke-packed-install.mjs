#!/usr/bin/env node
/**
 * Install the packed npm artifact into a temporary prefix and run it.
 * This checks the release shape, not just the source tree.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pkgDir = join(root, "package");
const npmCli = process.env.npm_execpath;
const npm = npmCli ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
const npmArgs = npmCli ? [npmCli] : [];
const tmp = mkdtempSync(join(tmpdir(), "fastcode-packed-"));
const packDir = join(tmp, "pack");
const installDir = join(tmp, "install");
const home = join(tmp, "home");

function run(command, args, options = {}) {
    const result = spawnSync(command, args, {
        cwd: options.cwd ?? root,
        encoding: "utf8",
        env: { ...process.env, FASTCODE_HOME: home, ...(options.env ?? {}) },
        timeout: options.timeout ?? 120_000,
        shell: options.shell ?? false,
    });
    if (result.error)
        throw result.error;
    if (result.status !== 0)
        throw new Error(`${command} ${args.join(" ")} failed (${result.status})\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
    return result;
}

function fail(message) {
    console.error(`FAIL packed-install smoke: ${message}`);
    process.exitCode = 1;
}

try {
    const packageJson = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
    if (!existsSync(join(pkgDir, "dist", "cli.js")))
        throw new Error("package/dist/cli.js is missing; run npm run build first");
    mkdirSync(packDir, { recursive: true });

    run(npm, [...npmArgs, "pack", "--ignore-scripts", "--pack-destination", packDir], { cwd: pkgDir, shell: !npmCli && process.platform === "win32" });
    const tarballs = readdirSync(packDir).filter((name) => name.endsWith(".tgz"));
    if (tarballs.length !== 1)
        throw new Error(`expected one packed tarball, found ${tarballs.length}`);
    const tarball = join(packDir, tarballs[0]);

    run(npm, [...npmArgs, "install", "--prefix", installDir, "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline", tarball], { cwd: tmp, shell: !npmCli && process.platform === "win32" });
    const installed = join(installDir, "node_modules", ...packageJson.name.split("/"));
    for (const relative of [
        "dist/cli.js",
        "dist/lib.js",
        "dist/lib.d.ts",
        "dist/public/types.js",
        "dist/public/types.d.ts",
        "dist/agent/tool-contract.js",
        "dist/agent/tools/error-codes.js",
        "dist/agent/tools/receipt.js",
    ]) {
        if (!existsSync(join(installed, relative)))
            throw new Error(`packed install is missing ${relative}`);
    }

    const sdkPath = pathToFileURL(join(installed, "dist", "lib.js")).href;
    run(process.execPath, ["--input-type=module", "-e",
        "import(process.argv[1]).then((mod) => { if (typeof mod.runTask !== 'function') process.exit(2); }).catch((err) => { console.error(err); process.exit(3); });",
        sdkPath,
    ], { env: { FASTCODE_HOME: home } });

    const version = run(process.execPath, [join(installed, "dist", "cli.js"), "--version"], { env: { FASTCODE_HOME: home } });
    if (!version.stdout.includes(packageJson.version))
        throw new Error(`--version did not report ${packageJson.version}: ${version.stdout}`);
    const help = run(process.execPath, [join(installed, "dist", "cli.js"), "-h"], { env: { FASTCODE_HOME: home } });
    for (const needle of ["npm uninstall -g @datename/fastcode-termux", "npm install -g @datename/fastcode-termux@latest"]) {
        if (!help.stdout.includes(needle))
            throw new Error(`help is missing: ${needle}`);
    }
    console.log(`PASS packed-install smoke: ${packageJson.name}@${packageJson.version}`);
}
catch (error) {
    fail(error instanceof Error ? error.message : String(error));
}
finally {
    rmSync(tmp, { recursive: true, force: true });
}
