# 安全政策 / Security Policy

## 简体中文

### 支持版本

| 版本 | 支持状态 |
| :--- | :--- |
| `0.2.x` | 当前维护，接收安全修复 |
| `< 0.2.0` | 不再维护 |

### 漏洞上报

请通过 GitHub Security Advisories 私密提交漏洞报告：

https://github.com/BlackenKPeach/MemoryVault/security/advisories/new

请勿在公开 Issue、PR 或讨论区中披露尚未修复的安全漏洞，也不要在报告中粘贴个人记忆内容、API Key、访问 `token` 或 `.runtime` 目录内容。

### 本地安全与数据流边界

- **零遥测与本地优先**：本软件不包含内置遥测、统计上报或广告 SDK。所有记忆内容默认以明文 Markdown 与 JSON 保存在用户本机。
- **本机服务与桌面隔离**：
  - 本地 HTTP 服务仅监听 `127.0.0.1`，并通过随机生成的 64 位十六进制 Bearer Token 进行鉴权。
  - 桌面端渲染进程启用 `contextIsolation: true`、`nodeIntegration: false` 与 `sandbox: true`，并拦截外部导航和权限请求。
- **密钥与打包隐私**：
  - API Key 在 Windows 下通过 DPAPI 加密保存于用户本地运行目录，不随记忆迁移包导出，也不会打入安装包。
  - 发布构建通过白名单校验（`scripts/verify-package.mjs`）确保安装包不含用户记忆、密钥、配置或日志。
- **外部模型接口责任边界**：
  - 整理模型与 Embedding API 默认关闭。当用户主动开启并配置外部接口后，相关记忆文本与输入会按功能需要发送至用户指定的接口服务商。
  - 第三方模型服务商的数据处理、留存与合规义务由用户与对应服务商自行约定和负责。
- **客户端配置写入说明**：
  - 一键接入功能仅按预设路径修改本机 AI 客户端配置（如 `GEMINI.md`、`AGENTS.md`、`CLAUDE.md`、`mcp_config.json`、`config.toml`、`cordis.patch.yml` 等）。
  - 修改前会创建备份；规则文件仅更新 `<!-- memory-vault:catalog:start/end -->` 标记块内的内容，不会覆盖用户自定义规则。

---

## English

### Supported Versions

| Version | Supported |
| :--- | :--- |
| `0.2.x` | Yes |
| `< 0.2.0` | No |

### Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories:

https://github.com/BlackenKPeach/MemoryVault/security/advisories/new

Do not disclose unpatched vulnerabilities in public issues, and never attach personal memories, API keys, local access tokens, or `.runtime` files.

### Local Security & Data Flow Boundaries

- **Zero Telemetry & Local-First**: MemoryVault includes no built-in telemetry or analytics. Memories are stored locally as plain Markdown and JSON files.
- **Loopback Service & Electron Isolation**:
  - The local HTTP service binds strictly to `127.0.0.1` and requires a random 64-hex-character Bearer token.
  - The desktop window runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`, blocking unexpected navigation and permission requests.
- **Secrets & Packaging Privacy**:
  - API keys are encrypted with Windows DPAPI in the local runtime directory and are excluded from migration archives and installers.
  - Release builds run a strict whitelist verification (`scripts/verify-package.mjs`) to guarantee zero user data or secrets are shipped.
- **External Model API Disclaimer**:
  - Processing and Embedding APIs are disabled by default. When explicitly enabled by the user, relevant text and memories are sent to the configured API endpoint; data privacy and compliance with that third-party provider are the responsibility of the user and the provider.
- **Client Config Writes**:
  - Connector setup only modifies known local AI client config files (`GEMINI.md`, `AGENTS.md`, `CLAUDE.md`, `mcp_config.json`, `config.toml`, `cordis.patch.yml`, etc.), creates backups before writing, and updates rule files strictly inside `<!-- memory-vault:catalog:start/end -->` markers.
