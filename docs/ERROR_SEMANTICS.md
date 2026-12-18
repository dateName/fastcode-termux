# 错误语义与退出码

> 状态：当前工作树 0.1.9-beta.5（未发布；上一版 0.1.9-beta.4 GitHub prerelease 已发布；工具层 2026-12-11）。本文是失败路径的权威说明；工具/守卫/审批细节仍以 `ARCHITECTURE.md`、`CONFIGURATION.md` 为准。

## 1. 原则

1. **业务结果看 `done.stop_reason`**；退出码只承担「进程级异常通道」。0=complete，1=CLI/用户错误，2=运行期非 complete，3=内部/未知。
2. **不把所有 `aborted` 统一成 130**。headless 走 `done(stop_reason=aborted)` 时为 2；若 lifecycle 先以 143 退出，143 属于信号码，不伪造为 2。
3. **`max_turns` 是运行期非成功终态**（退出码 2）；调用方仍应读 `done.stop_reason`，不能以“无 error 帧”判断成功。
4. **工具失败不改变退出码**。`tool_result.ok=false`（含审批拒绝、egress、沙箱、文件系统错误）是对话内可恢复结果，由模型决定下一步。
5. **fallback 写成功仍是成功，但不是原子成功**。`tool_result.ok=true` 且 `atomic:false` 表示 rename 不可用、走了 best-effort copy；退出码不变，TUI/headless 必须显示提示。

## 2. stopReason → 退出码

| stopReason | error.kind | 退出码 | 说明 |
|---|---|---|---|
| `complete` | — | 0 | 正常结束 |
| `max_turns` | — | 2 | 轮次上限；终态不产生 error 帧 |
| `token_budget` | `token_budget` | 2 | 预算耗尽 |
| `cost_budget` | `cost_budget` | 2 | 成本预算耗尽 |
| `loop_detected` | `loop_detected` | 2 | 重复调用终止 |
| `aborted` | `aborted` | 2 | 用户取消/信号；不统一 130 |
| `stream_error` | `stream_error` | 2 | 不可恢复的流/网络/配额错误 |
| `incomplete` | `incomplete` | 2 | 流提前结束；保留部分文本；缺 [DONE]/finish_reason 时按 incomplete（B2-04 已修） |
| `protocol_error` | `protocol_error` | 2 | 持续坏标记/坏参数，未能产出有效调用 |

`--ui plain` 与 `--ui json` 共用该映射；`plain` 的错误写 stderr，`json` 发 `error` 事件并以 `done.stop_reason` 收尾。
`cost_budget` 依赖 `model-meta` 的 `pricing`（内置已知模型或用户覆盖）；未知模型不会累计 `costUsd`。

### 2.1 native 参数与协议计数（2026-11-21 工作树）

- **参数修复**：`JSON.parse` 前做一次保守修复（尾逗号、未闭合字符串、缺 `}`/`]`、单元素数组包裹、已知数值/布尔字段的字符串形态）；仍失败则按错误处理，不构造无参调用。
- **native 参数失败**：写入 `tool_result{ok:false, code:"INVALID_ARGS"}`，工具**不执行**；连续 2 次 native 参数失败停止 `protocol_error`。
- **计数**：`consecutiveProtocolErrors` 在合法调用/正常完成轮清零；`max_turns` 仅当**最后一轮仍失败**时才改判 `protocol_error`。
- **错误归因**：`error` 事件可带 `detail`（最后一次具体协议/参数错误）；`protocol_error` 的 `finalText` 不再重复错误文案，避免 TUI/headless 双份。
- **未执行标记**：0 调用但围栏外正文含工具标记时，在可见文本追加“未执行”提示；围栏内示例不提示。该提示不写 notice/facts。
- `protocol_error` 退出码按 C2 为 2；与 D-27 旧口径不同。

### 2.2 工具参数与错误码（2026-12-11 工作树）

- registry 在 `prepare()` 前按 `tool-schemas.ts` 校验：未知键、缺失 required、标量/数组类型、min/max 不通过，或工具缺少 schema → `tool_result{ok:false, code:"INVALID_ARGS"}`，工具不执行。
- 错误码元数据单一源：`agent/tools/error-codes.ts`；errno 映射为 `ENOENT/EACCES/EEXIST/ENOTDIR/EISDIR/EXDEV` + `IO_FAILED(EIO)`、`STORAGE_FULL(ENOSPC/EDQUOT)`、`BUSY(EBUSY)`、`TIMEOUT(ETIMEDOUT)`、`UNAVAILABLE(EAGAIN/EMFILE/ENFILE/ENOMEM)`。
- registry 统一经 `normalizeToolResult` 收口：失败结果缺 code 时补 `UNKNOWN`，`retryable` 由码表派生（`BUSY/TIMEOUT/UNAVAILABLE=true`，其余当前为 false）；工具失败仍不改变进程退出码。
- 成功/失败的工具执行结果可带 `elapsedMs`；`write_file`/`append_file`/`replace_in_file`/`copy_file` 返回 `receipt{path,bytes,hash8}`，`apply_patch` 返回 `receipts[]`；shell 保留窗口截断返回 `droppedChars` 并写标记；>30K 输出由 runner 保存 raw 后附 `rawRef`/`raw://` 提示，`read_file` 经受控 `raw://` 入口只读当前会话自己的输出。
- shell 状态不新增 `status` 字段：`formatExec` 把池忙/超时/中止/失败映射到现有 `code`（`BUSY`/`TIMEOUT`/`ABORTED`/`UNKNOWN`），output 不再拼 `[done (exit N)]`/`[timeout]`；`retryable` 仍由 `TOOL_ERROR_META` 标注且不自动重试。

## 3. headless 信号

- `headless.ts` 注册 `SIGINT`/`SIGTERM`/`SIGHUP` 的 abort；但 `index.ts` 先安装 `lib/lifecycle.ts` 的进程守卫，信号可能先以 143 退出、headless 的 abort 处理器来不及运行（见 `AUDIT.md` §八 B2-11）。
- `--ui json` 由 `agent/event-stream.ts` 统一信封：`v:1`、`seq`、`ts`、`session_id`、`turn`；新增 `reasoning` 帧；保留 `loop_detected`（fingerprint/occurrences/warned）、`compaction`、`checkpoint`（turn/cwd/provider_id/model/active_files）与收尾 `summary`（tool_call_count/http_request_count/last_turn）（方案 §4 #138、#141）。`gate:ask`/`gate:decision`/`gate:error` 统一 `v:1`，入站仍兼容旧 `version`。
- `gate:ask` 的审批 diff：`diffs?: Array<{path,unified}>` 来自 `plan.files[].diff`；`diffstat` 为 `{files,lines,added,removed}`，旧消费端可忽略新增字段。
- `session_id` 契约：headless 默认写 `metadata` 级 session log（只写事实/计数），frame 与 log 的 id 同源；`FASTCODE_HEADLESS_SESSION_LOG=off/0` 时是本次 run 的临时 id；`redacted/full` 为显式层级。`resume` 且关闭 log 时取会话文件名。`last_fact_seq` 仅是本 run 的本地 checkpoint 序号，不宣称跨调用持久。
- `summary.http_request_count` 统计成功返回的模型请求轮数（`assistant_raw` 事件），不含 provider 内部 400 重发。
- 如果以后要把 SIGINT 映射为 130，必须在 headless 记录中断来源，而不是给所有 `aborted` 加 130。
- 未配对/中断的 tool result 仍保留可读文本 `[code=INTERRUPTED doNotRetry=true]`，同时在投影消息上写结构化 `code:"INTERRUPTED"` 与 `doNotRetry:true`；读 instrumentation 的调用方不需要再解析正文。

## 4. 会话写失败（degraded）

- `session.append()` 写失败时：stderr 提示一次、进程级 `degraded` 标志、返回 0；**不走 `pushSystem`**（否则会递归触发同一写入）。
- `close()` 在 degraded 或 `FASTCODE_SESSION_LOG=0` 时**跳过 projection / fsync / prune**：残缺 JSONL 不能被固化成「已验证副本」。
- `session.close()` 幂等：重复调用只写一条 `session_end`。

## 5. 审批

- **事件 ≠ 授权**。TUI 决策写 `approval` fact：`decision + scope + requestId + approvalKey`（sha256 前 8 位）；`trusted.json` 仍是授权状态，不由该 fact 推断。
- headless 默认写 `metadata` 级 session log；`FASTCODE_HEADLESS_SESSION_LOG=off/0` 时只发 `gate:decision` 帧（含 decision/error），不落盘。
- pending 是策略判定，不塞进同一个 fact；deny/feedback 的文本仍以 `tool_result` 呈现。

## 6. 方言检测

- 支持的文本方言：`<fastcode_tool>`、DSML、Hermes/Qwen `<tool_call>`、Mistral `[TOOL_CALLS]`、Kimi K2 section、Llama `<|python_tag|>` / 裸 JSON。
- 每个检测器都会写入 `detectedDialects`；**检测到标记但 0 调用 → `protocol_error`**，禁止记 `complete`。
- 不支持的外来标记只在「整段基本由标记构成」时报 `protocol_error`，并带稳定码 `UNSUPPORTED_DIALECT`（`ToolCallParseResult.errorCodes`）；长散文中的行首示例不报错（方案 §4 #142）。doctor 从最新 session facts 统计连续相同 `tool_call` 的最大次数（方案 §4 #140）。
- 方言/不支持标记且 0 调用时只报一次 `protocol_error` 并结束本轮，**不再注入 `protocol_error` tool_result 重发**；`<fastcode_tool>` 坏标记同一错误指纹最多重发 1 次，第二次直接 `protocol_error` 熔断。
- 只读 loop 阈值默认 5，且读写阈值都被 `window`（默认 5）钳制；先警告、第二次累计才终止。
- 参数归一：Hermes/Qwen 的 `arguments` 是对象；Mistral v11 的 `{` 同时是参数起始；Kimi 函数名从 `functions.{name}:{idx}` 提取；Llama 的 `parameters` 归一为 `arguments`。
- 终端 latch：stdio 后端收到 `done` 后忽略后续记录，避免结束后再追加工具调用。
- 触发面：Markdown 围栏（``` / ~~~）内的标记不解析、不 strip；方言标记只在行首或相邻工具段边界生效，行内示例保持文本（方案 §4 #127–#128）。
- 非流式 JSON：只有 `message.tool_calls` 映射为调用；`message.content` 经 `ChatChunk.suppressPseudoParse` 保持纯文本，不进入伪协议解析（方案 §4 #129）。
- native 降级判定：只有 4xx + tools/functions + unsupported/unknown/invalid 才降为 pseudo；`tool_calls must be followed by tool messages` 属 history 形状错误，修复配对后原协议重试一次（方案 §4 #131–#132）。
- 能力缓存：fallback/native 确认只写进程内 `rememberToolCapability`，不落 `config.json`，旧 `config.capabilities.toolCalling` 不再参与判定（方案 §4 #133、#146）。
- 双协议互斥：native 轮次不注入 `<fastcode_tool>` 语法段，也不解析文本标记；同一回复里的文本标记只作为可见内容（方案 §4 #143）。
- 可见文本：行内示例与围栏一样保留原文；只有行首/相邻调用段被剥离（方案 §4 #144）。跨方言调用按文本 offset 排序执行（方案 §4 #145）。
- headless 正常结束后调用 `cleanupProcesses()` 回收 resident shell；有残留 shell 也不会挂住进程（方案 §4 #147）。
- 非流式 400 重发：兼容参数（含 reasoning）每次请求最多再发一次，不链式叠加，总量 ≤2 次 HTTP（方案 §4 #139）。
- native 运行时降级后，后续请求的 system 同步切回 legacy 文本语法段，调用方自带的 system 前缀保留（方案 §4 #152）。
- 混排方言剥离时 boundary offset 以当前正在替换的字符串为准，跨方言调用不再留下可见标记（方案 §4 #151）。
- 400 响应体若自带 `400 Bad Request:` 前缀，provider 不再重复拼接（方案 §4 #150）。

## 7. 验收

- 验证计数见 `docs/VERIFICATION_BASELINE.md`（2026-11-27）；用例覆盖 degraded 会话、幂等 close、审批决策帧、probe 错误归因、incomplete error 事件、terminal latch、五种方言、`protocol_error` 熔断、只读 loop 终止（方案 §4 #123–#126）、围栏/行内示例、非流式 JSON、边界调用（方案 §4 #127–#130）、配对 400/native 结构判定/进程级能力缓存（方案 §4 #131–#133）、headless 不落盘/累计参数/非终块调用/usage 告警/汇总帧（方案 §4 #134–#138）、400 重发上限/doctor 重复计数/summary 请求数/方言比例与稳定码（#139–#142）、双协议互斥/行内可见/跨方言保序/旧 capabilities 忽略（#143–#146）、headless 回收/shell 退出码与 cwd/stdio 注册（#147–#149）、400 前缀去重/混排剥离无残留/降级 system 同步（#150–#152）、参数修复/native 无参不执行/连续失败计数/错误 detail/未执行标记提示、统一事件信封/session_id/turn/reasoning/gate v:1、pricing/source/costUsd、结构化 diff、指令发现/声明式权限/回滚边界/后置检查、外置插件 manifest/plan-todo/worktree。
- `typecheck` / `lint` / `build` / `verify:artifacts` 通过。
- Termux 真机与真实 provider 端到端仍待复跑。

## 8. H1 hooks 失败语义

- **默认关**：`RunOptions.enableHooks` 或 CLI `FASTCODE_HOOKS` 未启用时，不启动 host，失败语义与无 hooks 完全一致。
- **hook 内失败**：throw / load error / 软 1500ms / 硬 3000ms 只写 stderr（或 host stderr 转发），**不改变** `RunResult.status`、`stopReason` 或退出码。
- **非审批通道**：hook 返回 `block`/错误不会阻止工具执行，不能替代审批；工具结果不被 hook 修改。
- **收尾**：`on-run-complete` 在 wait/退出前等待 pending；硬超时 SIGKILL host 后 run 继续；headless/TUI 与 `runTask` 同一语义。

## 9. 0.1.9-beta.5 工作树增量

- **发送前校验**：system prompt 装配/校验失败（未解析 `{{var}}`、重复 section、NUL、超限）在 provider dispatch 前返回 `protocol_error`；`wire-messages` 非法消息/附件在 fetch 前拒绝（`UNSUPPORTED_ATTACHMENT` 等）。
- **请求检查点**：`beforeRequest` 写 `request_checkpoint`/checkpoint 失败时以 `stream_error` 终止且不调用 provider/工具。
- **取消**：工具派发前 abort 产出配对 history 的规范 `tool_result{ok:false,code:"ABORTED"}`；shell 取消/超时仍映射 `ABORTED`/`TIMEOUT`。
- **重复/重放**：重复输出 guard 默认 `warn` 只产生 notice/repetition fact 不截断；`stop` 模式以 `loop_detected` 终止；replay guard 仅抑制确认前重放前缀，不污染最终文本/history。
- **重试**：`runStream` 直接调用默认单次；runner 仅在显式有界 `maxRetries` 内重试，重试 attempt/delay/error 在 backoff 前写 durable `retry` fact；非有限重试数不循环。
- **max steps**：`RunOptions.maxStepsSummary` 开启时追加一次无工具文本总结，但终态保持 `max_turns`/exit 2；默认关闭。
- **事件 feed**：overflow/encoding 发明确 error frame 并返回 false；不支持版本/坏 JSON 由 `parseEventFrame` 明确拒绝；恢复历史带 `untrustedContext` 固定警告但不改变错误码。
