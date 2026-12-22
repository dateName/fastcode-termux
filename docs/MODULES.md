# 模块职责表

一行一个模块。依赖列只列项目内相对依赖（不含 node 内置与第三方包）。
源码在 `package/src/`，`package/dist/` 是构建产物，不要直接改。

## 目录契约（L0）

- **新增/删除 `package/src/**/*.ts` 必须同步本表**；未登记的文件视为结构缺口。
- 每行写清**依赖方向**（`A → B` 表示 A 依赖 B）；新增跨层依赖必须在“职责”里说明理由。
- 允许的层：入口（`index/cli-main/app/headless`）→ 编排（`agent`）→ 领域（`providers/session/patch/skills/plugins`）→ 基础（`config/lib/types`）。
- 已知受控上行：`config/store → agent/policy/defaults`（defaults 零依赖，避免 config 加载 guards）；`lib/diagnostics → 各层`（诊断聚合，属于应用级探针）。
- 目录搬迁不在 L0–L2 范围；见 `docs/ERROR_SEMANTICS.md` 与项目根 `AGENTS.md` 的交付约束。

## bin 与入口

| 文件 | 职责 | 依赖 |
|---|---|---|
| bin/fastcode.mjs | 优先 import 自包含 `dist/cli.js`，回退 `dist/index.js` / `src/index.ts`；缺依赖时打印修复指引 | dist/cli.js, dist/index.js, src/index.ts |
| src/index.ts | 调用 CLI，非 TUI 子命令直接返回；否则检查 TTY 后加载 Ink/React/App | cli, ink, react, app |
| src/cli-main.ts | 参数解析；provider/model/config/sessions/resume/trust/skills/doctor/update（改名避免 tsc 产物覆盖 dist/cli.js bundle）；`resume` 无 id 时用终端 raw-key 选择器（↑/↓、1–9、Enter、Esc），非 TTY 回退最近一条 | skills, store, paths, providers, diagnostics, session/log, session/projection |

## 界面层

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/app.ts | TUI 主组件：消费 runner 事件、transcript、输入/选择器、斜杠命令分发；保存最近 tool_result 供 `/expand <id>` 重放输出与 diff；稳定 UI 折叠普通输出但不折叠编辑类工具；统一 provider → model → key 配置流程并暂存至确认；审批 feedback 文本等待与 Esc 取消 | runner, session, commands, providers, config/store, ui |
| src/ui/Banner.ts | 启动横幅（稳定 UI 下不动画） | 无 |
| src/ui/Message.ts | 消息气泡；Markdown 渲染缓存（不 memo，避免终端 resize 后宽度不更新） | lib/markdown |
| src/ui/DiffPreview.ts | unified diff 三色渲染；默认按完整 hunk 截断，不再按行硬切；超出时提示 `/expand <id>` 查看完整输出 | 无 |
| src/ui/Prompt.ts | 输入框与斜杠自动补全；`showCursor` 常开 | ink-text-input, commands/index |
| src/ui/Spinner.ts | 思考动画（stable 模式低频） | 无 |
| src/ui/Picker.ts | 模型/服务商/effort 选择器 | ui/picker-window |
| src/ui/picker-window.ts | Picker 9 行窗口分页与当前页编号计算 | 无 |
| src/ui/StatusBar.ts | 服务商/模型/用量/effort/平台；compact 布局 effort 只渲染一次 | lib/platform |
| src/ui/TrustGate.ts | 首次信任确认 | ink |

## 编排层

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/agent/runner.ts | 纯 async generator：压缩、预算、协议选择、工具执行、loop detection、checkpoint、abort；请求前 `pairToolMessages`，写入 tool 消息前按 `toolMessageLimit` 兜底，提前 break 时为未执行调用补 tool 占位；native 参数修复失败不执行工具，连续协议错误在合法轮清零，`protocol_error` 带 `detail`；`beforeCompaction` 在替换 history 前提供轻量 `compaction_checkpoint` 信息；工具结果经 `context-budget` + `raw-output` 处理 50K token preview/rawRef | stream, registry, guards, compaction, context-budget, model-meta, net, tools, session/projection, lib/values |
| src/agent/registry.ts | 工具注册表；startup 契约断言；`validateToolArgs` → prepare → egress → approve → execute → `normalizeToolResult` → post-write check（仅 write/append/replace/apply_patch/copy）；shell Hard Block 后、soft-gate 前检查 trust；toolCatalogHash | config/trust, guards, tools/index, tool-contract, tools/error-codes, policy/egress, check-loop |
| src/agent/policy/egress.ts | 纯 egress 策略：敏感路径/内容标记/预算；audit/block/off；denyPaths/denyGlobs；registry 出口判定；路径目标经 `realpathOf` 解析 | guards, tools/types, lib/realpath |
| src/agent/policy/defaults.ts | egress 默认值/类型；供 config/store 使用，避免加载 guards | 无 |

## 领域层：agent / 工具

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/agent/tools.ts | 兼容门面：re-export registry/runAgentTool/类型 | registry |
| src/agent/tools/index.ts | 15 个工具注册 | 各工具 |
| src/agent/tools/types.ts | Tool/ToolCtx/ToolResult/StateScope/Revalidate/SideEffects/ToolErrorCode/ToolReceipt；结构化 code/retryable/hint/elapsedMs/truncated/行字节统计；`receipt(s)` 与 `diffs` 多文件结构化 diff | lib/values |
| src/agent/tools/paths.ts | sandboxPath、sandboxWritePath、assertNotSymlink、allowedRoots、realpathOf（re-export）、sharedDirs；原子写入已移至 `lib/atomic-file.ts` | config/store, lib/platform, lib/realpath |
| src/agent/tools/readers.ts | read/list/grep/walk；行区间读取先按字节预算裁剪、read_many 总预算/逐文件错误隔离/UTF-8 码点边界/提示计入预算、grep glob 与 regex 安全上限/context/maxResults、超长命中行裁剪 500 字节、读取上限 | ignore, limits, lib/glob |
| src/agent/tools/validate.ts | 参数校验、preparePath、prepareWritePath | paths |
| src/agent/tools/shell.ts | shell 工具 + 后台 session 轮询 | shell-session |
| src/agent/tools/apply_patch.ts | ?? patch ????async??review pending ? fail closed????????? `diffs`?? `unified`??? `applied.files[].diff`??fallback ??? `atomic:false` | patch/*, lib/values, lib/atomic-file |
| src/agent/tools/{read_file,read_many,write_file,append_file,copy_file,delete_file,list_files,make_dir,move_path,grep,replace_in_file,stat_path,pwd}.ts | 单工具实现；声明 stateScope/revalidate；结构化错误码与 sideEffects；read_file offset/limit、read_many 预算、grep 过滤、replace 计数、copy overwrite、delete recursive、move EXDEV 回退；write/append/copy/replace 目标用 `sandboxWritePath`；write/copy/replace 经 `lib/atomic-file` 原子写（O_NOFOLLOW、FUSE 回读/backup、断开硬链接），append 保持 append 语义并拒绝 `nlink>1`；write/append/replace 返回 oldText/newText/changedStartLine/行数/diffTruncated；write/append/replace/copy 返回 receipt，apply_patch 返回 receipts | paths/readers/validate/receipt, lib/values |
| src/agent/protocol.ts | `<fastcode_tool>`/DSML/Hermes-Qwen/Mistral/Kimi/Llama 解析与剥离；`isCallBoundary` 只检查 256 字符后缀；`detectedDialects`；`hasUnexecutedToolMarkup`（围栏外未执行标记）；formatToolResults；AGENT_SYSTEM_PROMPT；检测到标记但 0 调用返回 errors，strip 只删已识别的良构块 | 无 |
| src/agent/protocol-mode.ts | legacy/native/auto 选择；能力缓存；400/422/501 + tool/function 结构降级判定 | model-meta |
| src/agent/tool-schemas.ts | 原生 function-calling JSON schema（15 工具）；也是 `validateToolArgs` 与 `/tools` 的单一源 | types |
| src/agent/tool-contract.ts | registry 前置参数校验：未知键/缺失 required/类型/min/max；失败返回 INVALID_ARGS | tool-schemas, tools/types |
| src/agent/tools/error-codes.ts | 错误码/errno/retryable 单一源；失败结果 `normalizeToolResult` 补 code/retryable | tools/types |
| src/agent/tools/receipt.ts | 写后 receipt：`fileReceipt`（path/bytes/hash8）与流式 `hashTap` | tools/types |
| src/agent/guards.ts | 三态危险命令判定；Hard Block/Soft Gate；声明式 shell 权限只作用于 Soft Gate；只读/副作用判定；指纹归一化；FASTCODE_LOOP_EXEMPT | shell-ast, policy/permissions |
| src/agent/policy/permissions.ts | 声明式 shell 权限：全局 config + trusted 项目 `.fastcode/permissions{,.local}.json`；allow/deny glob（`/.../` 可选 regex，绝对 glob 不误判，regex 512 字符/嵌套量词上限），只作用于 Soft Gate；read/edit 尚未实现 | config/store, config/trust, lib/glob |
| src/agent/check-loop.ts | post-write check：静态命令、`FASTCODE_CHECK_FILES`、超时进程树终止、redact、8KB 输出 | process-tree, child-env, tools/types |
| src/agent/shell-ast.ts | 纯 JS `bash-parser` 第二意见；只做 hard 升级；`-c`/`find -exec`/`eval/source/.`/同段赋值 | bash-parser |
| src/agent/approval.ts | ApprovalRequest/Decision?? `patchDiffs` ??? unified diff???? option id??????plain ?????feedback ?????????? fail-closed | ? |
| src/agent/approval-store.ts | once/session/always 作用域；session 内存；always 绑 catalogHash | approval, trust, guards |
| src/agent/approval-native.ts | termux-dialog sheet resolver；feedback 用 termux-dialog text 收集原因；code/index 严格映射，缺失/超时回落 | approval |
| src/agent/approval-json.ts | NDJSON gate:ask/decision schema、`v:1` 版本与错 id/畸形校验（入站兼容旧 `version`）；feedback 要求 input 并回传用户文本 | approval |
| src/headless.ts | `--ui json` / 非 TTY plain 的无线程 TUI 运行器；默认写 `metadata` 级 session log（`FASTCODE_HEADLESS_SESSION_LOG=redacted|full|off` 可选；`1` 映射 redacted），frame 与 log 共享 session_id；NDJSON 由 `agent/event-stream.ts` 统一信封（v/seq/ts/session_id/turn）、reasoning/tool_call/tool_result/egress_denied/gate/notice（plain 写 stderr）；error 事件写 stderr/JSON 并使失败退出码非 0；接 `onProtocolFallback`/`onNativeOk` 持久化能力 | runner, providers, approval-json, protocol-mode, config/store, event-stream |
| src/agent/event-stream.ts | `EventStream` 统一 NDJSON 信封与 `serializeAgentEvent`；reasoning 帧；session_id/turn；seq 单调；容量/编码错误帧；v1 conformance；cloneEventPayload/eventTags/filterEventsByTag；TUI 直接消费 AgentEvent，JSON 消费本序列化器 | runner（type）、approval-json |
| src/agent/limits.ts | 边产边截断的工具输出缓冲；`toolMessageLimit`/`boundToolMessage` 作为单条 tool 消息硬上限 | 无 |
| src/agent/context-budget.ts | 工具结果 50K token 预算（env 可配）、head/tail preview 与按行裁剪；runner native/legacy 两路径复用；不负责 raw 落盘/hint | lib/model-meta |
| src/agent/tool-result-pruner.ts | L1 无模型旧工具结果清理：只清最新 user 前、超过阈值的 native `role:"tool"`；保留最近 N 与 write/edit diff 工具；placeholder 带工具/目标/字符/rawRef；返回 `PrunedToolResultEntry[]` 供 `tool_result_cleared` 持久化 | lib/model-meta, policy/sensitive |
| src/agent/stream.ts | runStream：idle 超时、retryStream（默认单次/显式有界重试）、incomplete；onRetry/retryEvents；可选 ReplayGuard/keepalive；语义折叠委托 StreamAssembler；`capabilities.retryable:false` 时不重放 | lib/net, types, stream-events, replay-guard |
| src/agent/stream-events.ts | `StreamEvent` 闭集（text/thinking/tool-call/usage/turn-end）；唯一 `StreamAssembler`；`chunkToStreamEvents` 适配旧 ChatChunk；`assertNever` 穷尽检查；usage 重复告警去重 | types, lib/values |
| src/agent/compaction.ts | token 阈值（ratio×window 与 window-reserve 取小）/ heap 强制压缩；`selectCompactionSlice` 供模型摘要路径复用切点；支持 `summaryOverride`（模型摘要经 maxSummaryTokens 截断）与本地默认摘要；短历史动态减少保留尾部以压缩中间消息；`safeTailStart` 避开 tool call/result 配对与 legacy 工具结果并保护最新用户请求；`firstKeptSeq` 游标；`minReclaimTokens` no-op 保护；`skipReason`（disabled/below_threshold/no_safe_range/min_reclaim_not_met）与 `summaryWriteFailed`/`archiveWriteFailed` 诊断；`maxConsecutiveCompactionFailures`（默认 3，`FASTCODE_COMPACTION_FAILURE_LIMIT`）供 runner breaker；`isContextOverflowError` 分类；摘要落盘（`summary-*.md`）与被丢弃完整中间历史的脱敏归档（`summary-*.archive.md`，`archiveRef`，摘要 marker 带 Archive file）；旧文件清理；Notes/Outcomes 优先与 limit marker；server-aware 互斥；摘要采样 64KB、collectFiles 有界、无进展熔断瘦身超限 tool/user 消息 | model-meta, config/paths |
| src/agent/process-tree.ts | 兼容 re-export；实现已移至 `lib/process-tree.ts` | lib/process-tree |
| src/agent/shell-session.ts | 两条路径：resident `sh -s` 池（默认 2，`/threads` ≤128，子 shell 隔离、池满排队）与 one-shot（`FASTCODE_MAX_SPAWN_PER_TURN` 预算、满额立即失败）；每个 job 保留最近 256KB 输出；后台输出隔离、`shutdownShellsAsync`、增量轮询、/jobs /kill 数据源 | process-tree |
| src/agent/ignore.ts | .fastcodeignore、默认忽略、二进制识别；文件 ≤256KB、规则 ≤2000、单条 glob ≤256 字符且 `**` ≤4 | 无 |
| src/agent/guard-config.ts | loop/shell 默认配置与 `FASTCODE_LOOP_*`/`FASTCODE_SHELL_TIMEOUT_MS` 环境解析 | 无 |
| src/agent/repetition-guard.ts | 有界尾窗重复单元检测；`FASTCODE_REPETITION_GUARD=warn|stop|off`、`MIN_REPEATS`/`MIN_CHARS`；输出 RepetitionHit 诊断 | 无 |
| src/agent/replay-guard.ts | 长间隔重放暂存：gapMs/confirmChars/minEmitted/keepaliveMs；确认前不重复释放前缀、keepalive、flush/reset | 无 |
| src/agent/summary-request.ts | cache-safe summary request builder：原样保留 history/system/tools 前缀，只在尾部追加一条 summary instruction；携带稳定 promptCacheKey；不重排/不裁剪共享前缀 | types |
| src/agent/cache-policy.ts | prompt cache 断点确定性策略：tools→system 首/末→tail，4 预算，manual hints 优先保留；`promptCacheKeyFor` 按 provider/model/system/toolNames 生成稳定前缀 key，`promptCachingEnabled` 读 `FASTCODE_PROMPT_CACHE` | node:crypto |
| src/agent/prompt-assembly.ts | system prompt 固定 section 顺序/extra 排序；非法/重复/未解析变量/NUL/超限在发送前失败 | 无 |
| src/agent/wire-messages.ts | provider wire 边界校验/剥离内部字段；role/content/toolCall/toolResult/attachment（mediaType/path/uri）；支持 provider 拒绝附件 | 无 |
| src/agent/token-pressure.ts | canonical request envelope 哈希；从 durable facts 重放 token pressure，仅同 envelope 复用 provider usage | lib/model-meta, session/projection |

## 领域层：patch

| 文件 | 职责 |
|---|---|
| src/patch/parse.ts | Begin/End、Add/Delete/Update/Move、hunk 解析 |
| src/patch/plan.ts | 沙箱/符号链接检查、CRLF/mode 记录、三级模糊匹配、per-file diff、review |
| src/patch/apply.ts | async tmp+O_NOFOLLOW+fchmod；commit 委托 `lib/atomic-file`；多文件失败 async 回滚；mode 告警 |

## 领域层：session

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/session/log.ts | append-only 事实流；seq；checkpoint；close(reason/compaction) + session_end/projection + best-effort fsync；`approval` 决策事实（含 source）；幂等 close；写失败 stderr + degraded，degraded/日志关闭时跳过 projection/prune；`listSessions` 汇总时间、消息数、cwd、provider/model，并纳入 projection-only 会话；fsync 分层；未闭合扫描；JSONL 0600；剪枝时清理 summary 引用；启动时 best-effort 清理过期 raw artifact；单条 entry 超软告警阈值时 stderr 告警但不截断（`largeEntryWarnings()`） | config/paths, agent/compaction, session/raw-output |
| src/session/projection.ts | 事实→消息；fold 工具载荷、cleared/revert 重置、`tool_result_cleared` 占位应用、未配对 tool_call 补全，并为中断结果写结构化 `code=INTERRUPTED` / `doNotRetry=true`；投影 200KB 硬上限（含 `toolCalls[].arguments` 截断）；dropped marker；fingerprint；resume；summaryRef 限 sessions 内且 ≤256KB；`RecoveryDecision.summaryCursor` 暴露最新 compacted 的 keepMessages/firstKeptSeq/dropped 区间/archive/recovery | session/log, agent/registry, agent/protocol, config/paths, session/recovery-validation |
| src/session/actions.ts | `applyRevert` / `applyPlan`：追加 fact 后统一重建 projection，供 TUI 只发意图；避免 app 内重复 `resumeSession` | session/log, session/projection, session/plan |
| src/session/instructions.ts | 发现 AGENTS.md/FASTCODE.md（global/项目根/cwd 链），同名近层覆盖远层，32KB/文件（UTF-8 字节）、96KB 总量，生成 system 注入文本与 hash | config/paths |
| src/session/plan.ts | `plan` fact 归一化、最新计划、`[plan]` 格式化；投影保护 | 无 |
| src/session/worktree.ts | git worktree create/list/diff/apply/remove；记录 `fastcode.base`/`fastcode.lastApplied`，diff/apply 含 committed+staged+binary，`--commit` 支持增量重复 apply，未跟踪只提示 | config/paths |
| src/session/recovery-diff.ts | 工件漂移矩阵（same/changed/missing/large）+ schema/model/cwd/plan divergence；plan cursor 绑定校验；`classifyRecoveryAction(skip/revalidate/reexecute)` | session/plan |
| src/session/recovery-validation.ts | 恢复前校验 session_start/checkpoint schemaVersion/256KB 配额/activeFiles 200/路径 containment/completion 状态；校验 v2 compact request_checkpoint 的 history/system hash 格式、messageCount、toolNames、fact seq 区间存在性及 delta checkpoint 引用（legacy-full 兼容跳过） | node:path, session/request-checkpoint |
| src/session/project-checkpoint.ts | `sessions/checkpoints/<cwdDigest>.json` 读写清；version/cwd/sessionFile containment 校验；checkpoint()/close 自动持久化 | config/paths |
| src/session/context-refs.ts | 显式上下文引用：数量/长度限制、路径穿越/危险 URI 拒绝、确定性 hash、Object.freeze、不读取文件内容 | 无 |
| src/session/ownership.ts | session 执行所有权：active/join/wake/interrupt/waitForWake/release/awaitIdle；只允许当前 owner 中断/唤醒 | 无 |
| src/session/step-ledger.ts | 逻辑步骤幂等：同 stepId+idempotencyKey 完成后回放结果不重复副作用；异常清理 running | 无 |
| src/session/raw-output.ts | 大输出 spill：rawRef+sidecar sha1_8、redaction、路径 containment、失败结构化 hint、artifact verify；`force` 用于 50K token offload 时即使低于 30K 字符也落盘；`cleanupExpiredRawOutputs` 按 mtime 清理过期普通文件（默认 30 天、0 关闭、不跟随 symlink；被所属 session JSONL 引用的 artifact 保护不删） | agent/policy/sensitive |
| src/session/request-checkpoint.ts | request_checkpoint v2 双模式（compact 默认/full 可选）：system/history hash、messageCount、fact seq 区间/增量引用；旧 v1/无 mode 识别为 legacy-full；append 失败不更新引用状态 | agent/policy/sensitive |
| src/session/context-ledger.ts | 从 facts 增量折叠 working ledger：goals/decisions/done/pending/verified/unverified/current/coveredSeq；忽略已覆盖 seq 防重复；脱敏/裁剪；辅助 compaction_checkpoint，不替代 facts | agent/policy/sensitive, session/plan |
| src/session/usage-report.ts | 从 usage/compact request_checkpoint facts 聚合 requests/input/output/cached/cacheWrite/reasoning/cost/unknown 请求与 hit rate；`cacheMissReason` 比较最近两个 checkpoint 的 system/toolNames/messageCount/historyHash 给出诊断（不改变请求） | 无 |

## 领域层：服务商

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/providers/index.ts | PROVIDERS 注册与 probe；`probeProviderDetailed` 返回 `{ok, reason, status}`；解析 baseUrl 占位符，使用 `provider.modelsPath`，`null` 不误报 offline | 各 provider, spec |
| src/providers/spec.ts | URL 模板、pathParams/query、auth 头纯函数；占位符缺失抛错 | 无 |
| src/providers/openaiCompatible.ts | chat/completions 流；URL/头经 spec 参数化；方言重试；tool_calls 归并；idempotency-key；能力开启时发送稳定 `prompt_cache_key`；usage 分桶 `cachedInputTokens`/`reasoningTokens` 等并结合 staticModels + providerId-aware model-meta pricing 计算 costUsd（无 pricing 标 `costUnknown`）；缺 `[DONE]`/`finish_reason` 抛 `IncompleteStreamError`；错误正文脱敏 | lib/http, lib/native-tools, lib/model-meta, spec, child-env |
| src/providers/anthropic.ts | Claude Messages API（伪协议工具）；带 `promptCacheKey` 时 system 转 `cache_control:{type:"ephemeral"}` 块；usage 区分 input/cache_read/cache_creation/output，未知 pricing 标 `costUnknown`；缺 `message_stop` 抛 `IncompleteStreamError` | lib/http, lib/net |
| src/providers/{openai,google,deepseek,openrouter,groq,mistral,xai,moonshot,zhipu,qwen,ollama,custom}.ts | 13 内置 provider 配置；`custom` 支持 `FASTCODE_AUTH_HEADER`/`FASTCODE_AUTH_PREFIX`/`FASTCODE_EXTRA_HEADERS` | openaiCompatible |
| src/providers/catalog.ts | 42 个 OpenAI 兼容 catalog provider（聚合网关/国内外厂商/云平台占位符） | openaiCompatible, spec |
| src/providers/stdioBackend.ts | CLI 后端基础层：spawn + 规范 NDJSON、环境 allowlist、abort 进程树终止、只提议工具不执行；`index.ts` 在设置 `FASTCODE_STDIO_COMMAND` 时注册为 `stdio` provider，默认不注册 | lib/child-env, lib/process-tree, lib/values, types |

## 领域层：命令（35 个）

| 文件 | 职责 |
|---|---|
| src/commands/index.ts | COMMANDS、findCommand、parseSlash |
| about / cwd / clear / exit / help / config / cost / system / theme / reset | 基本信息与配置 |
| agent / tools | agent 模式与工具说明；`/tools` 列表由 `tool-schemas.ts` 生成 |
| model / provider | 统一配置向导入口与参数快捷切换 |
| effort | 思考强度 |
| login / logout / whoami | Key 配置向导入口、provider 级 Key 绑定/登出/状态 |
| skills / plugin | 技能与插件 |
| context | token/阈值/heap |
| cancel / steer / bg / attach / expand / edit | 运行中控制、后台与输入绕行 |
| jobs / kill | 后台 shell 会话 |
| threads (pool) · src/commands/threads.ts | 查看/调整 resident shell 池槽位（默认 2，上限 128；agent 工具调用当前串行；无参预填 `/threads `；不影响 one-shot 路径） |
| compact | 强制本地压缩 |
| revert | `/revert <n>` 删除第 n 条 user 消息及之后；`--files` 暂未实现 |
| plan / goal | `/plan`、`/todo` 编辑会话计划；`/goal` 设置目标；落 `plan` fact |
| worktree | `/worktree list/create/diff/apply/remove`；git worktree 隔离；非 git 报错 |

## 领域层：技能与插件

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/skills/manager.ts | 技能列表/安装/卸载/提示拼装；目录 sha256 完整性校验与重新基线 | config/paths, lib/http, skills/parser, node:crypto |
| src/skills/parser.ts | SKILL.md frontmatter | 无 |
| src/plugins/manager.ts | 插件发现/导入/移除/提示拼装；`plugin.json` manifest（name/version/scope/capabilities）；`project` scope 安装到 `<cwd>/.fastcode/plugins`，仅已信任项目加载并优先于全局；默认关；仅支持 prompt/skills，其他能力拒绝 | config/paths |

## 公共 SDK 契约与运行时（M1–M2）

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/public/types.ts | 对外 SDK 契约（TaskStatus/RunError/RunConfig/RunOptions/TaskHandle/RunResult + Agent/Session/Connection）；引用 AgentEvent，不重定义事件 | agent/runner（仅类型） |
| src/runtime/error-map.ts | 内部 AgentErrorKind/AgentStopReason → 公开 RunError/TaskStatus 的穷尽映射 | agent/runner, public/types, lib/values |
| src/runtime/task.ts | `runTask()` + `TaskHandle` 公共封装：同步校验、RunConfig→内部 options、事件 pump、wait/stop、agent/session/connection 视图、事实落盘、shell 收尾；不改 `runAgent` | agent/runner, public/types, runtime/error-map, config/store, providers, session/log, session/instructions, agent/shell-session |
| src/lib.ts | 对外库入口：re-export `public/types` + `runTask`；不 import `src/index.ts`（CLI 入口） | public/types, runtime/task |
| src/hooks/hook-host.ts | H1 hook 契约骨架：HookEvent / HookResult / HOOK_TIMEOUT_SOFT=1500 / HOOK_TIMEOUT_HARD=3000；无 spawn/IPC | agent/runner（仅类型） |
| src/hooks/dispatch.ts | H1a-1/H1a-2/H1b/H1c hook host 管理：lazy start、NDJSON、env allowlist、崩溃/超时、stop；dispatch 前 `redactDeep(event.event)`；TUI warm host + mtime 签名；runTask + headless/TUI（CLI `FASTCODE_HOOKS`）接线 | hooks/hook-host, config/paths, lib/child-env, agent/policy/sensitive, agent/runner（仅类型） |
| src/hooks/hook-host-runner.ts | H1a-1 子进程 host：加载 hooks、NDJSON、hook stdout 重定向、软超时；被 spawn，不被主进程 import | 无（仅 Node 内置） |

> **H2/H3 边界**：`src/config/paths.ts` 的 `sessions/` 是 `logPath` 权威位置，`state/` 预留且不创建；`runAgent`（执行引擎）/`runTask`（编排）/消费者边界见 `docs/ARCHITECTURE.md` §13、`docs/SDK.md`、`CONTRIBUTING.md`。H1 hooks 默认关，不改变这些路径与依赖。
>
> **R 预留槽位**：插件运行时/多端/远程/MCP/多 agent 等仅文档与接口预留，默认关闭、不引入运行时依赖；边界清单见 `docs/RESERVED_SLOTS.md`。

## 基础层

| 文件 | 职责 | 依赖 |
|---|---|---|
| src/config/paths.ts | 目录布局；FASTCODE_HOME；POSIX 数据目录 0700；secret 文件 0600 | lib/platform |
| src/config/store.ts | config/auth/capabilities；provider 级 Key；v1/v2 迁移；原子写；auth tmp 与 `.v2.bak` 0600；`config.json`/`auth.json` 损坏分别保留 `.bak`/`.corrupt.bak` 并提示一次 | paths, themes |
| src/config/themes.ts | 配色主题 | 无 |
| src/config/trust.ts | trust v1（paths/tools）；realpath；mtime memo；旧 trusted[] 迁移 | config/paths |
| src/lib/http.ts | fetchJson、streamSSE（CRLF/UTF-8/idle/NetworkStall）、probeConnectivity；空闲超时与请求层共享；HTTP 错误正文经 `redactSecrets` | child-env |
| src/lib/child-env.ts | 子进程环境 allowlist（默认只含 PATH/HOME/TMPDIR/locale/终端）；stderr 凭据与 ANSI 脱敏 | 无 |
| src/lib/process-tree.ts | 进程组 SIGTERM → grace → SIGKILL；组长退出但组仍存活时继续升级；Windows taskkill /T；供 shell 与后端层共用 | 无 |
| src/lib/values.ts | `assertNever` 穷尽检查辅助；`parseJsonObjectWithRepair`（尾逗号/未闭合字符串/缺括号/单元素数组/已知数值布尔字符串）；`buildStructuredDiff`（old/new 文本、起始行、行数、16KB 截断）、`structuredDiffFields` 统一 ToolResult 字段 | 无 |
| src/lib/atomic-file.ts | 原子写入 seam：`atomicFile.write` / `atomicFile.temp`（Temp.write/fill/commit/discard）/ `atomicFile.backups`；temp 所有权、O_NOFOLLOW、结构错误分类、rename fallback、字节回读、backup 保留、`createAtomicFile(io)` 测试注入 | 无 |
| src/lib/glob.ts | 共享 glob/regex 安全上限（glob 256、`**` ≤4；regex 512、拒绝嵌套量词）；readers/ignore/permissions/grep 共用 | 无 |
| src/lib/net.ts | retryRequest、retryStream（前缀去重）、QuotaError | types |
| src/lib/lifecycle.ts | SIGTERM/SIGHUP + fatal 兜底；shutdownShells 幂等清理 | agent/shell-session |
| src/lib/native-tools.ts | tool_calls 归并与 finalize：有 index 按 index，无 index 按 id/单条目；对象型 arguments 归一为 JSON 字符串 | types |
| src/lib/model-meta.ts | 13 provider 元数据；上下文/charsPerToken/tools/pricing；用户覆盖；`modelMetaSource`/`MODEL_META_UPDATED`/`estimateCostUsd`；estTokens | 无 |
| src/lib/markdown.ts | Markdown → ANSI；常用语言高亮，冷门语言纯文本回退 + 轻提示 | marked, marked-terminal, highlight-subset |
| src/lib/highlight-subset.ts | 仅注册常用 highlight.js 语言；供 esbuild 别名与回退判定共用 | highlight.js/lib/core + languages |
| src/lib/platform.ts | Termux/OS 识别 | 无 |
| src/lib/realpath.ts | 逐组件解析符号链接（含悬空链接）；缺失尾部按词法拼接；循环/深度上限返回 undefined | 无 |
| src/lib/debug.ts | 低流量 stderr 调试日志；`FASTCODE_DEBUG` 开关 | 无 |
| src/lib/uiMode.ts | 稳定 UI / live streaming 判定 | platform |
| src/lib/startup.ts | 欢迎语/缺 Key 提示 | store, providers |
| src/lib/diagnostics.ts | doctor：平台/权限/内存/TMPDIR/请求空闲超时与 SSE 回退/tool 消息上限/custom 认证头/池/协议/未闭合/残留 atomic backup | 多个模块 |
| src/lib/pkg.ts | 读取 package.json 版本 | 无 |
| src/i18n/index.ts | 轻量 i18n：locale 解析（`FASTCODE_LANG` > `config.language` > en）、`t()` 插值与 `{name}` 占位、`setLocale()`；非法语言类型安全回退 | config/store, i18n/catalog |
| src/i18n/catalog/en.ts | 英文基准字符串目录；`MessageKey` 由该对象推导，其他语言必须实现全部键 | 无 |
| src/i18n/catalog/zh.ts | 简体中文目录；`Record<MessageKey, string>` 保证键完整 | i18n/catalog/en |

## 同名 / 命名空间说明（L2）

同名文件不批量改名；用路径前缀区分命名空间：

| 同名 | 命名空间 |
|---|---|
| `types.ts` | `src/types.ts` = 公共类型；`src/agent/tools/types.ts` = 工具契约 |
| `paths.ts` | `src/config/paths.ts` = 数据目录；`src/agent/tools/paths.ts` = 沙箱/工作区路径 |
| `context.ts` | `src/agent/context.ts` 已移除；`src/commands/context.ts` = `/context` 命令 |
| `tools.ts` | `src/agent/tools.ts` = 兼容门面；`src/commands/tools.ts` = `/tools` 命令；`src/agent/tools/` = 工具实现 |
| `manager.ts` | `src/plugins/manager.ts` = 插件；`src/skills/manager.ts` = 技能 |
| `index.ts` | 入口/注册表按目录区分（`src/index.ts`、`commands/index.ts`、`tools/index.ts`、`providers/index.ts`、`i18n/index.ts`） |
| `process-tree.ts` | 实现 `src/lib/process-tree.ts`；`src/agent/process-tree.ts` 仅为兼容 re-export |
| `native-tools.ts` | `src/lib/native-tools.ts` 实际是 OpenAI `tool_calls` 归并器（名字保留，勿按“原生工具”理解） |

## 构建与分发

| 文件 | 职责 |
|---|---|
| package/scripts/build.mjs | esbuild：src/index.ts → dist/cli.js（自包含） |
| package/scripts/esbuild-plugins.mjs | 字体内联、require 垫片、桩依赖、highlight.js 常用语言裁剪 |
| scripts/install.sh / install-termux.sh | 软链 dist/cli.js 到 $PREFIX/bin |
| scripts/build-portable.sh | release/ tar.gz/zip + npm pack + SHA256SUMS |
| scripts/update-termux.sh | 目录/git/npm 更新 |
| scripts/smoke-test.mjs | 回归（计数见 `fastcode/docs/VERIFICATION_BASELINE.md`） |
| scripts/check-boundaries.mjs | 源码 import 扫描、分层依赖方向、相对路径解析、package.json 外部白名单；`--self-test` 负向验证 |
| scripts/test-manifest.mjs | 测试执行清单校验：case/status/skip reason、未知 key 失败、严格 expected-failure、无匹配 skip 失败 |
| scripts/check-build-graph.mjs | 构建/依赖/入口图校验：package.json lock 漂移、runtime import 必须在 dependencies、入口源/构建脚本/打包 files 一致性 |
| scripts/eval-runtime.mjs | 独立评测运行器：manifest 任务发现、oracle、重复执行、stdout/stderr artifact、失败样本、指标聚合、--resume 恢复、--session-log durable log 汇总；`--self-test` |
| scripts/smoke-packed-install.mjs | npm pack → 临时 prefix 安装 → 检查契约模块 → `--version`/`-h` |
| scripts/version-anchors.mjs | 只读扫描当前 package 版本的所有文本锚点；升级版本后用它核对 |
| .github/workflows/release.yml | v* tag：构建资产、GitHub Release、npm publish |
| .github/workflows/verify.yml | push/PR/manual：Ubuntu+Windows、npm ci/check/security、boundary/manifest/build-graph/eval-runtime self-test、artifact self-test、packed-install、verify-gate、dist 无 modified/untracked |
| .github/workflows/published-install-smoke.yml | schedule/manual：安装已发布 npm 包并运行 `--version`/`-h` |
| scripts/verify-gate.mjs | CI 门禁自检：workflow 关键项、运行时字面量、`--self-test` 反证 |
| scripts/check-schema-drift.mjs | schema/契约 drift：toolSchemas↔registry、TOOL_ERROR_CODES↔TOOL_CONTRACT 文档；`--self-test` 负向检出 |

## 测试与验证

- `npm run typecheck` / `npm run lint` / `npm run build`
- `node scripts/smoke-test.mjs`：计数见 `fastcode/docs/VERIFICATION_BASELINE.md`；行为断言（runner、预算、循环、工具契约、
  retry/SSE、checkpoint/projection、compaction、patch、shell、native tools、命令、doctor、错误语义、方言）。
- `node scripts/version-anchors.mjs`：列出当前版本的文本锚点；版本升级后核对是否只改允许位置。
- Termux 真机额外验证：进程组 kill、/sdcard fsync、#50/#51/#54、TUI `/context`、`/edit`。
