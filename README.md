# MemoryVault · 本地优先的跨 AI 记忆库

简体中文 | [English](README.en.md)

<p align="left">
  <a href="https://github.com/BlackenKPeach/MemoryVault/releases"><img src="https://img.shields.io/badge/version-v0.2.1-5c5470?style=flat-square" alt="Version v0.2.1"></a>
  <a href="https://github.com/BlackenKPeach/MemoryVault/actions/workflows/test.yml"><img src="https://github.com/BlackenKPeach/MemoryVault/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f7a5a?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20x64-3a6ea5?style=flat-square" alt="Windows x64">
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933?style=flat-square" alt="Node >= 22.12">
  <img src="https://img.shields.io/badge/protocol-MCP%20Ready-6f58c9?style=flat-square" alt="MCP Ready">
</p>

**MemoryVault** 是一个运行在本机的个人与项目记忆管理系统，帮助你把分散在各个 AI 客户端里的偏好、约定和项目背景统一存成**可读的 Markdown + JSON**（兼容 Obsidian），并通过 **目录常驻 + 正文按需** 的方式共享给 Antigravity、Codex、Claude Code、DeepSeek Harness（DSH）、Cursor、Windsurf、Cline、Cherry Studio 以及任意 MCP 客户端。

---

## 工作原理（目录常驻 + 正文按需）

```mermaid
flowchart LR
  V["本地 Markdown 记忆库\n全局记忆 / 项目记忆 / 待确认"] --> C["轻量目录生成器\nsrc/catalog.mjs"]
  C -->|"标记块自动同步"| R["客户端规则文件\nGEMINI.md / AGENTS.md / CLAUDE.md"]
  C -->|"握手与按需工具"| M["MCP 服务\ninitialize / memory_catalog"]
  R --> A["AI 客户端\nAntigravity / Codex / Claude / DSH / Cursor"]
  M --> A
  A -->|"涉及主题时按需拉正文"| G["memory_get / memory_search"]
  A -->|"捕获对话 / 确认保存"| Q["原文落盘 + 后台 AI 整理复核"]
  Q --> V
```

---

## 界面预览

### 树状记忆与 Markdown 阅读
![树状记忆与 Markdown 阅读界面](docs/screenshots/tree.png)

### 多客户端运行状态与持久化调用诊断
![多客户端运行状态与持久化调用诊断弹窗](docs/screenshots/diagnostics.png)

### 模型配置与快捷工具
![设置页面](docs/screenshots/settings.png)

---

## 核心亮点

- **目录常驻 + 正文按需（0.1.8+ / 0.2.1 增强）**
  - 每次记忆新增、修改、遗忘或重建索引时，后台自动生成轻量目录清单（预算内为全部全局记忆附带简短摘要，超出预算依次降级为仅重要保护记忆带摘要、仅列 ID 与标题、截断；提示语允许主动调用 `memory_remember` 提交后台 AI 整理与复核）。
  - 自动同步到各客户端规则文件（Antigravity `GEMINI.md`、Codex `AGENTS.md`、Claude `CLAUDE.md`），只更新 `<!-- memory-vault:catalog:start/end -->` 标记块内的内容，**不覆盖你自己的规则**。
  - 同时通过 MCP 握手（`initialize.instructions`）和 `memory_catalog` 工具下发目录；平时不硬塞大段正文省 Token，聊到相关主题再按需用 `memory_get(id)` / `memory_search(query)` 拉取完整内容。
- **Antigravity 自动采集 Hooks & 配置容错（0.2.1）**
  - 新增 `connectors/antigravity-hook.mjs` 并自动写入 `~/.gemini/config/hooks.json`，在 `PreInvocation`（每轮首调）与 `SessionStart` 自动采集用户输入并注入相关记忆上下文。
  - 一键配置新增全量 JSON/YAML 前置预检，自动剥离 UTF-8 BOM 并兼容空配置文件、`mcpServers: null` 与 YAML `null`。
  - 精简 MCP `memory_get` / `memory_search` / `memory_catalog` 返回载荷（省略 `source_ids`、旧 `quote`、`decision_reason`、`usage` 与重复 `markdown`，磁盘审计与桌面端视图保持完整）。
- **开箱即用的效率工具（0.2.0）**
  - **一键复制通用 MCP 配置**：设置页直接生成标准 JSON 配置，10 秒接入 Cursor、Windsurf、Cline、Cherry Studio、Claude Desktop 等任意 MCP 工具。
  - **预览同步给 AI 的目录**：直观查看当前目录全文、版本与字符数，方便调整哪些全局记忆勾选“重要记忆保护”。
  - **清理历史与非活跃残留**：迁移页一键清除历史修订、孤立原文来源、遗忘黑名单、已完成任务及已失效条目（保留全部正式存活记忆，可选是否一并清理待确认条目）。
  - **专属应用图标 & 自动 CI 测试**：自定义桌面/托盘/安装包图标，GitHub Actions 每次提交自动跑回归测试。
- **多客户端共享与持久化诊断（0.1.9）**
  - 支持 **Antigravity**、**Codex**（Hooks + MCP）、**Claude Code**、**DeepSeek Harness（DSH）** 及任意 MCP 客户端。
  - 自动识别客户端来源并持久化记录调用类型（握手目录 / 读取目录 / 检索记忆 / 读取正文），重启软件不丢统计；前台翻阅记忆不会污染 AI 调用记录。
- **后台 AI 自动整理与二次复核**
  - 所有接入消息先可靠保存原文（服务未开时本地暂存，恢复后自动补传），不会丢数据。
  - 开启整理 API 后，后台 AI 结合现有记忆决定**新增、补充、修订、合并、放进待确认或忽略**；落库前做二次复核并保留完整修订历史与遗忘黑名单。
- **本地可控 & 隐私安全**
  - 明文 Markdown 存储，按“全局记忆 / 项目记忆 / 待确认”严格隔离项目边界。
  - 整理模型与 Embedding 模型分开配置，支持外部兼容接口或本地模型；API Key 通过 Windows DPAPI 加密保存，不随记忆导出。
  - 可选 Embedding 语义检索，向量缓存落盘（重启免重算），超时或不可用时自动退回全文检索。
  - 净数据白名单打包：构建产物不包含任何用户记忆、密钥、设置或日志。

---

## 快速开始

### 方式一：Windows 安装版（推荐）

前往本仓库的 **[Releases](https://github.com/BlackenKPeach/MemoryVault/releases)** 页面下载最新的 `MemoryVault-Setup-x.x.x-x64.exe`（可同时核对同名的 `.sha256` 校验文件），双击按向导安装即可。

- 安装包内置 Electron 与 Node.js，无需另行安装开发环境或执行 `npm`。
- **记忆默认保存位置**：`%USERPROFILE%/MemoryVault/Memories`
- **配置与密钥默认位置**：`%LOCALAPPDATA%/MemoryVault/runtime`
- 关闭管理窗口后后台服务继续驻留系统托盘；卸载会保留记忆数据并清理自启项。
- 当前版本尚未做发布者代码签名，Windows 首次运行可能会提示“未知发布者”。

### 方式二：从源码运行

环境要求：**Node.js >= 22.12**（Windows x64 完整支持桌面托盘与 DPAPI 密钥加密）。

```powershell
git clone https://github.com/BlackenKPeach/MemoryVault.git
cd MemoryVault
npm install
npm start
```

开发版数据默认存放在项目同级的 `../Memories`，运行配置与密钥位于 `.runtime/`（已在 `.gitignore` 中忽略，请勿公开提交）。也可运行 `npm run start:console` 在终端查看服务输出。

---

## 客户端接入

安装版可在**系统托盘菜单**或**设置页 → 客户端接入**一键配置；源码版可运行：

```powershell
npm run connectors
```

或者在**设置页 → 后台与连接 → 复制通用 MCP 配置**直接复制 JSON，粘贴到 Cursor / Windsurf / Cline / Cherry Studio / Claude Desktop 等客户端即可。

| 客户端 | 接入方式 | 生效说明 |
| :--- | :--- | :--- |
| **Antigravity / Gemini** | `~/.gemini/config/mcp_config.json` + `~/.gemini/config/hooks.json` + `~/.gemini/GEMINI.md` 目录同步 | 重开新对话生效 |
| **Codex** | Hooks + `config.toml` MCP + `~/.codex/AGENTS.md` 目录同步 | 在 Codex 中审阅信任 Hooks 并重开会话 |
| **Claude Code** | `~/.claude/CLAUDE.md` 目录同步（若目录存在） | 配合 MCP 接入使用 |
| **DeepSeek Harness (DSH)** | `cordis.patch.yml` 本地插件 | 重启对应 DSH 客户端生效 |
| **其他 MCP 客户端** | 一键复制通用 MCP 配置（`connectors/mcp.mjs`） | 握手即得目录，共 6 个工具 |

**MCP 工具列表（共 6 个）**：`memory_catalog`、`memory_search`、`memory_get`、`memory_remember`、`memory_correct`、`memory_forget`。

---

## 界面概览（4 个页面）

- **树状记忆**：逐层浏览真实 Markdown 目录，查看摘要、全文搜索、新建项目/文件夹、编辑与移动、查看原文来源与修订历史、遗忘。
- **待确认记忆**：人工审核归属或语义不明确的候选条目，确认后才进入正式召回。
- **记忆迁移**：导出完整恢复包 ZIP 或可阅读 Markdown 副本；导入前校验并预览重复/冲突/项目映射（单包上限 24MB）；一键重建摘要与清理历史残留。
- **设置与诊断**：分别配置整理 API 与 Embedding API、测试连接、绑定工作目录到项目、预览同步目录、复制通用 MCP 配置、暂停/恢复采集、开关登录自启，以及在**运行状态与诊断**中查看各客户端事件数、调用次数和最近调用明细。

---

## 记忆库目录结构

```text
Memories/
  全局记忆/                 # 跨项目生效，可自由建子目录
  项目记忆/项目名/          # 绑定独立项目 ID，与其他项目严格隔离
  待确认/                   # 候选条目，不直接作为正式事实召回
  .memory/                  # 来源原文、修订历史、事务日志与调用统计
  vault.json                # 记忆库身份与格式版本
  FORMAT.md                 # 格式说明
```

你可以直接用编辑器或 Obsidian 查看与修改 `.md` 文件；服务会在读写前自动重新扫描并记录修订。**请勿让两个服务实例同时写入同一个记忆库。**

---

## 测试与净数据打包

```powershell
# 运行核心与集成测试
npm test

# 构建 Windows x64 安装包（含白名单无数据检查）
npm run dist:win

# 运行真实 NSIS 安装 / 启动 / 卸载验收（建议先退出正在运行的安装版）
npm run test:installer
```

Windows 下也可直接双击根目录的 `一键打包.cmd`。构建产物输出在 `dist/`，包含安装包、`.sha256` 校验文件和 `package-privacy.json` 检查报告。

---

## 安全与隐私

- 本软件无内置遥测、统计上报或广告组件；所有记忆默认以明文 Markdown/JSON 保存在本机，API Key 通过 Windows DPAPI 加密存储，不随迁移包导出、不进入安装包。
- 当你主动开启整理模型或 Embedding API 时，相关记忆文本会发送至你自行配置的接口服务商，第三方服务商的数据隐私与合规义务由用户与对应服务商负责。
- 完整安全边界与私密漏洞上报方式见 [SECURITY.md](SECURITY.md)。

---

## 开源协议与品牌声明

- 本项目基于 [MIT License](LICENSE) 开源（`Copyright (c) 2026 BlackenKPeach`），允许依协议条款自由使用、修改、分发与商用（须保留原始版权与许可声明）。
- 第三方开源组件许可清单见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。
- **商标与品牌声明**：MIT 协议仅授权代码，不包含官方品牌标识。「MemoryVault」名称、专属应用图标（`desktop/icon.png`、`build/icon.ico`）及官方标识仅归原作者用于官方发行版；二次分发或商业衍生版本不得冒用官方名义或暗示获得原作者背书。
