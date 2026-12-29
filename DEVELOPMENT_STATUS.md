# 开发状态

更新：2026-12-30，当前版本 0.2.1。Windows x64 安装包自带运行环境，净数据打包不包含用户数据。

消息先保留原文，后台 AI 结合现有记忆维护；非空方案写入前复核长期价值、证据和当前状态，经范围、修订与事务校验落库，保留 ID、来源与历史。开发状态维护当前快照，详细过程留在工程文档与修订历史。

目录常驻 + 正文按需（0.1.8）：新增 `src/catalog.mjs`，提供只读扫描、核心摘要与标题目录生成、预算降级及标记块合并。服务端新增 `GET /api/catalog` 并在记忆变更及重建索引时自动同步客户端规则文件。MCP 新增 `memory_catalog` 并在握手 `initialize.instructions` 返回实时目录。

MCP 调用统计与持久化（0.1.9）：扩展客户端白名单支持 `antigravity`、`claude`、`mcp`；`Vault` 新增 `saveState()` 与 `recordUsage()`，在不递增 `revision` 的前提下持久化客户端调用统计与操作类型至 `.memory/state.json`。诊断界面动态展示全部客户端及操作明细。

实用工具与开源完善（0.2.0）：新增 `Vault.compact()` 与 `POST /api/compact`（清理历史修订、孤立来源、遗忘黑名单、已完成任务、旧调用记录及失效条目，保留正式记忆并支持可选清理待确认条目）；新增 `GET /api/mcp-config` 与设置页“复制通用 MCP 配置”、“预览同步目录”；生成专属应用图标（`desktop/icon.png`、`build/icon.ico`）并接入窗口、托盘、favicon 与 NSIS 安装/卸载图标；新增 GitHub Actions CI（`.github/workflows/test.yml`）与英文文档（`README.en.md`）。

Antigravity 自动采集与配置容错加固（0.2.1）：新增 `connectors/antigravity-hook.mjs` 并自动写入 `~/.gemini/config/hooks.json`（`PreInvocation` 在 `invocationNum === 0` 时与 `SessionStart` 均自动采集对话并经 `injectSteps` 注入上下文）；优化 `src/catalog.mjs` 目录提示语（允许主动调用 `memory_remember` 提交后台 AI 整理与复核）并将默认 `maxChars` 提至 3200、预算内为全部全局记忆输出摘要并按 `all -> protected -> none -> truncate` 降级；精简 MCP `memory_get`/`memory_search`/`memory_catalog` 及整理器 `read` 返回载荷（剔除 `source_ids`、过期 `quote`、`decision_reason`、`usage` 与重复 `markdown` 以节省上下文，磁盘审计与桌面端视图保持完整）；加固 `readJson`、`configureDsh` 与 `install-connectors.mjs`（剥离 UTF-8 BOM、容忍空 JSON / `mcpServers: null` / YAML `null`、全量配置前置预检并在弹窗展示 Antigravity 状态）。

召回约定：每轮完整提供全部 status=active 且受保护（`protected=true`）的全局记忆，其余全局记忆与项目记忆按查询与预算裁剪；无效、待确认及已遗忘记忆不注入也不进入目录。

默认路径：安装版记忆库 `%USERPROFILE%/MemoryVault/Memories`；运行配置 `%LOCALAPPDATA%/MemoryVault/runtime`。制品：`dist/MemoryVault-Setup-0.2.1-x64.exe`（待打包发布）；证据：`test-output/installer-result.json`、`dist/package-privacy.json`。

待办：发布者代码签名、真实 Windows 登录自启、自动更新器，以及不同客户端重启信任后的更多实机联调。
