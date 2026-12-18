#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const defaultRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const argRoot = process.argv.find((arg) => arg.startsWith("--root="));
const root = argRoot ? resolve(argRoot.slice("--root=".length)) : defaultRoot;
const pkgDir = join(root, "package");
const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
const lockPath = join(pkgDir, "package-lock.json");
const require = createRequire(join(pkgDir, "package.json"));
const ts = require("typescript");
const builtinSet = new Set(builtinModules.flatMap((name) => [name, name.replace(/^node:/, "")]));
for (const name of builtinModules)
    builtinSet.add("node:" + name.replace(/^node:/, ""));

function packageRootOf(specifier) {
    if (specifier.startsWith("@")) {
        const parts = specifier.split("/");
        return parts.length >= 2 ? parts[0] + "/" + parts[1] : specifier;
    }
    return specifier.split("/")[0];
}
function isBuiltin(specifier) {
    return specifier.startsWith("node:") || builtinSet.has(specifier);
}
function listSourceFiles(dir) {
    if (!existsSync(dir))
        return [];
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory())
            out.push(...listSourceFiles(full));
        else if (/\.(ts|tsx)$/.test(entry.name))
            out.push(full);
    }
    return out;
}
function collectImports(file, source) {
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const imports = [];
    const push = (specifier, node) => {
        if (!specifier)
            return;
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        imports.push({ specifier, line: line + 1 });
    };
    const visit = (node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
            push(node.moduleSpecifier.text, node.moduleSpecifier);
        else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
            if (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))
                push(node.arguments[0].text, node.arguments[0]);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return imports;
}
function resolveRelative(fromFile, specifier, sourceRoot) {
    const base = resolve(dirname(fromFile), specifier);
    const candidates = [];
    if (/\.(js|jsx)$/.test(base)) {
        candidates.push(base.replace(/\.(js|jsx)$/, ".ts"));
        candidates.push(base.replace(/\.(js|jsx)$/, ".tsx"));
    }
    candidates.push(base);
    for (const ext of [".ts", ".tsx", ".js", ".jsx"])
        candidates.push(base + ext);
    for (const index of ["index.ts", "index.tsx", "index.js"])
        candidates.push(join(base, index));
    for (const candidate of candidates) {
        try {
            if (statSync(candidate).isFile())
                return candidate;
        }
        catch {
            // try next candidate
        }
    }
    return undefined;
}

function analyze(rootDir) {
    const violations = [];
    const packageJson = JSON.parse(readFileSync(join(rootDir, "package", "package.json"), "utf8"));
    const deps = packageJson.dependencies ?? {};
    const devDeps = packageJson.devDependencies ?? {};
    const runtimeDeps = new Set(Object.keys(deps));
    const devOnlyDeps = new Set(Object.keys(devDeps).filter((name) => !runtimeDeps.has(name)));

    const lock = existsSync(join(rootDir, "package", "package-lock.json"))
        ? JSON.parse(readFileSync(join(rootDir, "package", "package-lock.json"), "utf8"))
        : undefined;
    if (!lock)
        violations.push({ code: "LOCK_MISSING", file: "package/package-lock.json", line: 1, reason: "package-lock.json is missing" });
    else {
        const rootPackage = lock.packages?.[""] ?? {};
        for (const [name, version] of Object.entries(deps)) {
            if (rootPackage.dependencies?.[name] !== version)
                violations.push({ code: "LOCK_DRIFT", file: "package/package-lock.json", line: 1, reason: `root dependency ${name} differs from package.json` });
            if (!lock.packages?.[`node_modules/${name}`])
                violations.push({ code: "LOCK_MISSING_DEP", file: "package/package-lock.json", line: 1, reason: `lockfile has no node_modules/${name}` });
        }
        for (const [name, version] of Object.entries(devDeps)) {
            if (rootPackage.devDependencies?.[name] !== version)
                violations.push({ code: "LOCK_DRIFT", file: "package/package-lock.json", line: 1, reason: `root devDependency ${name} differs from package.json` });
            if (!lock.packages?.[`node_modules/${name}`])
                violations.push({ code: "LOCK_MISSING_DEP", file: "package/package-lock.json", line: 1, reason: `lockfile has no node_modules/${name}` });
        }
    }

    const sourceRoot = join(rootDir, "package", "src");
    if (!existsSync(join(sourceRoot, "index.ts")))
        violations.push({ code: "ENTRY_MISSING", file: "package/src/index.ts", line: 1, reason: "CLI entry source is missing" });
    if (!existsSync(join(sourceRoot, "lib.ts")))
        violations.push({ code: "SDK_ENTRY_MISSING", file: "package/src/lib.ts", line: 1, reason: "SDK entry source is missing" });
    if (!existsSync(join(rootDir, "package", "bin", "fastcode.mjs")))
        violations.push({ code: "BIN_MISSING", file: "package/bin/fastcode.mjs", line: 1, reason: "bin shim is missing" });
    if (!existsSync(join(rootDir, "package", "scripts", "build.mjs")))
        violations.push({ code: "BUILD_SCRIPT_MISSING", file: "package/scripts/build.mjs", line: 1, reason: "build script is missing" });
    else {
        const buildScript = readFileSync(join(rootDir, "package", "scripts", "build.mjs"), "utf8");
        if (!buildScript.includes("index.ts") || !buildScript.includes("cli.js"))
            violations.push({ code: "ENTRY_GRAPH_DRIFT", file: "package/scripts/build.mjs", line: 1, reason: "build script no longer points at src/index.ts -> dist/cli.js" });
    }
    if (!Array.isArray(packageJson.files) || !["bin", "dist", "src"].every((entry) => packageJson.files.includes(entry)))
        violations.push({ code: "PACKAGE_FILES_DRIFT", file: "package/package.json", line: 1, reason: "files must include bin, dist, src" });
    if (existsSync(join(sourceRoot, "lib.ts"))) {
        const libText = readFileSync(join(sourceRoot, "lib.ts"), "utf8");
        if (/from\s+["']\.\/index(?:\.js)?["']/.test(libText))
            violations.push({ code: "SDK_IMPORTS_CLI", file: "package/src/lib.ts", line: 1, reason: "lib.ts must not import the CLI entry" });
    }

    for (const file of listSourceFiles(sourceRoot)) {
        const rel = relative(sourceRoot, file).replace(/\\/g, "/");
        const source = readFileSync(file, "utf8");
        for (const item of collectImports(file, source)) {
            const spec = item.specifier;
            if (isBuiltin(spec))
                continue;
            if (spec.startsWith(".")) {
                if (!resolveRelative(file, spec, sourceRoot))
                    violations.push({ code: "ENTRY_IMPORT_UNRESOLVED", file: `package/src/${rel}`, line: item.line, specifier: spec, reason: "relative import does not resolve to a source file" });
                continue;
            }
            const rootPkg = packageRootOf(spec);
            if (!runtimeDeps.has(rootPkg)) {
                const code = devOnlyDeps.has(rootPkg) ? "RUNTIME_DEP_DEV_ONLY" : "RUNTIME_DEP_MISSING";
                violations.push({ code, file: `package/src/${rel}`, line: item.line, specifier: spec, reason: `runtime import ${rootPkg} is not in package.json dependencies` });
            }
        }
    }
    return violations;
}

function selfTest() {
    const temp = mkdtempSync(join(tmpdir(), "fastcode-build-graph-"));
    try {
        mkdirSync(join(temp, "package", "src"), { recursive: true });
        mkdirSync(join(temp, "package", "bin"), { recursive: true });
        mkdirSync(join(temp, "package", "scripts"), { recursive: true });
        writeFileSync(join(temp, "package", "package.json"), JSON.stringify({ dependencies: { ok: "^1.0.0" }, files: ["bin", "dist", "src"] }), "utf8");
        writeFileSync(join(temp, "package", "package-lock.json"), JSON.stringify({ packages: { "": { dependencies: { ok: "^1.0.0" } }, "node_modules/ok": { version: "1.0.0" } } }), "utf8");
        writeFileSync(join(temp, "package", "src", "index.ts"), 'import { helper } from "./helper.js";\nexport const main = helper;\n', "utf8");
        writeFileSync(join(temp, "package", "src", "helper.ts"), "export const helper = 1;\n", "utf8");
        writeFileSync(join(temp, "package", "src", "lib.ts"), "export const sdk = 1;\n", "utf8");
        writeFileSync(join(temp, "package", "bin", "fastcode.mjs"), "export {};\n", "utf8");
        writeFileSync(join(temp, "package", "scripts", "build.mjs"), 'const entry = "src/index.ts"; const out = "dist/cli.js";\n', "utf8");
        const clean = analyze(temp);
        if (clean.length > 0)
            throw new Error("self-test clean fixture failed: " + JSON.stringify(clean));
        writeFileSync(join(temp, "package", "src", "bad.ts"), 'import "dev-only";\n', "utf8");
        const bad = analyze(temp);
        if (!bad.some((item) => item.code === "RUNTIME_DEP_MISSING"))
            throw new Error("self-test missing runtime dependency was not detected: " + JSON.stringify(bad));
        console.log("build graph check: self-test PASS");
    }
    finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

if (process.argv.includes("--self-test"))
    selfTest();

const violations = analyze(root);
if (violations.length > 0) {
    for (const violation of violations)
        console.error(`build graph check: FAIL [${violation.code}] ${violation.file}:${violation.line} -> ${violation.specifier ?? ""} (${violation.reason})`);
    console.error(`build graph check: ${violations.length} violation(s)`);
    process.exit(1);
}
console.log("build graph check: PASS");
