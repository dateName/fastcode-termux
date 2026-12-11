# 工具契约（工作树）

> 状态：2026-12-11，`0.1.9-beta.4` 工作树（GitHub prerelease 仍为 beta.3）；用于 48 工具入口/返回值契约。
> 本文只定义工具层契约；进程退出码仍以 `ERROR_SEMANTICS.md` 为准。

## 1. ToolResult

`ToolResult` 是工具层唯一事实来源，至少包含：

- `ok: boolean`
- `output: string`（模型/TUI 可见文本）
- `code?: ToolErrorCode`（失败时由 registry 补齐）
- `retryable?: boolean`（由错误码表派生）
- `hint?: string`
- `elapsedMs?: number`（实际执行耗时）
- `receipt?: { path, bytes, hash8 }`
- `receipts?: Array<{ path, bytes, hash8 }>`

写工具：

- `write_file` / `append_file` / `replace_in_file` / `copy_file` 返回单个 `receipt`
- `apply_patch` 返回 `receipts[]`（删除目标不生成 receipt）

## 2. receipt.hash8 契约

```text
hash8 = lowercase_hex(SHA-256(UTF-8 bytes of final file content))[0:8]
bytes = UTF-8 byte length of final file content
```

明确边界：

- 算法：SHA-256
- 编码：UTF-8
- 截取：前 8 个十六进制字符
- 输入：磁盘上最终文件内容，不是路径、diff 或工具输出
- 换行：不规范化；CRLF 与 LF 不同
- JSON：不做键排序/序列化规范化；按原始文本
- 空内容：合法，`hash8=e3b0c442`
- `hash8` 只是短指纹，不是安全校验或防篡改机制

黄金向量在 `scripts/smoke-test.mjs` 的 `[48] receipt hash8 golden vectors` 中固定。

## 3. 入参校验

registry 在 `prepare()` 前调用 `validateToolArgs`，按 `tool-schemas.ts` 检查：

- 未知键 → `INVALID_ARGS`
- 缺失 required → `INVALID_ARGS`
- 标量/数组/布尔类型错误 → `INVALID_ARGS`
- `minimum` / `maximum` 越界 → `INVALID_ARGS`
- 工具缺少 schema → fail-closed，拒绝执行

校验失败不执行工具，不产生 sideEffects。

## 4. 错误码

`agent/tools/error-codes.ts` 是错误码/errno/retryable 的单一源：

- 基础码：`ENOENT/EACCES/EEXIST/ENOTDIR/EISDIR/EXDEV/INVALID_ARGS/SANDBOX_DENY/APPROVAL_DENY/EGRESS_DENY/NOT_FOUND/ABORTED`
- 扩展码：`IO_FAILED/STORAGE_FULL/BUSY/TIMEOUT/UNAVAILABLE`
- `BUSY` / `TIMEOUT` / `UNAVAILABLE` 当前标记 `retryable=true`
- 未知错误 → `UNKNOWN`
- 工具失败不改变进程退出码

## 5. 帧字段

headless `tool_result` 转发：

- `retryable`
- `receipt` / `receipts`
- `elapsed_ms`

## 6. 验证

- `scripts/smoke-test.mjs`：10 组 hash8 黄金向量；write/append/replace/copy/apply_patch receipt；失败无 receipt；errno 矩阵；schema 名称一致性
- `scripts/cli-tests.test.mjs`：`protocol_error` exit 2；D3 其它终止路径
- `package/scripts/verify-artifacts.mjs --self-test`：5 个产物 + 4 个 marker 负向检查
- 当前计数：smoke **568/568**、CLI **36/36**、hook **13/13**、security **25/25**

## 7. 未决

- `rawRef` 模型侧路径尚未实现
- egress 是否扫描 `newText` / `diffs` / receipt 等结构化字段尚未定契约
- `toolCatalogHash` 当前只覆盖 name/trust/scope/revalidate，不含 schema
