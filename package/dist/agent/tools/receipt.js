import { createHash } from "node:crypto";
import { Transform } from "node:stream";
export function fileReceipt(path, content) {
    return {
        path,
        bytes: Buffer.byteLength(content, "utf8"),
        hash8: createHash("sha256").update(content, "utf8").digest("hex").slice(0, 8),
    };
}
export function hashTap() {
    const hash = createHash("sha256");
    let bytes = 0;
    let result;
    const stream = new Transform({
        transform(chunk, _encoding, callback) {
            bytes += chunk.length;
            hash.update(chunk);
            callback(null, chunk);
        },
    });
    return {
        stream,
        receipt(path) {
            if (!result)
                result = { path, bytes, hash8: hash.digest("hex").slice(0, 8) };
            return result;
        },
    };
}
