#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { createRequire } from "node:module";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const defaultRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const argRoot = process.argv.find((arg) => arg.startsWith("--root="));
const root = argRoot ? resolve(argRoot.slice("--root=".length)) : defaultRoot;
const selfTestMode = process.argv.includes("--self-test");

function loadTypeScript() {
    const require = createRequire(join(root, "package", "package.json"));
    return require("typescript");
}
const ts = loadTypeScript();
const pkg = JSON.parse(readFileSync(join(root, "package", "package.json"), "utf8"));
const allowedPackages = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
]);
const builtinSet = new Set(builtinModules.flatMap((name) => [name, name.replace(/^node:/, "")]));
for (const name of builtinModules)
    builtinSet.add("node:" + name.replace(/^node:/, ""));

const APP_FILES = new Set(["app.ts", "cli-main.ts", "headless.ts", "index.ts"]);
const KERNEL_LAYERS = new Set(["agent", "session", "config"]);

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

function layerOf(relPath) {
    const rel = relPath.replace(/\\/g, "/");
    if (APP_FILES.has(rel) || rel.startsWith("commands/"))
        return "app";
    if (rel.startsWith("ui/"))
        return "ui";
    if (rel.startsWith("agent/"))
        return "agent";
    if (rel.startsWith("config/"))
        return "config";
    if (rel.startsWith("session/"))
        return "session";
    if (rel.startsWith("providers/"))
        return "providers";
    return "core";
}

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

function collectImports(file, source) {
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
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
            if (statSync(candidate).isFile()) {
                const rel = relative(sourceRoot, candidate).replace(/\\/g, "/");
                return { path: candidate, rel };
            }
        }
        catch {
            // try next candidate
        }
    }
    return undefined;
}

function ruleViolation(fromLayer, toLayer) {
    if (fromLayer === "agent" && toLayer === "ui")
        return { code: "AGENT_TO_UI", reason: "agent layer must not import UI" };
    if (fromLayer === "agent" && toLayer === "app")
        return { code: "AGENT_TO_APP", reason: "agent layer must not import app/commands" };
    if ((fromLayer === "config" || fromLayer === "session") && toLayer === "app")
        return { code: `${fromLayer.toUpperCase()}_TO_APP`, reason: `${fromLayer} layer must not import app/commands` };
    if ((fromLayer === "config" || fromLayer === "session") && toLayer === "ui")
        return { code: `${fromLayer.toUpperCase()}_TO_UI`, reason: `${fromLayer} layer must not import UI` };
    if (KERNEL_LAYERS.has(fromLayer) && toLayer === "providers")
        return { code: "KERNEL_TO_PROVIDER", reason: "kernel layer (agent/session/config) must not import provider transport" };
    return undefined;
}

function analyze(rootDir) {
    const sourceRoot = join(rootDir, "package", "src");
    const files = listSourceFiles(sourceRoot);
    const violations = [];
    let importCount = 0;
    for (const file of files) {
        const rel = relative(sourceRoot, file).replace(/\\/g, "/");
        const fromLayer = layerOf(rel);
        const source = readFileSync(file, "utf8");
        for (const item of collectImports(file, source)) {
            importCount += 1;
            const spec = item.specifier;
            if (isBuiltin(spec))
                continue;
            if (spec.startsWith(".")) {
                const resolved = resolveRelative(file, spec, sourceRoot);
                if (!resolved) {
                    violations.push({ file: rel, line: item.line, specifier: spec, code: "UNRESOLVED_IMPORT", reason: "relative import does not resolve to a source file" });
                    continue;
                }
                const targetLayer = layerOf(resolved.rel);
                const rule = ruleViolation(fromLayer, targetLayer);
                if (rule)
                    violations.push({ file: rel, line: item.line, specifier: spec, ...rule, target: resolved.rel });
                continue;
            }
            const pkgName = packageRootOf(spec);
            if (!allowedPackages.has(pkgName)) {
                violations.push({ file: rel, line: item.line, specifier: spec, code: "EXTERNAL_IMPORT_NOT_ALLOWED", reason: `package ${pkgName} is not in package.json dependencies/devDependencies` });
            }
        }
    }
    return { files: files.length, importCount, violations };
}

function runSelfTest() {
    const temp = mkdtempSync(join(tmpdir(), "fastcode-boundary-"));
    try {
        mkdirSync(join(temp, "package", "src", "agent"), { recursive: true });
        mkdirSync(join(temp, "package", "src", "ui"), { recursive: true });
        writeFileSync(join(temp, "package", "package.json"), JSON.stringify({ dependencies: {} }), "utf8");
        writeFileSync(join(temp, "package", "src", "ui", "view.ts"), "export const view = 1;\n", "utf8");
        writeFileSync(join(temp, "package", "src", "agent", "bad.ts"), 'import { view } from "../ui/view.js";\nexport const x = view;\n', "utf8");
        writeFileSync(join(temp, "package", "src", "agent", "external.ts"), 'import x from "not-allowed";\nexport const y = x;\n', "utf8");
        const result = analyze(temp);
        const codes = new Set(result.violations.map((item) => item.code));
        if (!codes.has("AGENT_TO_UI") || !codes.has("EXTERNAL_IMPORT_NOT_ALLOWED"))
            throw new Error("self-test failed: " + JSON.stringify(result.violations));
        console.log("boundary check: self-test PASS");
    }
    finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

if (selfTestMode)
    runSelfTest();

const result = analyze(root);
if (result.violations.length > 0) {
    for (const violation of result.violations)
        console.error(`boundary check: FAIL [${violation.code}] ${violation.file}:${violation.line} -> ${violation.specifier} (${violation.reason})`);
    console.error(`boundary check: ${result.violations.length} violation(s) in ${result.files} files`);
    process.exit(1);
}
console.log(`boundary check: PASS (${result.files} files, ${result.importCount} imports)`);
