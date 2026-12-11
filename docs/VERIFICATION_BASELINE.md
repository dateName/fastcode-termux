# 验证基线（唯一计数源）

> 状态：2026-12-11；只记录“最近一次实际执行”的结果。
> 门禁计数只证明不回归，不证明任务成功率；任务成效另见 39 号 §3。
> 本文件是 smoke / security / bundle / POSIX / Termux 计数的**唯一真相源**；其他文档只引用本文件，不复制数字。
> 版本号仍以 `package/package.json` 为唯一源；发布状态以 npm / GitHub 实际查询为准。

## 1. 当前基线

| 项 | 结果 | 范围 / 备注 |
|---|---|---|
| Windows smoke | **568/568** | 2026-12-11 复跑，Windows，Node 24.20.0；含 H2 logPath + 48 工具参数/错误码/elapsedMs/receipt/`/tools`/normalize/shell 截断/hash 断言 |
| H1 hook tests (H1a-1 + H1a-2 + H1a-3 + H1b) | **13 passed** | 2026-12-06 复跑，Windows；9 runTask + 2 headless CLI + 2 H1a-2 mtime；含 soft/hard/load-error/default-off/tool-event/IPC-readback |
| CLI C0/C1 + I18N + N1/Y/D3 tests | **36 passed** | 2026-12-11，Windows；flags/picker/update/semver/prompt/unknown/corrupt/compact/threads/Ctrl+C/headless tiers/zh-en help/rules v2/Y2 plain/Y6 --/Y7 flag exit/max_turns=2/gate type+event/exit mapping/token/cost/incomplete/protocol_error/loop/network/alias compatibility |
| N1-05 headless log tiers | **PASS** | 2026-12-05; default `metadata`; `redacted`/`full`/`off` CLI test |
| N1 display hardening | **PASS** | 2026-12-05; headless stdout + TUI tool result display/session/toolResultsRef/diff |
| N1 model/hook hardening | **PASS** | 2026-12-05; model history + hooks dispatch redacted; parity `allMessageContentHasSecret=false` / hook `outputHasSecret=false` |
| N1 TUI streaming/diff hardening | **PASS** | 2026-12-06; streaming assistant + toolResultsRef diffs + old/new text redacted; source/build verified |
| N1 redaction rules v2 | **PASS** | 2026-12-06; short `sk-`, `sk-proj-`, Authorization, Cookie covered; `RULESET_VERSION=2` |
| Y1/Y2/Y6 regression | **PASS** | 2026-12-06; short key rules v2; plain finalText redacted; `--` trailing flags treated as prompt |
| Y7 unknown flag exit code | **PASS** | 2026-12-06; unknown flag exits 1 like unknown command; pre-scan before meow |
| Y3 frame / C2 exit contract | **PASS** | 2026-12-06; type canonical, done snake_case, summary same turn, run failure exit 2, max_turns=2, gate type/event, exit mapping unit |
| N1 stdio stderr redaction | **PASS** | 2026-12-06; `redactSecrets` + `redactSensitive` on failure tail |
| I18N CLI help / slash descriptions | **PASS** | 2026-12-05; `FASTCODE_LANG=zh -h`; `/help` zh descriptions |
| H1a-2 TUI host mtime | **PASS** | 2026-11-27；签名不变复用（load=1/1）；mtime 变化重启（load=1/2）；Windows + Termux |
| H1a skeleton → H1a-2/H1b/H1c（默认关）`--ui json` baseline | **IDENTICAL** | 2026-11-27；临时骨架副本 2,252,835 vs 当时 2,256,678；删除 `ts`/`session_id` 后 sha256 `84a324a6…`；默认关；CLI C0/C1 + N5/N6/X5/X6 + N1-05 后当前 bundle 2,272,157，JSON baseline 未复跑 |
| H1 TUI pty baseline vs current | **PASS** | 2026-11-27；H1a-2 后 H1c/默认关复跑；H1c `TUI HOOKS PASS`；默认关 `TUI PTY IDENTICAL`（过滤 Script/node 元数据）；无 crash/残留；`~/.fastcode` UNCHANGED |
| H1b/H1c + H1a-2 wiring | **PASS** | 2026-11-27；headless CLI 2 tests PASS；H1c hook TUI PASS；默认关 TUI PASS；TUI warm host mtime 复用/重启 2 tests PASS |
| H2 logPath / dir contract | **PASS** | 2026-11-27；`logPath` dirname = `<root>/sessions` 且文件存在；`state/` 预留不创建；smoke 547/547 |
| H3 engine / orchestration boundary | **PASS（docs）** | 2026-11-27；ARCHITECTURE/SDK/CONTRIBUTING 边界规则；复用 M3/M4 断言 |
| Termux H1 demo | **PASS** | 2026-11-27；D1 270ms / D2 1774ms / D3 3021ms；env 无密钥、stdout 干净、SIGKILL 无残留；本地 H1a-1 dist（18:49；SIGKILL 日志为 19:59 构建） |
| Termux H1 spike + D4/D6 + 13 tests | **PASS** | 2026-11-27；spike 10 PASS（patched）；D4/D6 PASS；13/13 hook-tests（10.22s）；H1a-2 mtime；D5 lazy via spike；D3 已清；testkit 需 node_modules（软链 beta.1） |
| POSIX smoke | **568（预计）** | 未实跑 |
| Termux | **281（历史）** | 2026-11-06 记录，未复跑 |
| 0.1.6-beta 历史 | 212 | 仅历史记录 |
| bundle | **2,276,925 bytes** | `dist/cli.js`（beta.3 + D3 + 48 工具入口校验/错误码/elapsedMs/receipt/`/tools` 生成/失败 normalize/shell 截断；GitHub prerelease 资产仍对应 a4e45c6，npm 未发布） |
| 48 tool contract | **PASS（Windows 子集）** | 2026-12-11；`toolCatalogHash=24ab5ac5` 未变；未知/缺失/错型参数与缺 schema fail-closed；errno→retryable 矩阵；`elapsedMs`；write/append/replace/copy `receipt`、apply_patch `receipts`；receipt hash8 黄金向量；`/tools` 由 schema 生成；失败结果归一化 `code/retryable`；shell 保留窗口截断标记；artifact gate 含 5 个产物、9 个 CLI 运行时标记、4 个负向 self-test |
| security | **25 passed / 0 failed / 25 checks** | Windows；2 SKIP：symlink、POSIX mode |
| `verify:artifacts` | PASS | 5 个产物 / 9 CLI markers / 4 负向 self-test |
| packed install smoke | **PASS** | 2026-12-11；`npm pack` + 临时 prefix 安装 + `--version`/`-h`；GitHub Actions 未实跑 |
| `verify:gate --self-test` | PASS | |
| CI workflows | **YAML parse PASS** | `verify.yml` Ubuntu/Windows matrix + packed-install；`published-install-smoke.yml`；GitHub Actions 未实跑 |
| T01–T08 tracking | **部分** | `config/kai/gd/61_T01-T08_测试扩展跟踪.md`；Windows 可做项已推进，T05/T06/T07 仍缺契约/环境 |
| SDK 包内容 | `dist/lib.js` / `dist/lib.d.ts` / `dist/public/types.d.ts` | `npm pack --dry-run`；`prepack` 触发 build |
| 版本 | 0.1.9-beta.4 工作树 | 已 bump；GitHub prerelease/tag/资产仍为 `v0.1.9-beta.3`；npm 未发布 |
| npm dist-tags | latest=0.1.8；beta=0.1.9-beta.1 | 2026-12-06 查询；beta.3 E404（未发布） |
| GitHub Release | **v0.1.9-beta.3（prerelease）** | 2026-12-06；4 个附件（tar.gz/zip/tgz/SHA256SUMS） |
| `release/` | **0.1.9-beta.3 本地资产** | 已上传到 GitHub Release；npm 未发布 |

## 2. 复跑命令

```bash
cd package
npm run typecheck
npm run lint
npm run build
npm test
npm run security
npm run verify:artifacts
npm run verify:gate -- --self-test
npm pack --dry-run
```

## 3. 更新规则

- 只有本文件可以写具体计数；README / AGENTS / ARCHITECTURE / MODULES / AUDIT / ERROR_SEMANTICS / NOW / PROJECT_INDEX / RUNBOOK / 脑图 / PATCHES 等一律写“见 `fastcode/docs/VERIFICATION_BASELINE.md`”，不复制数字。
- 更新时必须同时写：日期、OS、Node 版本、命令、结果；未实跑必须标“预计/未实跑”，历史记录必须标“历史”。
- 不得把 POSIX/Termux 的预计值写成已通过；不得把历史值写成当前值。
- 版本号不在本文件定义；见 `package/package.json`。
- 中文品牌：本文件位于 `fastcode/docs/VERIFICATION_BASELINE.md`（仓库根 `fastcode/fastcode`）。
