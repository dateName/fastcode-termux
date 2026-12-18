# 威胁模型与数据分类

> 对象：FastCode 本地 CLI/TUI/headless/SDK、工具执行、会话存储、provider 网络、hooks/skills/plugins
> 核验日期：2026-12-18
> 边界：应用层防手滑与可审计，不是 OS 级沙箱；安全回归见 `docs/SECURITY_MATRIX.md` 与 `scripts/security-test.mjs`。

## 1. 资产

| 资产 | 说明 | 分类 |
|---|---|---|
| API keys / auth.json | provider 凭据、环境变量、登录会话 | 最高敏感 |
| 用户 workspace | 源码、配置、未提交改动、构建产物 | 敏感数据 |
| session JSONL / projection / raw outputs | 用户提示、模型输出、工具结果、检查点、原始大输出 | 会话证据（敏感） |
| trusted.json / approval 记忆 | 目录信任与记住的工具审批 | 授权状态 |
| config.json | provider/model、egress、permissions、shell、skills/plugins 配置 | 配置（含敏感路径） |
| shell 子进程 / hooks host | 与本用户同 OS 权限的子进程 | 执行能力 |
| 终端输入输出 / headless 协议 | TUI transcript、stdout JSON/NDJSON、stderr | 用户可见/协议数据 |
| skills/plugins 内容 | 可影响 system prompt 的本地文件 | 外部内容（默认视为不可信） |

## 2. 数据分类

- **公开/低敏感**：帮助文本、版本、公开模型目录、非敏感诊断状态。
- **用户数据**：提示词、仓库路径、项目指令、模型回答。
- **会话证据**：facts、projection、summary、checkpoint、raw output；facts 为唯一证据源。
- **凭据/秘密**：API key、token、Authorization/Cookie、敏感文件内容、连接串。
- **授权状态**：trust/approval/permissions/egress 配置；由独立层决定，不交给模型。

## 3. 信任边界与入口

| 边界 | 入口 | 主要控制 |
|---|---|---|
| 用户终端 → CLI/TUI | argv、环境变量、stdin、slash command | 参数校验、help、trust/approval；不把模型输出当授权 |
| Provider 网络 → 模型/工具 | SSE/HTTP 响应、native tool_calls、text dialect | 协议 fail-closed、参数校验、retry/replay 防护 |
| 模型输出 → 工具执行 | tool call JSON、路径/命令参数 | Hard Block/Soft Gate、trust、egress、schema 校验、审批 |
| 工具 → 文件系统 | read/write/patch/shell cwd | sandbox roots、realpath、symlink/hardlink 拒绝、原子写 |
| 工具 → 会话证据 | session append、projection、raw outputs | facts 追加、manifest hash、回读校验、路径 containment |
| 本地文件 → prompt | AGENTS/FASTCODE 指令、skills、plugins | 体积上限、trust/默认关闭、注入前读取边界 |
| 会话恢复 → 模型 | resume/projection/rawRef | 版本/指纹/工件校验、stale tool settle、不盲恢复 |
| Hooks/扩展 → 运行 | hook host、plugin manifest | 默认关闭、同 OS 权限声明、env allowlist、能力拒绝 |
| 导出/导入 → 文件 | config export/import | 默认脱敏、v1/v2/v3 auth 统一处理、显式 `--with-keys` |

## 4. 主要威胁与控制

- **路径逃逸（`../`、绝对路径、symlink、hardlink、junction）**：sandboxPath/realpath、`sandboxWritePath`、原子写断开硬链接、拒绝符号链接目标。
- **敏感文件外泄/读取**：egress 默认 `enabled:true,mode:block`，内置 denyPaths（auth/sessions）与敏感文件名/内容标记；输出侧扫描与脱敏。
- **危险命令**：Hard Block 整脚本 fail-closed；Soft Gate 进入审批；deny 优先；trust 前置。
- **模型诱导工具调用**：工具 schema 前置校验（未知/缺失/错型 fail-closed），写类工具审批与 sideEffects，模型不能绕过 trust/egress。
- **凭据泄漏**：`redactSensitive`/`redactDeep`、auth 导出脱敏、日志/错误截断、hooks env allowlist。
- **会话损坏/恢复欺骗**：JSONL append-only、projection manifest/hash、版本迁移、检查点回读校验、artifact 差异报告、暂不自动重试中断工具。
- **输出/资源耗尽**：工具输出/消息/读文件/read_many/grep/shell 窗口上限，projection 200KB 上限，递归深度/遍历上限。
- **协议/流式失败**：不完整流/未知方言/畸形工具参数显式失败，不静默成功；重试不重复已提交副作用；runStream 默认单次、显式有界重试并写 durable retry fact。
- **请求/输出边界**：request_checkpoint 失败阻断模型请求；prompt 装配与 wire message/附件在发送前校验；重复输出/重放守卫可观察；token pressure 从 durable facts 重放且只复用同 envelope usage。
- **恢复/上下文**：恢复历史标记 `untrustedContext` 并显示固定警告；context refs 仅显式 metadata、不自动读取文件；stale tool 以 `INTERRUPTED/doNotRetry` 结算；project-checkpoint 校验 version/cwd/path containment。
- **恶意扩展/内容**：skills/plugins 需显式启用；project scope 需 trust；hooks 默认关闭；扩展能力不支持则拒绝。

## 5. 已知残余风险

- 没有 OS 级容器/沙箱隔离；shell 与 FastCode 同用户同权限，`FASTCODE_SANDBOX` 只是标记。
- provider 网络请求本身不在本地 egress 全量拦截范围内；模型原始输出/网络正文不保证全量审计。
- 模型行为不可信：工具边界、审批与 egress 不能由模型自律替代。
- 未知秘密形态、动态生成的命令、setsid 后代逃逸与本地外部进程仍可能绕过应用层限制。
- 真实恶意模型输出、Termux/Android 真机 PTY 与跨平台差异仍未完全覆盖。
