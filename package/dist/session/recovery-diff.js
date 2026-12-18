import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { latestPlan } from "./plan.js";
export function classifyRecoveryAction(status, level) {
    if (status !== "done")
        return status === "in_progress" ? "revalidate" : "reexecute";
    if (level === "continue")
        return "skip";
    if (level === "revalidate")
        return "revalidate";
    return "reexecute";
}
function compareFile(entry) {
    try {
        const info = statSync(entry.path);
        if (!info.isFile())
            return { path: entry.path, status: "missing", expectedSha1_8: entry.sha1_8 };
        const actual = info.size > 8 * 1024 * 1024
            ? "large"
            : createHash("sha1").update(readFileSync(entry.path)).digest("hex").slice(0, 8);
        if (actual === "large" && entry.sha1_8 === "large")
            return { path: entry.path, status: "large", expectedSha1_8: entry.sha1_8, actualSha1_8: actual };
        return {
            path: entry.path,
            status: actual === entry.sha1_8 ? "same" : "changed",
            expectedSha1_8: entry.sha1_8,
            actualSha1_8: actual,
        };
    }
    catch {
        return { path: entry.path, status: "missing", expectedSha1_8: entry.sha1_8 };
    }
}
export function bindPlanCursor(plan, divergence) {
    if (!plan)
        return { items: [], canSkipDone: false };
    const items = plan.items.map((item) => {
        if (item.status !== "done")
            return { id: item.id, status: item.status, action: item.status === "in_progress" ? "revalidate" : "run" };
        if (divergence.level === "continue")
            return { id: item.id, status: item.status, action: "skip_verified" };
        if (divergence.level === "rerun" || divergence.level === "refuse")
            return { id: item.id, status: item.status, action: "reopen" };
        return { id: item.id, status: item.status, action: "revalidate" };
    });
    const done = items.filter((item) => item.status === "done");
    return { items, canSkipDone: done.length > 0 && done.every((item) => item.action === "skip_verified") };
}
export function buildRecoveryDiff(facts, stored, expected) {
    let activeFiles = [];
    for (const fact of facts) {
        if (fact?.type === "checkpoint" && Array.isArray(fact.activeFiles))
            activeFiles = fact.activeFiles;
    }
    const files = activeFiles.map(compareFile);
    const schemaChanged = Boolean(stored && stored.toolCatalogHash !== expected.toolCatalogHash);
    const modelChanged = Boolean(stored && stored.modelId !== expected.modelId);
    const cwdChanged = Boolean(stored && stored.cwdDigest !== expected.cwdDigest);
    const plan = latestPlan(facts);
    const reasons = [];
    if (cwdChanged)
        reasons.push("cwd changed since stored projection");
    if (schemaChanged)
        reasons.push("tool schema fingerprint changed");
    if (modelChanged)
        reasons.push("model changed");
    for (const file of files) {
        if (file.status === "missing")
            reasons.push(`artifact missing: ${file.path}`);
        else if (file.status === "changed")
            reasons.push(`artifact changed: ${file.path}`);
    }
    let level = "continue";
    if (cwdChanged)
        level = "refuse";
    else if (files.some((file) => file.status === "missing"))
        level = "rerun";
    else if (schemaChanged || modelChanged || files.some((file) => file.status === "changed"))
        level = "revalidate";
    return {
        level,
        reasons,
        files,
        schemaChanged,
        modelChanged,
        cwdChanged,
        plan: plan ? {
            done: plan.items.filter((item) => item.status === "done").length,
            pending: plan.items.filter((item) => item.status === "pending").length,
            in_progress: plan.items.filter((item) => item.status === "in_progress").length,
        } : null,
    };
}
