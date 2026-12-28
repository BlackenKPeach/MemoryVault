# 开发状态

更新：2026-12-28，当前版本 0.1.9。Windows x64 安装包自带运行环境，净数据打包不包含用户数据。

消息先保留原文，后台 AI 结合现有记忆维护；非空方案写入前复核长期价值、证据和当前状态，经范围、修订与事务校验落库，保留 ID、来源与历史。开发状态维护当前快照，详细过程留在工程文档与修订历史。

目录常驻 + 正文按需（0.1.8）：新增 `src/catalog.mjs`，提供只读扫描、核心摘要与标题目录生成、预算降级（超出 `maxChars` 先省去摘要再截断）及标记块合并（`<!-- memory-vault:catalog:start/end -->`）。服务端新增 `GET /api/catalog` 并在记忆变更及重建索引时自动同步 `connectors.json` 中已登记的客户端规则文件（Antigravity `GEMINI.md`、Codex `AGENTS.md`、Claude `CLAUDE.md`），不覆盖标记外内容且隔离测试运行目录。MCP（`connectors/mcp.mjs`）新增 `memory_catalog` 工具并在握手 `initialize.instructions` 返回实时目录。接入安装器（`scripts/install-connectors.mjs`）支持 Antigravity `mcp_config.json` 预检与合并写入、全部规则文件标记预检与同步，以及在移除自身 `codex-hook.mjs` 后清理由此产生的空分组（避免后续累积）。

MCP 调用统计与持久化（0.1.9）：扩展客户端白名单支持 `antigravity`、`claude`、`mcp`；`Vault` 新增 `saveState()` 与 `recordUsage()`，在不递增 `revision` 的前提下把客户端调用统计（`calls` / `last_action`）与最近调用记录（含 `action`：`initialize` / `catalog` / `search` / `get`）持久化至 `.memory/state.json`。`mcp.mjs` 自动识别客户端名（支持 `MEMORY_VAULT_CLIENT` 环境变量与握手 `clientInfo.name` 兜底），统一上报 `memory_catalog`、`memory_search`、`memory_get`、`memory_remember` 调用；`GET /api/memory` 与 `GET /api/catalog` 仅在携带 `client` 参数时记录调用（不污染前台浏览）；诊断界面动态展示全部客户端及操作类型。

召回约定：每轮完整提供全部 status=active 且受保护（`protected=true`）的全局记忆，其余全局记忆与项目记忆按查询与预算裁剪；无效、待确认及已遗忘记忆不注入也不进入目录。

最新验证：核心与集成测试 76 项中 75 通过、1 因缺 DSH V4 校验包跳过（含 MCP `antigravity` 握手/目录/读取/检索/写入调用记录与落盘持久化测试）。0.1.9 净数据构建与真实 NSIS 安装/卸载验收通过（`dist/MemoryVault-Setup-0.1.9-x64.exe`，`dist/package-privacy.json` 显示 `userDataIncluded: false`）。本机升级实测 MCP 4 类调用均返回正常，`/api/state` 与磁盘 `state.json` 均记录客户端调用统计及 `provided_to_connector` 调用记录，且 `revision` 不变。

默认路径：安装版记忆库 `%USERPROFILE%/MemoryVault/Memories`；运行配置 `%LOCALAPPDATA%/MemoryVault/runtime`。制品：`dist/MemoryVault-Setup-0.1.9-x64.exe`；证据：`test-output/installer-result.json`、`dist/package-privacy.json`。

待办：发布者代码签名、真实 Windows 登录自启、自动更新器，以及不同客户端重启信任后的更多实机联调。
