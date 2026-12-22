# 更新日志（Changelog）

本文件记录每个版本的用户可见变化。逐项的技术修复明细见 [PATCHES.md](PATCHES.md)。

## 0.1.9-beta.5（55 修复已提交；上一版 GitHub prerelease 为 0.1.9-beta.4）

> 状态：`package.json` = `0.1.9-beta.5`（55 修复已提交；GitHub Release/npm 发布状态以实际查询为准；上一版 tag `v0.1.9-beta.4`、GitHub prerelease 已发布；npm 未发布）。
> 验证（Windows，2026-12-22）：smoke **696/696**、CLI **38/38**、hook **13/13**、security **25/25**、bundle **2,340,761**；Termux（2026-12-19，Node v24.23.0，历史）：smoke **672/672**、security **26/26**；Linux/POSIX 未另跑；55 阶段 1/C/B05/C06/B03/D01/D02/D03/D04/E02 尚未在 Termux 复跑。
>
> 逐项技术明细见 `PATCHES.md`；recovery/事件/流式等契约以 `docs/ARCHITECTURE.md`、`docs/MODULES.md` 为准。

- **55 阶段 1（上下文预算/checkpoint compact，2026-12-22 工作树）**：工具结果默认按模型估算 token，超过 50K 时强制保存完整 `rawRef` artifact 并以头 5 行+尾 5 行（每行 ≤1000 字符）preview 替代进入 history；`FASTCODE_TOOL_RESULT_TOKEN_LIMIT/PREVIEW_LINES/PREVIEW_LINE_CHARS` 可配，doctor 可审计；`request_checkpoint` 升级 v2，默认 compact 仅写 system/history hash、messageCount、toolNames、fact seq 区间/增量引用，`FASTCODE_REQUEST_CHECKPOINT_MODE=full` 保留脱敏完整快照，旧 JSONL 无 mode 按 legacy-full 兼容；raw artifact 默认 30 天 best-effort 清理（`FASTCODE_RAW_OUTPUT_RETENTION_DAYS`）、单条 session entry 超 1MB 软告警不截断（`FASTCODE_SESSION_ENTRY_WARN_BYTES`）、headless 有 rawRef 时不重复存 rawOutput；压缩替换 history 前写轻量 `compaction_checkpoint` 辅助事实；新增 smoke 断言（669/669）。
- **55-B05 context ledger（2026-12-22 工作树）**：新增 `session/context-ledger.ts`，从 append-only facts 按 `coveredSeq` 增量折叠 goals/decisions/done/pending/verified/unverified/current（脱敏/裁剪，重复折叠不重复），作为 app/headless/runtime `compaction_checkpoint` 的辅助 ledger；不替代 facts 唯一证据源。
- **55-C06 L1 清理（2026-12-22 工作树）**：压缩压力确认后、摘要前清理最新 user 前超过阈值（默认 2000 tokens）的旧 native tool 结果（保留最近 5 条及 write/append/replace/apply_patch）；占位包含工具/目标/字符/rawRef；`tool_result_cleared` fact 持久化并在 projection resume 应用；`FASTCODE_L1_CLEANUP*` 可配。
- **55-B03 恢复校验（2026-12-22 工作树）**：`validateRecoveryFacts` 校验 compact `request_checkpoint` 的 history/system hash 格式、messageCount、toolNames、fact seq 区间存在性与 delta checkpoint 引用（legacy-full 兼容跳过）；`RecoveryDecision.summaryCursor` 暴露最新 compacted 的 keepMessages/firstKeptSeq/dropped 区间/archive/recovery。
- **55-D04 cache-safe summary fork（2026-12-22 工作树）**：新增 `agent/summary-request.ts`，摘要请求保持 history/system/tools 前缀不变、仅尾部追加 instruction 并携带稳定 promptCacheKey；`maxStepsSummary` 已接入；`FASTCODE_COMPACTION_MODEL_SUMMARY=1` 时可选的模型摘要压缩走同一 cache-safe request，usage/cost 计入会话，空摘要/失败回退本地摘要、取消优先；默认仍为本地确定性摘要。
- **55-E02 `/status`（2026-12-22 工作树）**：汇总 provider/model、agent/autocompact 开关、context/阈值、request_checkpoint 模式、L1 配置与最近会话 usage/cache/cost unknown 状态。
- **55-C08 attachment 引用保留（2026-12-22 工作树）**：压缩时从被丢弃中间消息提取 attachment path/uri（脱敏、最多 20 个）写入 summary marker；skills/plugins 继续通过 system prompt 跨压缩保留。
- **55-A04 引用保护（2026-12-22 工作树）**：raw artifact 过期清理会检查所属 session JSONL 是否仍引用该 `rawRef`；仍引用则保留并计数 `protectedReferenced`，引用消失后才按 mtime 删除。
- **55-C04 archive recall（2026-12-22 工作树）**：新增 `readCompactionArchive` 安全读取（路径限制 sessions、archive 命名校验、JSON 消息解析、index 越界报错）与 `/compact archive <seq|latest> [index]`；归档可手动回溯且输出有界。
- **55-C08 状态保留（2026-12-22 工作树）**：压缩时保留最新 `[plan]` system 消息不进入摘要；summary marker 附带当前 active files（最多 20 个）摘要，配合 archive marker/context-ledger/compaction_checkpoint 支持压缩后继续工作。
- **55-C07 连续失败熔断（2026-12-22 工作树）**：`FASTCODE_COMPACTION_FAILURE_LIMIT`（默认 3，0 关闭）统计单 run 连续 no_safe_range/min_reclaim_not_met/summary 或 archive 写失败/overflow recovery 跳过；达到上限打开 breaker，暂停后续自动压缩并提示；成功压缩重置计数。
- **55-E02 `/autocompact`（2026-12-22 工作树）**：新增 `/autocompact [on|off|status]`（无参选择器），持久化 `config.json.compactionEnabled`；`FASTCODE_COMPACTION` 显式设置优先；`/compact status` 同步读取。
- **55-C07/C08 部分（2026-12-22 工作树）**：`compactMessages` 返回 `skipReason`（disabled/below_threshold/no_safe_range/min_reclaim_not_met）及 `summaryWriteFailed`/`archiveWriteFailed`；摘要 marker 带 `Archive file:`；overflow recovery 跳过时发 notice 说明 skipReason；状态保留继续由 context-ledger/compaction_checkpoint 辅助。
- **55-E02 `/compact status`（2026-12-22 工作树）**：`/compact status` 展示压缩开关、当前模型阈值/ratio/reserve/keep/summary/minReclaim、request_checkpoint 模式、L1 清理参数及最新 compacted 的 keep/firstKeptSeq/recovery/archive 状态。
- **55-D03 cache miss 诊断（2026-12-22 工作树）**：新增 `session/usage-report.ts` 聚合 usage/checkpoint facts，计算 cached hit rate、cacheWrite/reasoning、cost unknown 请求数及 `cacheMissReason`；`doctor` 增加 `usage cache` 行，`eval-runtime --session-log` 同步 usage 分桶与 miss reason（诊断提示，不改变请求）。
- **55-D01 provider prompt cache（2026-12-22 工作树）**：runner 生成稳定 `promptCacheKey`（provider/model/system/toolNames，排除 request id/时间/消息）；OpenAI provider 能力开启时发送 `prompt_cache_key`；Anthropic 带 key 时把 system 转为 `cache_control:{type:"ephemeral"}` 块；其他 OpenAI-compatible/自动前缀 provider 不改请求体；`FASTCODE_PROMPT_CACHE`（默认开，0 关闭）。
- **55-D02 usage/cost 分桶（2026-12-22 工作树）**：OpenAI-compatible/Anthropic usage 解析 `cachedInputTokens`/`cacheCreationInputTokens`/`reasoningTokens` 分桶；无 pricing 标 `costUnknown`，StatusBar 显示 `cost:unknown`、`/cost` 显示 unknown、NDJSON usage 帧 `cost_usd:null` + `cost_unknown:true`，不再将未知成本显示为 $0。
- **55-C01～C04（compaction/overflow/archive，2026-12-22 工作树）**：`localThresholdRatio` 与 `reserveTokens`（默认 16384，`FASTCODE_COMPACTION_RESERVE_TOKENS`）取小作为阈值；切点避开 tool call/result 配对与 legacy 工具结果并保护最新用户请求；`compacted` fact 记录 `firstKeptSeq`；`FASTCODE_COMPACTION_MIN_RECLAIM_TOKENS` 可拒绝无实际回收的替换；被丢弃的完整中间历史脱敏归档到 `summary-*.archive.md`（`archiveRef`，旧引用纳入清理）；上下文超限且无部分输出时允许一次同 turn force compact-and-retry，事件/fact 带 `recovery:"overflow"`，部分输出/取消/再次失败直接返回原错误。

- **52 修复回归（工作树）**：projection notice 配对/schema v2、permission 未知键警告、B04/B05 单 walker/截断、summary 按状态分类、`replace_in_file` 默认单匹配、patch 回滚可审计、doctor 限值、read/grep/read_many 截断与逐文件状态、shell 状态统一到 `code` 轴（B08 `BUSY/TIMEOUT/ABORTED/UNKNOWN`）、rawRef/`read_file raw://` 回读、sessions show latest、auth v1 脱敏、空 config export 失败、headless log help、`B25` rawRef 回读；`B24` 输入闪跳按用户决定暂列未解决；`B11` 结构修复仍待真机 PTY 复验；Termux 实测发现并修复 `atomic-file` 临时文件需显式 `chmod`，避免 umask 077 把 patch 0755 变成 0700（#51）。
- **恢复/会话**：`RecoveryDecision`（start/resume/restart/version/epoch/readbackVerified/completedSteps/failureReason/settledToolCalls）、`recovery-diff` 工件漂移矩阵、`recovery-validation` schema/配额/路径/completion 校验、project-checkpoint 按 `cwdDigest` 持久化、plan cursor 绑定工件校验、projection cache-ahead 强制重建、resume stale tool 结算为 `INTERRUPTED/doNotRetry`、恢复上下文 `untrustedContext` 固定警告、facts 删除 projection 后可重建。
- **流式/重试/防重**：`runStream` 默认单次尝试（显式 `maxRetries` 有界），`retry` durable fact 在 backoff 前写入；请求前 `request_checkpoint` + checkpoint/fsync，失败阻断模型请求；取消在工具派发前产出规范 `ABORTED`；重复输出 guard（`FASTCODE_REPETITION_GUARD=warn|stop|off`、`FASTCODE_REPETITION_MIN_REPEATS/MIN_CHARS`）；replay guard 支持 gap/confirm/keepalive；partial tool arguments 不执行；`maxStepsSummary` 开启时 max steps 追加一次无工具文本总结并保持 `max_turns`。
- **边界/策略**：cache breakpoint policy（tools/system/tail、4 预算、manual hints 保留）、system prompt 确定性装配与发送前校验、wire message 边界校验与内部字段剥离、附件 path/uri/mediaType 校验（无媒体能力 provider 拒绝发送）、token pressure 从 durable facts 重放且仅同 envelope 复用 provider usage、显式 context refs（有界/不可变/不自动读文件）、session ownership（active/join/wake/interrupt/awaitIdle）、StepLedger 幂等步骤去重、event clone/tags/seq 与 v1 conformance、event feed overflow/encoding 显式错误帧。
- **工程门禁**：新增 `check-boundaries.mjs`、`test-manifest.mjs`、`check-build-graph.mjs`、`eval-runtime.mjs`（含 `--session-log`）、`check-schema-drift.mjs`；纳入 `npm run check` / CI；`highlight.js` 提升为直接依赖；packed-install SDK 导出检查。
- **文档/预留**：新增 `docs/THREAT_MODEL.md`、`docs/RESERVED_SLOTS.md`；`54_拆分` REQ-YQ 01–103 登记完成；R 预留槽位仅文档/接口边界，默认关闭、不新增运行时依赖。

## 0.1.9-beta.4（2026-12-11，GitHub prerelease 已发布；npm 未发布）

> 状态：`package.json` = `0.1.9-beta.4`；tag `v0.1.9-beta.4`；GitHub prerelease 已发布（4 个附件，Release workflow 构建）；npm 未发布。包含 D3/48 工具入口、T01–T08 测试扩展、CI polish 与 packed-install。
> 验证（Windows）：CLI 36/36、smoke 568/568、hook 13/13、security 25/25、bundle 2,276,925；POSIX/Termux 未实跑。

- **D3/C2**：canonical `type`/`event`、done snake_case、summary 同 turn、运行期非 complete exit 2、`max_turns=2`
- **加强 工具入口**：参数 fail-closed、错误码/errno/retryable 单源、`elapsedMs`、receipt/receipts、`/tools` schema 生成、失败 normalize、shell 截断标记
- **测试扩展**：T01 hash8 黄金向量、T02 文件 receipt、T03 errno 矩阵、T04 protocol_error E2E、T08 artifact self-test
- **CI**：Ubuntu/Windows matrix、packed-install、published-install-smoke
- **帮助**：`fastcode -h` 增加全局更新/卸载与删除 `~/.fastcode` 数据说明

## 0.1.9-beta.3（2026-12-06，GitHub prerelease 已发布；npm 未发布）
> 状态：`a4e45c6` 已提交/推送，tag `v0.1.9-beta.3`，GitHub prerelease 已发布（4 个附件）；npm 未发布。工作树后续 48 工具入口校验尚未提交/重发。Windows CLI tests **36/36**、smoke **568/568**、hook **13/13**、security **25/25**；bundle 2,276,925 bytes。
- **CLI X5（breaking）**：初始 prompt 改用 `-p/--prompt` 或 `fastcode -- <prompt>`；裸未知首词不再 fallthrough，直接 `exit 1` 并提示用法，避免拼错命令白烧模型请求
- CLI X1/X1a/X1b/X2/X3/X4/X6/X7：未知 flag 前置失败、doctor 备份提示、resume picker 物理行、update 3s、SemVer、损坏会话 `corrupt`、compact `·`
- **N1-05（C）**：headless session log 默认 `metadata`（只写事实/计数，不写输出正文）；`redacted`/`full` 显式可选，`1` 兼容映射 `redacted`，`off`/`0` 关闭
- **I18N help**：`-h`/`--help`/`help` 按 `FASTCODE_LANG=zh` 输出完整中文；`/help` 的斜杠命令描述补中文，未覆盖项回退英文
- **D3-F/X1/X2（breaking）**：canonical `type`/`event`、done snake_case、summary 同 turn；运行期非 complete exit `2`，`max_turns=2`，内部未知 `3`
- **48 工具入口（worktree，未发布）**：`validateToolArgs` 在 registry 入口拦截未知/缺失/错型参数；缺少 schema 也 fail-closed；错误码/errno/retryable 收为单一源；ToolResult 增加 `elapsedMs`；write/append/replace/copy 返回 `receipt{path,bytes,hash8}`，apply_patch 返回 `receipts[]`；headless/帧转发 receipt/elapsed；失败结果归一化 `code/retryable`；shell 保留窗口截断标记；`/tools` 改由 schema 生成；receipt hash8 黄金向量、append/replace/apply receipt、errno 矩阵与 artifact 标记回归；`toolCatalogHash=24ab5ac5` 保持不变
- **`fastcode -h`**：新增全局安装更新/卸载命令与删除 `~/.fastcode` 数据的说明（中英文）
- **CI（worktree）**：verify workflow 增加 Ubuntu/Windows matrix、artifact self-test、packed-install smoke；新增 published-install-smoke（定时/手动）
- **测试扩展（worktree）**：T01 hash8 契约/黄金向量、T02 三工具 receipt、T03 errno 矩阵、T04 protocol_error E2E、T08 artifact 5 产物/负向 self-test；跟踪见 `config/kai/gd/61`
- **Y1/Y2/Y6/Y7/Y8 + stdio/Y3 aliases**：规则 v2（短 `sk-`/Cookie/Authorization）、plain final/notice/error 脱敏、`--` 后 flag 当 prompt、未知 flag exit 1、N6/X2 编号文案对齐；Y3 summary turn 单调性修正、done snake_case 别名、帧 `type` 兼容别名（canonical 字段/C2 终态契约仍待定）；stdio stderr 走 `redactSensitive`
- **N1 hardening**：headless stdout、TUI 工具结果/streaming/diff、模型 history（含 tool call args）、hooks dispatch 使用 `redactSensitive`/`redactDeep`；规则升级 v2（短 `sk-`/Cookie/Authorization）；unknown/历史/真实 PTY 仍开放
- `/threads`：非整数/溢出显式标记 `clamped from <value>`
- Ctrl+C：`ctrlCConfirmDecision()` 统一 3250ms 二次确认窗口
- N7 33号 DoD 修正：`countChangedLines ≤ 2`、1 hunk、无需 >200 行审批
- 未完成：N6 picker/审批/登录三态 PTY 回归；X2 四组 PTY 已过；N6 Ctrl+C 已落地。N1 其余出口、N2–N4 按 38/40 边界

## 0.1.9-beta.2（2026-11-27，GitHub prerelease 已发布；npm 未发布）

> 状态：基于 0.1.8 的 P4–P9 harness 工作 + B29–B45 收口 + H1/H2/H3；Windows smoke **547/547**（POSIX 未实跑）；H1 hook tests **13/13**；Termux H1 **13/13**；bundle 2,256,678 bytes；已提交/推送并发布 GitHub prerelease v0.1.9-beta.2（4 个附件，含 SHA256SUMS）；npm `latest` 仍为 0.1.8，`beta` 为误发的 0.1.9-beta.1（待回退），beta.2 未发布到 npm。计数唯一源见 `docs/VERIFICATION_BASELINE.md`。

- P4：sensitive、raw output、seq、S 索引、Provenance、`/facts show`
- P5/P6：累计 anchor、`--long-run`/`--full-access`、cost cap
- P7/P8：生命周期、INTERRUPTED 标记、headless session_id 契约
- P9：compact list/clean、config export/import、doctor backup check
- 采集层：`createOutputBuffer.fullValue()` 保留完整 raw；`droppedChars` 记真实丢弃量；facts/raw 出口统一脱敏
- 大文件：`write_file` / `append_file` 使用完整 before，不再用 16K 前缀制造假 diff
- diff：DP 预算提升到 4,000,000；超预算时用唯一行锚点继续分 hunk，800 行与 3000 行远距改动都保留多个 hunk
- TUI：`/expand <id>` 重放已存完整输出/diff；编辑类工具输出不再恒折叠；diff 按完整 hunk 截断
- `/threads`：无参不再弹 picker，预填 `/threads `，范围 1–128
- sessions：`sess`/`ls` 别名；`show` 打印 tool_call/tool_result/compacted/checkpoint，支持 `--full`、`--max-chars`；列表增加 cwd/model、`--all`/`--limit`；projection-only 会话可列出、查看、resume
- `fastcode resume`：无 id 时在 TTY 中打开会话选择器（↑/↓、1–9、Enter、Esc）；仍可直接 `fastcode resume <id>` 或 `latest`；非 TTY 回退最近一条
- headless：默认写 session log，`FASTCODE_HEADLESS_SESSION_LOG=0` 关闭
- 审批/诊断：approval fact 增加 `source`；JSON UI deny 文案修正；`lockdown()` 返回状态；doctor 打印 anchor；approval raw 额度按字符统计
- 其他：三色 diff、并发硬上限 128
- 安全：新增 `scripts/security-test.mjs` 攻击回归矩阵（24 项）；覆盖路径/链接逃逸、shell Hard Block、egress/脱敏、session 路径、审批 fail-closed、资源上限；`Verify` CI 在 check 后执行
- 命令审计：slash command 注册表/别名/`/help` 全覆盖回归；CLI `--help` 覆盖 config export/import、backup-check、resume picker；修复 `/cost` 在空会话状态缺少 totals 时崩溃
- i18n：中文扩展覆盖 banner、输入框、信任确认、选择器提示/页码、状态栏、活动状态、help/about 与底部统计；新增 zh catalog 全 key 覆盖回归
- i18n：清理英文界面残留中文——中断/取消提示、`[用户中断]`、projection 未配对说明、provider 标签和列表符号统一英文；新增无 CJK 回归
- H1 hooks：`FASTCODE_HOOKS=1`（CLI TUI/headless）或 `RunOptions.enableHooks`（SDK）加载 `<FASTCODE_HOME>/hooks/*.mjs`；`on-tool-call` / `on-tool-result` / `on-run-complete`；子进程 host、env allowlist、软 1500ms/硬 3000ms、失败不阻断 run；默认关
- H1a-2：TUI 保持 warm host，按 `name:mtimeMs:size` 签名复用；hook 文件变化才重启；headless/SDK 仍按 run 停止
- H1b/H1c：headless/TUI 接线；H1c hook-enabled TUI pty 与默认关 TUI pty 均通过
- H2：`logPath` 固定 `<FASTCODE_HOME>/sessions/<id>.jsonl`；`logs/` 调试、`state/` 预留不创建；smoke 增 logPath 断言
- H3：执行引擎 `runAgent` / 编排 `runTask` / 消费者边界写入 ARCHITECTURE/SDK；CONTRIBUTING 加“新模式不进 runAgent 分支”评审规则
- 未完成：diff `n/p` 翻页、`/expand` 原位重渲染、完整 Termux/POSIX smoke 复跑、npm beta 回退


## 0.1.8（2026-11-22，正式版，已发布）

> 状态：基于 0.1.8-beta.4 的 yq 第二轮修复；Windows smoke **447/447**（POSIX 448）；已构建并发布到 GitHub Release 与 npm `latest`。`beta` tag 仍保留 0.1.8-beta.4。

- 未信任项目的 shell soft-gate 现在先过 trust，批准一次也不能绕过；Hard Block 仍在 trust 之前。
- 权限 regex 与 grep pattern 增加长度/嵌套量词上限；`**` glob 上限降为 4。
- `read_many` 统一 UTF-8 码点边界截断，提示文本计入预算，`returnedBytes` 等于实际输出字节；grep 行上限改为 500 字节。
- `apply_patch` 沙箱拒绝返回 `SANDBOX_DENY`。
- worktree diff 使用记录的 base（含 commit + binary）；`apply --commit` 支持增量重复应用，状态文案区分 tracked/untracked。
- 验证：Windows smoke **447/447**（POSIX 448）。

## D1 + P2 工作树（未发布）

- D1：`apply_patch` 审批新增 `patchDiffs`，直接来自 `plan.files[].diff`；执行后 `diffs[].unified` 来自 `applied.files[].diff`。
- D1：TUI 审批/执行后默认显示 unified diff；`gate:ask` 增加 `diffs` 与 `{files,lines,added,removed}` diffstat；native/plain 同步。
- P2：permission regex 锚定、`*` 不跨目录、连续星号拒绝、项目层 catch-all allow 收窄。
- P2：atomic restore 走 `writeTargetNoFollow`；backup 使用 `COPYFILE_EXCL`；`backups()` 精确匹配；Q14 restore 成功保留 backup；`O_NOFOLLOW` 不可用 fail closed；native 合法调用清零连续错误。
- 验证：Windows smoke **483/483**（POSIX 484）。

## 0.1.8-beta.4（2026-11-22，已发布）

> 状态：基于 0.1.8-beta.3 的发布修正；修复 Linux Verify 的 smoke trust 顺序与 `dist/cli.js` exec bit；重新打包并同步 README/文档发布状态。Windows smoke **441/441**（POSIX 442）。GitHub Release 与 npm `beta` 均为 0.1.8-beta.4；`latest` 仍为 0.1.6。

### 修复

- Linux smoke 的 in-sandbox dangling-link 用例在写前显式 `trustProject`，避免 tag Verify 失败。
- 跟踪 `package/dist/cli.js` 的 0755 模式，保证 clean-build 门禁在 POSIX 稳定。
- 文档/README 发布口径同步到当前版本。

### 验证

- `typecheck` / `lint` / `build` / smoke 441/441（POSIX 442）/ `verify:artifacts` / `verify:gate` / 15 版本锚点。

## 0.1.8-beta.3（2026-11-22，已发布）

> 状态：基于已发布的 0.1.8-beta.2 + 2026-11-21/22 批次；Windows smoke **441/441**；已构建并发布到 GitHub Release `v0.1.8-beta.3` 与 npm `beta`。该 tag 的首次 Verify 因 Linux smoke trust 顺序失败，随后由 0.1.8-beta.4 修正。

### 安全与健壮性

- B2-01 悬空 symlink、B2-01b 硬链接、B2-02 `resume` 任意文件覆盖修复。
- `realpathOf` 逐组件解析；write/append/copy 使用 `sandboxWritePath` + `O_NOFOLLOW`；write/copy/replace 原子 tmp+rename；append 拒绝 `nlink>1`。
- `/resume` 只接受 sessions 下 id/`.jsonl`；projection 拒绝覆盖源。

### 协议 / 事件

- 1.3 参数修复；B9/B10/B11/B12/B13/B14。
- 统一事件流：`v:1` / `seq` / `ts` / `session_id` / `turn`；`reasoning` 帧；gate 帧统一 `v:1`。

### 能力 / 编辑

- model-meta pricing/source/updated、`estimateCostUsd`、OpenAI 兼容 `costUsd`；doctor 显示 price。
- `write_file` / `replace_in_file` 返回 old/new 文本、首个变更行、行数与截断标记；headless JSON 同步 snake_case 字段。

### 会话 / 扩展 / 工具

- `/revert <n>` 消息级回滚（`--files` 未实现）。
- `AGENTS.md` / `FASTCODE.md` 自动发现并注入 system。
- `permissions.shell` 分层声明式权限（仅 Soft Gate；Hard Block 不变）。
- `checkCommand` / `checkTimeoutMs` 写后检查。
- 外置插件 `plugin.json` manifest（默认关，prompt/skills 能力校验）。
- `/plan` / `/todo` / `/goal` 计划与目标（自动续跑未实现）。
- `/worktree create/list/diff/apply/remove`（自动绑定 session 未实现）。
- B7 CI 门禁 + 2.8 不变量（`verify.yml`、`verify-gate`）。

## 0.1.8-beta.2（2026-11-17，已发布）

> 状态：基于已发布的 0.1.8-beta.1；PC 回归（Node 24，smoke 355/355）；已本地 build/打包并发布到 npm `beta` 与 GitHub Release（`latest` 仍为 0.1.6；Release workflow #13 成功）。

### 修复（相对 0.1.8-beta.1）
- native 降级：`system` 在 fallback 时把尾部 native agent 段换成 legacy 文本协议段，调用方自带的 system 前缀保留；降级后的请求重新包含 `<fastcode_tool>` 语法（#152）。
- 可见文本：`stripUnfencedText` 每步 boundary 按“当前正在 replace 的字符串”计算 offset，混排 `ANCHOR→D4→D5` 也不再残留标记（#151）。
- 错误文案：OpenAI 兼容 provider 的 400 message 不再重复 `400 Bad Request:` 前缀（#150）。

### 后续安全修复（工作树，未发布）

- 悬空符号链接写入逃逸：`realpathOf` 逐组件解析（含悬空链接），写/追加/复制使用 `sandboxWritePath` + `O_NOFOLLOW`，egress 对真实路径评估（B2-01）。
- 硬链接写入逃逸：write/copy(overwrite)/replace 使用同目录 tmp+rename 断开硬链接，append 拒绝 `nlink>1`（B2-01b）。
- `resume` 覆盖任意文件：仅接受 `sessions/` 下的会话 id/`.jsonl`，`projectionPath` 大小写不敏感，`writeProjection` 拒绝覆盖源文件（B2-02）。
- 验证：Windows smoke **369/369**；`typecheck`/`lint`/`build`/`verify:artifacts` 通过；Termux/POSIX 待复验。

### 后续协议/参数修复（工作树，未发布）

- 参数修复：native `arguments` 在解析前做一次保守修复（尾逗号、未闭合字符串/括号、单元素数组、已知数值/布尔字符串）；仍失败不执行工具。
- native 参数失败：回注 `INVALID_ARGS`，工具执行 0 次；连续 2 次失败停止 `protocol_error`。
- 计数与归因：协议错误在合法轮清零；`max_turns` 仅在最后一轮失败时改判；`error` 事件带 `detail`；`protocol_error` 不再把错误文案重复进 `finalText`。
- 未执行标记：0 调用但围栏外正文含工具标记时，在可见文本追加“未执行”提示；围栏示例不提示。
- 验证：Windows smoke **381/381**；`typecheck`/`lint`/`build`/`verify:artifacts` 通过。

### 后续 CI 门禁（工作树，未发布）

- 新增 `.github/workflows/verify.yml`：push/PR、Node 24、`npm ci`、`npm run check`、`verify:artifacts`、`verify-gate` 自检、构建后 `dist` 无 diff。
- 新增 `scripts/verify-gate.mjs` 与 `npm run verify:gate`：校验 workflow 关键项与 bundle 运行时字面量，`--self-test` 作为反证。
- 验证：`npm run check`（381/381）、`verify-gate --self-test`、构建哈希稳定通过。

### 后续统一事件流（工作树，未发布）

- 新增 `agent/event-stream.ts`：`EventStream` 统一 `v:1/seq/ts/session_id/turn` 信封；`serializeAgentEvent` 成为 JSON 消费端唯一映射。
- headless 改由该序列化器输出；新增 `reasoning` 帧；`gate:ask`/`gate:decision`/`gate:error` 统一 `v:1`（入站仍兼容旧 `version`）。
- 验证：Windows smoke **385/385**；`typecheck`/`lint`/`build`/`verify:artifacts` 通过。

### 后续能力目录与结构化 diff（工作树，未发布）

- 能力目录：`lib/model-meta.ts` 新增 `pricing`、`modelMetaSource()`、`MODEL_META_UPDATED`、`estimateCostUsd()`；OpenAI 兼容 provider 的 usage 现在按 staticModels/model-meta 计算 `costUsd`；`doctor` 显示计价、来源与快照日期。
- 结构化 diff：`write_file`/`replace_in_file` 返回 `oldText/newText/changedStartLine/oldLineCount/newLineCount/diffTruncated`；headless JSON 对应 snake_case 字段；TUI 显示 diff 摘要。
- 验证：Windows smoke **390/390**；`typecheck`/`lint`/`build`/`verify:artifacts` 通过。

### 后续回滚 / 指令 / 权限 / 诊断回路（工作树，未发布）

- 1.1 回滚：新增 `revert` fact 与 `/revert <n>`，按 user 消息边界截断投影；JSONL 保持 append-only；`--files` 暂未实现。
- 1.2 指令发现：`session/instructions.ts` 自动读取全局/项目根/cwd 链的 `AGENTS.md`/`FASTCODE.md`，注入 system（在 agent block 之前）；`/context` 显示来源。
- 2.1 声明式权限：`permissions.shell.allow/deny` 分层 glob，只作用于 Soft Gate；未信任项目层忽略；Hard Block 不变。
- 2.3 诊断回路：`checkCommand` + `checkTimeoutMs`，写类工具成功后检查改动文件；失败/超时不改变工具 ok。
- 验证：Windows smoke **404/404**；`typecheck`/`lint`/`build`/`verify:artifacts` 通过。

### 后续外置扩展 / plan-todo / worktree（工作树，未发布）

- 2.7 外置插件：支持可选 `plugin.json` manifest（name/version/scope/capabilities）；导入默认关闭；只支持 prompt/skills，其他能力拒绝。
- 2.6 plan/todo/goal：`plan` fact + `/plan`（`/todo` 别名）+ `/goal`；投影以受保护 `[plan]` system message 呈现；自动续跑未实现。
- 3.3 工作树：`/worktree list/create/diff/apply/remove`；worktree 根在 `$FASTCODE_HOME/worktrees`；apply 只应用 tracked diff；dirty remove 需 `--force`。
- 验证：Windows smoke **447/447**；`typecheck`/`lint`/`build`/`verify:artifacts` 通过。

### 后续 code-review 修复（工作树，未发布）

- `/revert` 连续回滚按当前可见事实逐次截断，后续 revert 不再复活更早已撤销事实。
- 绝对路径 glob（如 `/tmp/*`）不再误判为正则；`permissions.read/edit` 仍未实现。
- worktree `diff`/`apply` 改用 `git diff HEAD`，覆盖 staged + unstaged；`apply` 前要求目标 checkout 无未提交改动。
- 新增 `lib/atomic-file.ts`：`atomicFile.write` + `atomicFile.temp`（Temp.write/fill/commit/discard）+ `atomicFile.backups`；temp 所有权、O_NOFOLLOW、结构错误分类、rename 失败 FUSE 覆盖、字节回读、失败还原；还原失败保留 backup，doctor 报告残留；fallback 成功在 ToolResult/event 标记 `atomic:false`。
- post-write check 收窄到 write/append/replace/apply_patch/copy；move/delete/make_dir 不触发。
- 插件 `scope:"project"` 安装到 `<cwd>/.fastcode/plugins`，仅信任项目加载并优先于同名全局插件。
- `append_file` 返回结构化 diff；`apply_patch` 返回逐文件 `diffs`；TUI 收起时显示文件数，`/expand` 显示逐文件 old/new；同名指令文件近层覆盖远层，32KB 上限按 UTF-8 字节。
- `/revert` 与 `/plan` 的重建收进 `session/actions.ts`，app 不再重复 `resumeSession → setHistory → setTranscript`。
- glob 安全上限合并到 `lib/glob.ts`；`/tmp/foo`、`/usr/bin/git*` 等绝对路径不再被误判为正则。
- B2-04 真实 SSE 缺终止标记抛 `IncompleteStreamError`；B2-05 glob/ignore 加长度、`**`、文件大小与规则数上限；B2-06 `read_many.maxBytes` 钳制并逐文件隔离错误。
- B2-09 i18n 非法语言类型回退；B2-10 summaryRef 限 sessions 内且 ≤256KB；B2-11 进程组升级不再被直接子进程退出取消；B2-12 auth tmp/备份 0600；B2-13 provider 错误正文脱敏。
- B2-08 短历史动态压缩、headless/剪枝 summary 清理、投影 `toolCalls[].arguments` 截断与 200KB 硬上限；B2-14 usage 告警去重、`isCallBoundary` 去 O(n²)、fallback 保留 caller 后缀、400 不再因 “tools are unsupported” 误重试。
- 仍未完成：B2-07 精确边界文档化、B2-15/B2-16 依赖项；`permissions.read/edit`、指令“本次输入”层、provider 能力表、StructuredDiff 到 event/TUI 的字段映射复用；`append_file` 保持 append 语义，不改写为 temp+rename。
- 验证：Windows smoke **447/447**；`typecheck`/`lint`/`build`/`verify:artifacts`/`verify:gate`/`version-anchors` 通过。

## 0.1.8-beta.1（2026-11-15，已发布）

> 状态：0.1.8-beta.1 发布记录；基于 0.1.8-beta.0 工作树；发布前完成本地 build 与 PC 回归。来源：`yq.txt` 审计整合 + 本项目文档要求。
> `release/` 已生成当前版本资产；npm `beta` 已发布当前版本（`latest` 仍为 0.1.6）；GitHub Release 资产已上传（Release workflow 最后的 npm 步骤可能因版本已手动发布而失败，不影响资产）。

### 0.1.8-beta.1 后续修复（2026-11-16）
- i18n 基础：新增 `src/i18n/` 字符串目录（`catalog/en.ts` 基准 + `catalog/zh.ts`），`t(key, vars)` 支持 `{name}` 插值；新增 `config.language` 与 `FASTCODE_LANG`（env 优先，接受 `zh-CN` 前缀）；`/help`、`/about` 与状态栏提示已接入，其余命令描述待后续抽取。
- 重复调用：`protocol_error` 同指纹只重发一次；纯外来方言直接 `protocol_error`；只读 loop 阈值 5 且受窗口钳制；`loop_detected` 非 0 退出。
- 解析触发面：围栏/行内示例不执行，行内示例保留原文；非流式 JSON 的 `content` 不再扫工具标记；外来方言需占主导才报 `UNSUPPORTED_DIALECT`。
- native：不再注入 `<fastcode_tool>` 语法段，也不解析文本标记；配对 400 修复 history 后原协议重试；能力缓存只在进程内，旧 `config.capabilities.toolCalling` 忽略。
- 归一化：非终块 `toolCalls` 折算 delta、cumulative 参数覆盖、usage 重复告警、跨方言按 offset 保序。
- 可观测/运行时：`--ui json` 新增 `loop_detected`/`compaction`/`checkpoint`/`summary`（含 `http_request_count`）帧；doctor 输出最近连续重复；headless 正常结束回收 resident shell；shell 输出退出码并显式拒绝 `cwd`。
- 新增 `FASTCODE_STDIO_COMMAND/ARGS/MODEL/ENV_ALLOWLIST`，配置后注册 `stdio` provider（默认不注册）。

### 稳定性 / 限界
- `read_file` 的 `offset/limit` 分支先按字节预算裁剪再入结果：单行超长文件不再绕过 `FASTCODE_READ_MAX_BYTES`。
- runner 写入 `role:"tool"` 前统一按 `FASTCODE_TOOL_MESSAGE_LIMIT`（默认 1MB）兜底；`grep` 超长命中行裁剪到 500 字符；shell 每个 job 保留窗口从 1MB 收紧到 256KB。
- 压缩摘要只采样前 64KB、`collectFiles` 正则加 `{1,240}` 上界；回收率 <10% 时对 >20KB 的 tool/user 消息就地瘦身，修复“每轮必压”。

### 协议 / 失败语义
- 外来方言（Hermes/Qwen/Kimi/Mistral/Llama/antml 等）解析 0 条时返回 `protocol_error`，不再静默记 `complete`；`stripToolCalls` 不再误删外来块。
- 原生流式：无 `index` 的多 chunk 归并为同一次调用；对象型 `arguments` 归一为 JSON 字符串；非流式 `application/json` 响应直接映射完整 text/tool_calls。
- 请求前 `pairToolMessages` 修复悬空 `tool_calls`；abort/loop 提前 break 时为未执行调用补 `role:"tool"` 占位。
- `--ui plain` 的 error 写 stderr、`--ui json` 发出 error 事件；失败进程退出码非 0。headless 补 `onProtocolFallback`/`onNativeOk` 能力持久化。
- 400 `insufficient tool messages` 不再被误诊为配额；`stream_error` 重置 `lastVisible`；`retryStream` 尾部按配额抛 `QuotaError`。

### 配置 / 权限 / 诊断
- `config.json` 损坏时保留 `config.json.bak` 并在 stderr 提示一次；POSIX 数据目录 0700，`config.json` 与会话 JSONL 0600。
- 聊天路径的 SSE 与外层共用 `requestIdleTimeoutMs`，消除 25s/60s 双计时；`doctor` 同时上报请求空闲超时、SSE 回退与 tool 消息上限。
- `custom` provider 支持 `FASTCODE_AUTH_HEADER` / `FASTCODE_AUTH_PREFIX` / `FASTCODE_EXTRA_HEADERS`；`probeProvider` 使用 `provider.modelsPath`，`modelsPath:null` 不误报 offline。
- 注册 `npm run verify:artifacts` / `npm run bench`；`sessions show <不存在>`、`trust --forget` 空值/不存在、非法 model ID 返回非零；初始化错误默认不打印 minified 堆栈。

### 失败语义与方言
- **会话写失败**：`session.append` 失败只写 stderr 并置 `degraded`；`close()` 跳过 projection/fsync/prune，避免把残缺 JSONL 固化成“已验证副本”；`close()` 幂等，重复调用只写一条 `session_end`；`FASTCODE_SESSION_LOG=0` 不再写空投影。
- **审批决策落案**：TUI 写 `approval` fact（decision/scope/requestId/approvalKey 哈希）；headless 无 session log，改发 `gate:decision` 帧；事件与 `trusted.json` 授权状态分离。
- **错误归因**：`probeProviderDetailed()` 返回 `{ok, reason, status}`，区分“无 /models 端点”“HTTP 4xx/5xx”“超时”；picker 显示原因而不是笼统 offline。
- **incomplete**：新增 `error.kind="incomplete"`；stdio 后端收到 `done` 后启用 terminal latch，忽略后续记录。
- **方言扩展**：支持 Hermes/Qwen `<tool_call>`、Mistral `[TOOL_CALLS]`（pre-v11 数组 + v11 `func[CALL_ID]{...}`）、Kimi K2 section（函数名取自 ID 头）、Llama `<|python_tag|>` 与裸 JSON（`parameters`→`arguments`）。
- **结构性防线**：`parseToolCalls` 返回 `detectedDialects`；检测到标记但 0 调用时一律 `protocol_error`，不再静默 `complete`。
- 退出码语义与上述失败路径见 `docs/ERROR_SEMANTICS.md`。

### 执行后端抽象（基础层）
- 新增规范事件闭集 `StreamEvent`（text/thinking/tool-call/usage/turn-end）与唯一 `StreamAssembler`；`runStream` 只负责 idle/retry/abort，文本、thinking、工具调用与 usage 的折叠集中到一处，新增变体由 `assertNever` 编译期提示。
- `ChatChunk` 增加可选 `reasoning`；thinking 不再在归一化层丢失，`assistant_raw` 与会话事实可保留。
- 新增 `providers/stdioBackend.ts`：CLI 以规范 NDJSON 产出文本/思考/工具提议/usage/结束；**工具只提议、宿主执行**；子进程只收 allowlist 环境；stderr 脱敏；abort 先关读取侧再按进程组终止。该后端**默认不注册**，启用范围待定。
- 新增 `lib/child-env.ts`、`lib/process-tree.ts`、`lib/values.ts`；进程树实现下移到基础层，shell 与后端层共用。
- 错误语义补强：持续协议失败使用独立 `stopReason:"protocol_error"` 并让 headless 非零退出；`incomplete` headless 非零；非幂等后端用 `capabilities.retryable:false` 禁止重放；`auth.json` 损坏保留 `.corrupt.bak` 并提示一次。
- 设计说明见 `docs/EXECUTION_BACKENDS.md`。

### 结构治理（L0–L2）
- `docs/MODULES.md` 升格为目录契约：新增/删除源码必须登记、每行写依赖方向、受控上行说明、同名命名空间表。
- 补 `src/lib/debug.ts`、`src/commands/threads.ts`、`src/ui/picker-window.ts` 的登记；修正 `AUDIT.md` 标题与 `LOCALIZATION_REPORT.md` 的说明。
- 仓库内新增 `CONTRIBUTING.md`，内联 `AGENTS.md` 的关键硬约束（clone 后可见）。
- 移除死代码 `src/agent/context.ts` 与死字段 `contextBudgetChars`（含 `dist` 产物）；旧配置中的该字段会被忽略。
- `docs/CONFIGURATION.md` 标注内部变量 `FASTCODE_SANDBOX` / `FASTCODE_SANDBOX_ROOT`。
- 未做目录搬迁；基线同步未执行（本地 HEAD `70eaea9`，`4d2e1c3b` 本地不存在，工作树有未提交改动）。

### 验证
- `typecheck` / `lint` / `build` 通过；Windows `npm test` **ALL PASS (325 checks)**；`verify:artifacts` 通过。Termux 真机未复跑。

## 0.1.8-beta.0（npm beta 已发布）

> 状态：`package/package.json` = `0.1.8-beta.0`；工作树基于 tag `v0.1.7`（`be6e604`）+ 2026-11-09 修复；已在本地 build/打包，并发布到 npm 的 `beta` tag。
> `release/` 已含 0.1.8-beta.0 tar.gz/zip/tgz/SHA256SUMS；npm `beta=0.1.8-beta.0`，`latest` 仍为 0.1.6。GitHub Release 二进制资产因 Actions billing 锁定待补。
> 本版本重点：shell 会话安全与 resident 并发、Esc/Ctrl+C//exit 中断保护、审批 feedback 输入、工具压缩流/投影恢复、版权合规、TUI effort 修复。

### Shell / 并发 / 退出
- resident 池默认 **2**，`/threads <1-6>`（别名 `/pool`）可调大、上限 6；one-shot 由 `FASTCODE_MAX_SPAWN_PER_TURN`（默认 8/轮）单独限制，不排队；两套预算不共享。
- `close` 退出码 0 记为 `done`；resident 命令在子 shell 中执行，`export`/`umask`/`set -e`/`exit` 不跨命令；含后台操作符的命令完成后回收 resident。
- `/exit` 在 run 中需 5s 内二次确认；`Esc` 取消并保留部分输出；run 中 `Ctrl+C` 第一次取消、第二次退出。确认后最多等 1000ms 落最终 facts，`shutdownShellsAsync`（SIGTERM → 等待 → SIGKILL）停止 resident/one-shot，再写 `session_end{reason,compaction}` + projection 并 best-effort fsync。

### 审批
- `Deny with feedback` 现在等待用户输入原因：TUI/plain 文本模式、JSON 要求 `input`、native 用 `termux-dialog text`；空输入/缺失输入 fail-closed，不再把提示语当反馈。

### Egress
- 默认改为阻断：`enabled:true + mode:"block"`；命中返回 `EGRESS_DENY`，不生成审批、不写 `trusted.json`。
- 内置不可移除 `denyPaths`：`$FASTCODE_HOME/auth.json`（密钥）与 `$FASTCODE_HOME/sessions/`（历史对话），读取/复制/移动/改写均拦截；跟随 `FASTCODE_HOME` 动态解析。
- 仍可 `mode:"audit"` 只审计或 `mode:"off"` 完全关闭；shell 命令内的文件路径尚未纳入 `denyPaths`。

### 工具协议
- `FASTCODE_TOOL_PROTOCOL` 默认由 `legacy` 改为 `auto`：兼容 provider（含 DeepSeek）优先原生 `tool_calls`，减少 DSML 标记泄露。
- 原生请求被 400 拒绝时自动降级 `pseudo` 并缓存 `capabilities.toolCalling[provider::model]`；`native` 强制原生、`legacy` 强制伪协议。
- 未知 provider 仍 fail closed 到伪协议。

### Provider catalog
- 新增 42 个 OpenAI 兼容 provider（聚合网关、国内厂商、国际厂商、云平台占位符），总数 **55**（13 内置 + 42 catalog）。
- `runpod/azure/cloudflare/bedrock/vertex` 的 baseUrl 占位符从环境变量解析（`RUNPOD_ENDPOINT_ID`、`AZURE_OPENAI_*`、`CLOUDFLARE_ACCOUNT_ID`、`AWS_REGION`、`GOOGLE_CLOUD_*`）。
- 未验证默认模型的 catalog 条目在 model picker 提供「Enter model ID manually…」；`Replicate`、小米/京东云/天翼云/联通云/快手、`oc2api/work2api` 暂不内置。

### 工具压缩流 / 投影恢复
- `/compact` 写 `compacted` fact（含 `summaryRef`）；`/clear` 写 `cleared` fact；resume 不再复活旧历史。
- 摘要顺序 Notes → Outcomes → Files → Requests → Actions；超限条目带 marker；新压缩清理本会话旧 `summary-*.md`。
- 投影约 200KB、单条 8000 字符保留头尾；工具载荷折叠为「tool + target + ok/error + 关键错误」事实；裁剪插入 dropped marker 并保护 summary marker。
- `sessionMetaFromFacts` 采用首个 `session_start`；`/context` 使用实际 env 配置；新增 `FASTCODE_COMPACTION_RATIO` / `KEEP_TURNS` / `SUMMARY_TOKENS`。

### TUI / 版权 / 文档
- compact 状态栏 `effort` 重复渲染修复，只显示一次。
- Provider/model picker 翻页编号修复：窗口固定 9 行，每页显示 `1`–`9` 连续编号，数字键选择当前可见项；`qwen`/`ollama`/`custom` 等后段 provider 翻页后可见。
- `/theme`、`/threads`、`/agent` 无参数时改用与 `/model`/`/effort` 相同的选择器（9 行窗口、`1`–`9` 选当前页、Esc 取消）；带参数快捷路径保留。
- `/skills enable|disable|info`、`/plugin enable|disable|info` 省略名字时打开选择器；`/attach`、`/kill` 省略 id 时列出后台 shell 会话。删除类命令仍要求显式参数。
- 修复 `fastcode -h`：现在与 `--help`、`help` 输出同一份格式化帮助；帮助内补充数据目录（config/auth/trusted/model-meta/skills/plugins/sessions/cache/logs）说明。
- `fastcode provider <id>` 在 catalog provider 无已验证默认模型时要求同时给 model；TUI `/provider <id>` 进入模型选择。
- `docs/CONFIGURATION.md` §1 补齐数据目录文件职责与备份/清理建议；§8.2 改为逐条斜杠命令说明（31 个）；`docs/DEPLOYMENT.md` 增加仓库/安装目录结构。
- 根 `LICENSE` 与 `package/LICENSE` 保留原始 `Copyright (c) 2026 SimpleLittleDev` + MIT 全文，并补 FastCode-Termux 自有版权行、上游来源与修改说明；README / package README 增加 License 段。
- README / README.zh / package README 补齐 CLI 子命令、TUI 斜杠命令与设置入口；`docs/CONFIGURATION.md` §8 为完整命令速查（含 `/threads`、`/steer`、trust/skills/sessions/doctor/update 等）。

### 验证与未完成
- `typecheck` / `lint` / `build` 通过；Windows `npm test` **292/292**；`verify-artifacts` 通过。
- 已生成 `release/` 0.1.8-beta.0 tar.gz/zip/tgz 与 `SHA256SUMS`；npm 已发布 `beta=0.1.8-beta.0`；GitHub Release 二进制资产因 Actions billing 锁定待补。Termux 真机未复跑。
- 仍未完成：跨会话孤儿 summary 全局 GC、全局并发上限/统一排队、`contextBudgetChars` 死字段、server-aware 实际接线、Termux 真机复跑。

## 0.1.7（2026-11-07 发布）

> 状态：`package.json` = `0.1.7`；本地 git tag `v0.1.7` 指向 `be6e604`。当时的 0.1.7 `release/` 资产已被 0.1.8-beta.0 本地打包替换（仍可从 tag/历史取回）。
> npm 状态：2026-11-09 查询 registry 仍返回 `latest=0.1.6`、`beta=0.1.6-beta`；npm 侧同步需再次核对，不能仅凭 tag 判定。
> 本版本重点：三态 Guardrails、egress 策略、AST 第二意见、审批闭环、工具契约与精准读写、模型配置 TUI、会话 manifest、配置缓存、技能完整性。

**FastCode 0.1.7 已从“单体 TUI”演进为：事件化 runner + 15 工具契约 + 三态 Guardrails + Egress 策略 + AST 第二意见 + 可审批/可回滚的 tool 执行 + 事实流/投影恢复 + 多 provider + Termux 单文件分发。**

### Guardrails
- Hard Block / Soft Gate / allow 三态；Hard Block 不受 `FASTCODE_ALLOW_DANGEROUS`、trust、session/always 影响。
- `.env` 家族写入/删除/重命名/外发为 Hard Block；普通敏感文件读取为 allow/Soft，关键凭据（`id_*`、`/etc/shadow`、`/etc/sudoers`）读取即 Hard Block。
- 敏感文件外传采用 basename + 路径段双黑名单：管道到网络 sink、上传参数、`scp`/`rsync`、`base64`/`tar` 间接外带、共享存储重定向均返回 `sensitive_file_egress`。
- 裸 `printenv`/`env` 为 Soft Gate，定向 grep/外发为 Hard Block。
- 纯 JS `bash-parser` AST 第二意见：只升不降，覆盖 `-c`、`find -exec`、`eval/source/.`、同段一次赋值。
- `nc -e`、`/dev/tcp`、非字面量 `eval/source/-c` 纳入 Hard Block。

### 工具契约与精准读写
- `read_file` 支持 `offset/limit`（1-based 行区间），返回 `totalLines/returnedLines/truncated`；超出 EOF 返回 `NOT_FOUND`。
- `read_many` 受 `FASTCODE_READ_MANY_MAX_BYTES` 总预算约束，返回 `filesRead/filesSkipped/returnedBytes`。
- `grep` 支持 `caseSensitive/glob/context/maxResults`；非法正则在 prepare 期返回 `INVALID_ARGS`，pattern 长度上限 1000。
- `ToolResult` 新增 `code/hint/truncated/totalLines/returnedLines/totalBytes/returnedBytes/filesRead/filesSkipped/matches`；registry 统一映射 `ENOENT/EEXIST/EISDIR/SANDBOX_DENY/APPROVAL_DENY` 等错误码。
- 写删移：`replace_in_file` 支持 `expectedMatches` 与计数回执；`copy_file` 默认拒绝已存在目标，`overwrite:true` 显式覆盖；`delete_file` 目录需 `recursive:true`；`move_path` 在 `EXDEV` 时回退 copy+remove；write/append/make_dir 区分 `created`/`touched`。
- headless NDJSON 增加 `v/seq/ts`、`tool_call`、`tool_result` 的 `output/side_effects/code/truncated` 与行/字节统计、`usage`、`error.code`。

### Egress 策略
- 新增纯策略模块 `agent/policy/egress.ts`，在 `registry.execute()` 的 prepare 后、approve 前判定；默认 `enabled:false + mode:"audit"`，只记录不拦截。
- `mode:"block"` 时敏感写入/删除/复制/移动、关键凭据读取、内容标记、超预算 outbound 输出返回 `code:"EGRESS_DENY"`；不生成审批请求，不写 `trusted.json`。
- 内置敏感 basename/路径、共享存储、内容标记不可由用户配置删除；`denyPaths`/`denyGlobs` 只能追加。`FASTCODE_ALLOW_DANGEROUS`、`FASTCODE_TRUST_ALL`、`sharedDirs` 不能覆盖。
- 工具输出在返回模型前扫描 `denyContentMarkers`；`maxScanBytes` 控制 outbound 扫描预算，超预算在 block 态 fail-closed。
- NDJSON/TUI/session 增加 `egress_denied` 事件；projection 将其保留为 system 消息；`doctor` 输出 egress 段。配置变更即时生效；`mode:"off"` 为完整 kill switch。

### 审批与交互
- Soft Gate 和大 patch 生成 pending；once/session/always、catalogHash 失效、`trust --forget`。
- TUI Picker / termux-dialog / plain 编号 / headless JSON 四种审批模式。
- Hard Block 不生成审批请求，也不显示 Allow/Always/Force。
- Tier 3 备份前置仍未接入（第三批），当前无默认 yes，破坏性动作 fail-closed。

### 模型配置 TUI
- `/provider`、`/model`、`/login` 无参数统一进入 provider → model → key 向导。
- 带参数快捷路径保留；支持方向键/数字/Enter、离线模型列表、手动 model ID、key 掩码、keyless provider 跳过 key。
- DeepSeek 默认模型改为 `deepseek-flash`；内置列表仍含 `deepseek-v4-pro` / `deepseek-flash`。
- Esc 取消不提交未完成配置。

### Provider 请求协议参数化
- 新增 `providers/spec.ts`：URL 模板、`pathParams`/`query`、auth 头纯函数；占位符缺失时抛错、不发请求。
- `openaiCompatible.ts` 的 `StreamOptions` 增加 `chatPath/modelsPath/query/pathParams/authHeaderName/authPrefix`；默认值与旧行为一致。
- 现有 13 个 provider 的请求 URL/header 快照不变；`modelsPath:null` 跳过在线列表；legacy `authHeader` 仍按前缀处理。

### 可靠性与会话
- `timeoutMs` 钳位与 debug 可见性；后台任务转后台保留超时，SIGTERM → grace → SIGKILL。
- 配置缓存使用 mtime/size/ctime 指纹；save/verify 失效。
- projection 保存 manifest（contentHash/sessionHash/lastFactSeq）；剪枝 → 回收 → 恢复保持工具配对。
- `lib/lifecycle.ts` 统一安装 SIGTERM/SIGHUP/uncaughtException/unhandledRejection 兜底；headless 同时响应 SIGTERM/SIGHUP 中止。
- 流式重试通过 `notice` 事件可见（TUI + headless JSON；plain 写 stderr）；`doctor --net` 增加 registry 连通性结论。
- `/jobs` 显示会话年龄与 10 分钟回收提示；projection 保留 `notice` 与 `egress_denied` system 消息。
- 真机测试发现的 G1 已修复：`headless.ts` 的 json/plain 分支补 `notice` 映射（JSON 发 `{event:"notice"}`，plain 写 stderr）。
- 新增 `package/scripts/bench.mjs` 与 `package/scripts/verify-artifacts.mjs`（文件已入库；`package.json` 的 `bench` / `verify:artifacts` 脚本注册仍待补，当前需直接 `node` 调用）。
- 技能目录 sha256 完整性锁定；`/skills verify --confirm` 重新基线。
- 语法高亮裁剪常用语言，冷门语言纯文本回退 + 提示。

### 验证
- PC：2026-11-09 在 `HEAD=be6e604` 复跑 `npm test`，`ALL PASS (275 checks)`，exit 0；`node package/scripts/verify-artifacts.mjs` 通过（`dist/cli.js` 与 `dist/agent/guards.js` 各 5 个守卫标记，bundle 2,138,499 B）。
- 构建态记录：`typecheck` / `lint` / `build` 通过；Termux 真机（LG V409N / Android 12 / arm64）smoke **281/281**（2026-11-06，G1 修复后；修复前 279/279）。
- 回滚演练：`git archive HEAD` 到临时目录后旧 `bin/fastcode.mjs --version` 正常启动。
- bench（Windows / Node v24.20.0）：cold start 143.74ms、write 200KB 8.86ms、read_many 10×200KB 26.04ms、list 1000 68.19ms、grep 1000 630.06ms。
- 真机已验证 TUI、审批 Esc/allow once、模型配置向导取消不改配置。

### 发布状态与已知限制（0.1.7）
- 发布：本地 tag `v0.1.7` 与 `release/` 0.1.7 资产已就位；GitHub Release / npm 的实际同步以外部查询为准。
- 未覆盖的 egress 出口：provider 请求正文、session JSONL 落盘正文、CLI 子命令输出、skills/plugins prompt、TTS/share/clipboard、debug 日志；shell 路径仍依赖启发式 guards。
- 尚未接入：`/egress list|add|test` 命令；`doctor` 仅输出 egress 计数，无 `recentDenied`；`HTTPS_PROXY`/`ALL_PROXY`（ProxyAgent）代理；Tier 3 备份前置；写路径 realpath/lstat 的 TOCTOU 复核；ReDoS 执行超时/子进程隔离。
- CI：`.github/workflows/release.yml` 仍只在 `v*` tag / 手动触发，未加 PR 门禁（typecheck/lint/smoke/产物一致性）。
- 脚本：`bench.mjs` / `verify-artifacts.mjs` 已存在，但 `package.json` 未注册 `bench` / `verify:artifacts`；`npm test` 指向上级 `../scripts/smoke-test.mjs`，安装态/发布包不可用。
- 运维入口：`doctor --json`、`sessions export/rm/prune`、TUI `/sessions`、子命令 `--json` 尚未补齐；现有 `sessions` / `sessions show` / `resume` / `doctor --net`。

## 0.1.6-beta（测试版）

> 状态：`package.json` = `0.1.6-beta`；GitHub Release `v0.1.6-beta`（prerelease）
> 与 npm `@datename/fastcode-termux@0.1.6-beta`（dist-tag `beta`）已发布。
> 改动明细、迁移与回滚见 [docs/DEVLOG.md](docs/DEVLOG.md) 与 [LOCALIZATION_REPORT.md](LOCALIZATION_REPORT.md)。

### 工程改造（2026-10-23）
- **runner 拆分**：`agent/runner.ts` 纯 async generator；app 只消费事件。
- **工具契约**：registry + 15 个单文件工具；`stateScope`/`revalidate` 启动断言；trust v1。
- **恢复**：checkpoint、事实流、`projection.json`、resume 恢复 cwd/provider/model、未配对 tool_call 补全。
- **可靠性**：SSE idle、前缀去重重试、`QuotaError`、本地压缩（token/heap）、`/context`。
- **补丁**：parse→plan→apply、三级模糊匹配、CRLF/mode 保持、符号链接拒绝、per-file diff。
- **后台 shell**：2s 后返回 session、POSIX 常驻池、增量轮询、`/jobs` `/kill`。
- **双轨协议**：原生 tool_calls + 400 降级伪协议 + `capabilities.toolCalling`。
- **手机交互**：`/cancel` `/steer` `/attach` `/compact` `/expand` `/edit`，工具输出折叠，doctor 扩展。
- **测试**：PC smoke 115；Termux 120/120；真实 DeepSeek Flash 文本与工具轮次通过。

### 已知限制（0.1.6-beta）
- Ink 5.x IME 光标定位未根治；Termux pty 尺寸异常时会出现 `abcdef` → `bcdefa`/右侧裁切，
  修正 pty 后基本输入通过。`/edit` 可绕行，彻底修需 Ink ≥6.7。
- string-width 仍有 4.2.3 / 5.1.2 / 7.2.0 三份。
- approval pending UI/resolver 未实现（fail closed）。
- 原生 tools 仅覆盖 OpenAI 兼容 provider。

### 新增
- **思考强度 `/effort`**：`auto / low / medium / high / max`。OpenAI 兼容系发 `reasoning_effort`，OpenRouter 发 `reasoning.effort`，Anthropic 发 `thinking.budget_tokens`；不支持的服务商会明确提示忽略。状态栏显示当前档位。
- **交互式 `/model`、`/provider`**：方向键、数字直选、Enter 确认、Esc 取消；联网拉取与本地清单合并去重，离线时标注 `(offline)`。旧用法 `/model <id>` 保留。
- **`config.sharedDirs`**：在 `config.json` 中持久配置额外可读写目录（相对路径、`~/`、绝对路径）。
- **`.fastcodeignore`**：目录遍历与 grep 支持忽略规则；默认忽略 `node_modules`、`.git`、`dist`、`build` 等。
- **读取/搜索上限**：`read_file` 默认 200KB 截断；`grep` 跳过 >1MB 与二进制文件；`list_files` 默认输出目录摘要 + 符号，`detail:true` 可回退全量。

### 变更
- **auth.json v3**：Key 改为**按 provider 保存**，同一服务商切换模型不再重复输入。v1/v2 首次读取自动迁移，原文件备份为 `auth.json.v2.bak`。
- **agent 循环**：工具轮次上限 8 → 24（`maxAgentTurns`）；新增 60s 空闲超时（`requestIdleTimeoutMs`）与零输出重试；断流或到上限时保留历史并提示“输入 继续”。
- **上下文压缩**：超过 `contextBudgetChars`（默认 400k 字符）时压缩中段，保留首条请求与最近 6 条消息，并插入 `[context compacted]` 标记。
- **stable UI**：spinner 不再冻结，改为 120ms 低频转动；文案区分思考中 / 返回中 / 等待工具。

### 修复
- **`apply_patch` 路径逃逸**：补丁目标未走沙箱校验，`*** Update File: ../x` 可越界写文件。已改为与其它文件工具一致的 `sandboxPath()`。
- **长对话截断**：硬编码 8 轮、无超时、断流当完成、历史无压缩导致对话被截断。
- **smoke test 污染真实目录**：测试在模块加载后才设置 `FASTCODE_HOME`，会写入真实的 `~/.fastcode`；已改为启动前隔离。

### 验证
- `npm run typecheck`、`npm run build` 通过；`dist/cli.js` 2.55 MB。
- `node scripts/smoke-test.mjs` **31/31**；额外 28 项行为校验通过（沙箱逃逸、迁移、压缩、推理参数、空闲超时、选择器）。

### 已知限制
- `shell` 工具仍可执行真实命令并访问沙箱外路径（原设计）；文件工具才受沙箱限制。
- 同一 provider 多把不同旧 Key 时，迁移只保留 `addedAt` 最新的一把（有备份）。
- `lockdown()` 失败仍静默（审计 M-3）；技能安装仍缺来源确认（审计 M-4）。

## 0.1.6

发布时间口径：GitHub Release `v0.1.6`；npm 包 `@datename/fastcode-termux@0.1.6`（**首个发布到 npm 的版本**）。

> 说明：`0.1.5` 曾打过 GitHub tag，但那份是不完整的中途构建（缺少包名迁移、模型清单修复、DSML 支持等），也**未发布到 npm**。`0.1.6` 是这些改动的完整版本，并首次发布到 npm。

### ⚠️ 包名变更
- npm 包名由 `@simplelittledev/fastcode` 迁移为 **`@datename/fastcode-termux`**（发布到自有 scope）。
- 安装/卸载/更新命令随之更新；`README`、`docs/DEPLOYMENT.md`、`scripts/*`、`package/README.md` 同步。
- 历史致谢（原作者 SimpleLittleDev 与原 npm 链接）保留不变。

### 新增
- **API Key 作用域化**：Key 绑定到「服务商 + 模型」(`<provider>::<model>`)，只有当前 provider 与 model 同时匹配才使用；换模型不会误用别的 Key。旧 provider-only 键识别为 `legacy`，**不静默使用**，`doctor` 显示 `UNBOUND`。
- **引导式 `/login`**：服务商 → 模型 → Key（输入掩码）。保存后回显 服务商 / 模型 / Key 尾号（`sk-****abcd`）/ 文件路径。也支持一行式 `/login <provider> <model> <key>`。
- **发送前校验**：无可用 Key（或仅 legacy）时拦截并给出精确命令；服务商 401/403（鉴权）与 402/429（额度/限流）分开提示。
- **DSML 工具调用方言**：除 `<fastcode_tool>` 外，解析 DeepSeek 等模型的原生 `<｜DSML｜invoke …>` 标记（兼容 fullwidth/ASCII 竖线、重复/带空格、`calls`/`tool_calls`/`function_calls`、含不含外层块）。
- **实时模型列表为准**：`/models` 成功时只显示服务商当前返回的模型（已知的补标签/价格），离线/失败才回退内置清单。
- **Anthropic 实时模型列表**：`listModels` 先查 `/v1/models`，失败回退内置。
- **CI 自动发布 npm**：`.github/workflows/release.yml` 增加 `npm publish` 步骤（推 `v*` tag 或手动 Run workflow，需仓库 Secret `NPM_TOKEN`）。

### 变更
- 版本：`0.1.4` → **`0.1.6`**（`package.json`、`package-lock.json`、`README`、docs 全部对齐）。
- 安装口径：优先「克隆 + 软链自包含产物」或「便携包」；方式三改为明确的“从源码重建”路径；FAQ 说明 npm registry 可能滞后于仓库。
- 移除“上游仓库已删除”的措辞；删除香港大学（HKUDS）出处段落与相关说明。

### 修复
- **提示符光标前移**：`Prompt` 去掉 500ms 定时重绘（改为静态光标），避免首字符后光标偶发窜位。
- **下架模型长期残留**：`listModelsHttp` 不再把“内置里有、服务商已下架”的模型追加回去（例如 `deepseek-chat` 永不清除的问题）。
- **DeepSeek 内置/默认模型陈旧**：更新为 `deepseek-v4-pro` / `deepseek-flash`（以官方实时列表为准）。
- **DSML 工具调用不执行**：此前会被当普通文本显示，现能解析并真正执行。

### 分发
- `release/` 资产纳入版本库：`datename-fastcode-termux-0.1.6.tgz`、`fastcode-portable-0.1.6.tar.gz`、`SHA256SUMS`（`.gitignore` 只跟踪归档与校验和，忽略解压目录）。
- `release.yml`：Release 步骤仅在 `v*` tag 时执行；`npm publish` 步骤在 tag 或手动 Run workflow 且配置 `NPM_TOKEN` 时执行。

### 验证
- `npm run check` 全过（typecheck + lint + build + 冒烟，冒烟 **31 项**）。
- **真机实测**（LG V409N，Android 12，aarch64，Termux 0.118.2，node v26.4.0）：
  - 安装/`doctor`/`fastcode model` 正常；识别 Termux、stable UI；
  - 引导式 `/login`（服务商 → 模型 → 掩码输入）→ 保存回显 服务商/模型/`sk-****xxxx`/路径；
  - 作用域：精确命中 file、换模型回退出 env、无 env 则 `missing`（拦截）；
  - 实时模型列表只显示 `deepseek-flash`、`deepseek-v4-pro`；
  - 真实模型调用返回 `PONG`；DSML 解析自测通过。

### 涉及的主要文件
- `package/src/config/store.ts`、`src/commands/{login,logout,whoami}.ts`、`src/app.ts`、`src/ui/Prompt.ts`、`src/types.ts`
- `package/src/providers/{openaiCompatible,deepseek,anthropic}.ts`
- `package/src/agent/protocol.ts`
- `package/src/lib/{startup,diagnostics}.ts`、`src/cli.ts`
- `.github/workflows/release.yml`、`.gitignore`、`scripts/{smoke-test.mjs,build-portable.sh,update-termux.sh}`
- 文档：`README.md`、`README.zh.md`、`docs/{CONFIGURATION,DEPLOYMENT,ARCHITECTURE,MODULES}.md`、`PATCHES.md`、`package/README.md`

### 本版本提交
| Commit | 说明 |
|---|---|
| `ba65910` | Fix prompt caret jumping one column after the first keystroke |
| `4b1c040` | Docs: point users at the committed bundle, not npm; publish npm on tag |
| `208ed6e` | Scope API keys to provider + model, add guided /login, bump to 0.1.5 |
| `0ed90a7` | Rename the npm package to @datename/fastcode-termux |
| `a8b0d20` | Drop deleted-upstream wording and the HKUDS attribution |
| `1f19064` | Make the live /models list authoritative; refresh DeepSeek/Anthropic models |
| `bbb42c3` | Also parse DeepSeek's DSML tool-call dialect |
| `ea89317` | Add CHANGELOG.md summarizing the 0.1.5 changes |

### npm 发布过程与结论（0.1.6）

- 发布方式：CI 在 `v*` tag（或手动 Run workflow）时自动 `npm publish`；也可本地 `cd package && npm publish --access public`。
- 现象：全新包首次发布会先出现占位版本 **`0.0.0-stage`**，npm 提示
  `Your package is being processed and may take a few minutes to become available.`；
  几分钟后目标版本正式上线（`dist-tags.latest` 变为 `0.1.6`）。这是 npm 对全新包的正常处理窗口，**不是失败**。
- 校验：`npm view @datename/fastcode-termux version` → `0.1.6`。
- 凭据注意：
  - 能"免 OTP"的 token 才可用于无人值守 CI；而 npm 正在**收紧**这类 2FA-bypass token
    （通知：`npm tokens that bypass 2FA are being restricted ... for direct publishing`）。
  - **已改为优先 Trusted Publishing (OIDC)**：在 npm 包设置里关联本仓库 + `release.yml` 后，
    CI 无需长期 token；未配置 OIDC 时回退用仓库 Secret `NPM_TOKEN`。

> 更早的修复（0.1.3 → 0.1.4 及逆向重建源码树等）见 [PATCHES.md](PATCHES.md)。
