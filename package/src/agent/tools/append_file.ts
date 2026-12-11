import { constants, existsSync } from "node:fs";
import { mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { buildStructuredDiff, structuredDiffFields } from "../../lib/values.js";
import { countChangedLines, unifiedDiff } from "../../lib/diff.js";
import { approveLargeEdit } from "./edit-approval.js";
import { assertNotSymlink, sandboxWritePath } from "./paths.js";
import { fileReceipt } from "./receipt.js";

import type { Tool } from "./types.js";
import { invalid, prepareWritePath, requiredString } from "./validate.js";

const APPEND_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0);

export const appendFileTool: Tool = {
    name: "append_file",
    requiresTrust: true,
    approvalHints: { mayRequireApproval: true },
    stateScope: "turn",
    revalidate: ["trust", "sandboxRoots"],
    prepare(call, ctx) {
        try {
            requiredString(call, "path");
            requiredString(call, "content");
        }
        catch (err: any) {
            return invalid(err.message);
        }
        return prepareWritePath(ctx.cwd, requiredString(call, "path"));
    },
    async execute(call, ctx) {
        const file = sandboxWritePath(ctx.cwd, requiredString(call, "path"));
        const content = requiredString(call, "content");
        const existed = existsSync(file);
        let beforeText = "";
        let beforeTruncated = false;
        if (existed) {
            try {
                beforeText = await readFile(file, "utf8");
            }
            catch {
                beforeTruncated = true;
            }
        }
        const diff = buildStructuredDiff(beforeText, beforeText + content);
        const unified = unifiedDiff(file, file, beforeText, beforeText + content, existed ? "update" : "add");
        diff.truncated = diff.truncated || beforeTruncated;
        const approvalDenied = await approveLargeEdit("append_file", call, ctx, file, unified, countChangedLines(beforeText, beforeText + content));
        if (approvalDenied)
            return approvalDenied;
        await mkdir(dirname(file), { recursive: true });
        assertNotSymlink(file);
        const handle = await open(file, APPEND_FLAGS, 0o666);
        try {
            const info = await handle.stat();
            if (info.nlink > 1)
                throw new Error("refusing to append to a hard-linked file: " + file);
            await handle.writeFile(content, "utf8");
        }
        finally {
            await handle.close();
        }
        const finalText = await readFile(file, "utf8").catch(() => beforeText + content);
        return {
            ok: true,
            output: `appended ${file}`,
            receipt: fileReceipt(file, finalText),
            sideEffects: existed ? { touched: [file] } : { created: [file] },
            ...structuredDiffFields(diff),
            diffs: [{ path: file, unified, ...diff }],
        };
    },
};
