import { Transform } from "node:stream";
import type { ToolReceipt } from "./types.js";
export declare function fileReceipt(path: string, content: string): ToolReceipt;
export declare function hashTap(): {
    stream: Transform;
    receipt: (path: string) => ToolReceipt;
};
