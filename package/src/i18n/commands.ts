import type { Locale } from "./index.js";

/**
 * Localized slash-command descriptions used by `/help`.
 *
 * Commands keep their English `description` as the fallback; this table only
 * needs entries for locales that need a different sentence.
 */
const ZH: Record<string, string> = {
    help: "显示所有可用斜杠命令。",
    agent: "切换 coding-agent 工具。用法：/agent [on|off|status]",
    tools: "显示本地 coding-agent 工具。",
    cwd: "显示当前 agent 沙箱根目录。",
    plugin: "管理常驻插件包。用法：/plugin [list|import|enable|disable|remove|info]",
    clear: "清空当前对话历史。",
    exit: "退出 FastCode。",
    model: "交互选择模型，或用 /model <id> 切换",
    provider: "列出或切换当前 LLM provider。用法：/provider [id]",
    effort: "设置思考强度（auto/low/medium/high/max）。用法：/effort [level]",
    login: "绑定 provider 级 API key。用法：/login [provider] [model] [key]",
    logout: "移除已存 API key。用法：/logout <provider> [model] | /logout <provider> --all",
    skills: "管理 Agent Skills：/skills [list|search <q>|install <id> [--force]|uninstall <name>|enable [name]|disable [name]|info [name]|verify [name]|registry <url>]",
    theme: "选择或切换配色主题。用法：/theme [id]",
    cost: "显示本会话的近似费用与 token 用量。",
    reset: "重置配置为默认值（不影响 API key）。",
    system: "显示或设置系统提示词。用法：/system [new prompt]",
    about: "显示版本、平台与链接。",
    config: "打印有效配置与路径。",
    whoami: "显示已配置的 provider/model key。",
    context: "显示估算上下文 token、压缩阈值与堆使用。",
    facts: "显示事实/原始输出/来源：/facts show <seq> | /facts provenance",
    jobs: "列出后台 shell 会话",
    kill: "终止后台 shell 会话（/kill [id]）",
    cancel: "取消当前 agent 运行（Esc 的软键盘替代）",
    steer: "给当前运行的下一次请求追加指导（/steer <text>）",
    compact: "压缩上下文、列出压缩事实或清理摘要：/compact [list|clean <seq|all>]",
    expand: "切换完整工具输出；/expand <id> 重放已存结果及其 diff",
    attach: "显示后台 shell 会话的新输出（/attach [id]）",
    bg: "说明后台运行（长 shell 命令约 2 秒后自动转后台）",
    edit: "在 $EDITOR 中编辑提示词（规避 Termux Ink 输入法问题）",
    threads: "查看或设置 resident shell 线程池大小。用法：/threads [n]",
    revert: "回退到第 N 条用户消息之前（仅消息；/revert <n>）",
    plan: "显示或编辑会话计划。用法：/plan [show|set a; b|add <text>|start <n>|done <n>|remove <n>|clear]",
    goal: "显示或设置会话目标。用法：/goal [text]",
    worktree: "Git worktree 隔离。用法：/worktree [list|create <slug>|diff <path>|apply <path> [--commit]|remove <path> [--force]]",
};

export function commandDescription(name: string, locale: Locale): string | undefined {
    return locale === "zh" ? ZH[name] : undefined;
}
