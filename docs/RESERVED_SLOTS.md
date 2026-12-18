# Reserved R Slots

> Status: documentation/interface reservations only. No new runtime is loaded,
> no new external dependencies are added, and all features below default off.
> This file records the boundary so future work does not leak into the current
> serial/local single-agent core.

| Req | Reserved boundary | Current behavior / guard |
|---|---|---|
| REQ-YQ-6 | Plugin kernel manifest/capability graph | Existing manifest import is explicit opt-in and disabled by default; no capability-graph runtime is loaded. Unsupported capabilities are rejected and not persisted. |
| REQ-YQ-24 | Generative UI / multi-end runtime | Ink TUI remains the only UI runtime; no generative UI or extra frontend runtime is bundled or enabled. |
| REQ-YQ-28 | Productized stack | No product server/stack runtime is introduced; docs/types only. |
| REQ-YQ-37 | Future middleware (disclosure/permission/summary/cache) | No middleware runtime is loaded; policy layers remain explicit local modules; cache policy is a pure helper. |
| REQ-YQ-38 | Multi-end / channel / browser / computer / realtime | No browser/computer/realtime/channel runtime is registered or enabled. |
| REQ-YQ-39 | Plugin runtime singleton / private import rules | Package boundary checks reject private cross-layer imports; no plugin runtime singleton is introduced. Existing explicit plugin import/remove path remains. |
| REQ-YQ-46 | Extension trust / same-OS permission warning | Extensions are opt-in and project-scoped extensions require trust. Docs warn that same-OS permissions can read prompts, credentials, and history; no extension runtime is opened by default. |
| REQ-YQ-52 | Plugin runtime singleton / entrypoints/source resolution | Entry/source resolution remains reserved for future work; current plugins only use the existing manifest path and default off. |
| REQ-YQ-64 | Explicit streamFn/transport interface | Provider transport uses the existing `http`/`stdio` boundary; no object runtime or codemode is enabled by default. |
| REQ-YQ-68 | Remote auth / pairing boundary | No remote listener or pairing endpoint is exposed; trust remains local project trust. |
| REQ-YQ-69 | Object runtime / principal / jobs / reload | Only existing shell job/session semantics exist; no object runtime, principal, or reload subsystem is enabled. |
| REQ-YQ-74 | Multi-agent scope / inheritance / dispose | Single agent is the default; no multi-agent scope runtime is introduced. |
| REQ-YQ-75 | Profile / bundle layered config | No profile/bundle runtime is loaded; existing config files remain authoritative. |
| REQ-YQ-76 | Registry/executor separation, stable order, parallel safe-only | Tool execution stays serial; registry order and contract checks remain stable; parallel executor is reserved. |
| REQ-YQ-85 | Catalog capability classification / auth isolation / dynamic cache | Catalog metadata remains static/local; credential material stays out of prompts/logs; dynamic catalog cache/invalidation is reserved. |
| REQ-YQ-95 | Long-running / active tasks stop / budget / lease / heartbeat | No daemon/lease/heartbeat runtime is enabled; existing run budgets and stop paths remain authoritative. |
| REQ-YQ-98 | Permission hard baseline / target summary | Existing trust/approval/egress/Hard Block baseline remains mandatory; no permission-model runtime change is made. |
| REQ-YQ-99 | File/tool API backend decoupling | Tools stay local-file/local-process only; no remote or sandbox backend is introduced. |
| REQ-YQ-102 | MCP adapter boundary | No MCP runtime is registered; schema/credential/capability/result-size constraints are reserved for a future adapter, not core loop semantics. |
| REQ-YQ-103 | Remote host / multi-agent / subagent isolation | No daemon, hub, relay, mailbox, or subagent runtime is introduced; task/session ownership stays local and single-process. |
