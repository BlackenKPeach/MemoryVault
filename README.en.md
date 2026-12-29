# MemoryVault · Local-First Cross-Client AI Memory

[简体中文](README.md) | English

<p align="left">
  <a href="https://github.com/BlackenKPeach/MemoryVault/releases"><img src="https://img.shields.io/badge/version-v0.2.1-5c5470?style=flat-square" alt="Version v0.2.1"></a>
  <a href="https://github.com/BlackenKPeach/MemoryVault/actions/workflows/test.yml"><img src="https://github.com/BlackenKPeach/MemoryVault/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f7a5a?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20x64-3a6ea5?style=flat-square" alt="Windows x64">
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933?style=flat-square" alt="Node >= 22.12">
  <img src="https://img.shields.io/badge/protocol-MCP%20Ready-6f58c9?style=flat-square" alt="MCP Ready">
</p>

**MemoryVault** is a local-first personal and project memory manager for Windows. It stores your preferences, conventions, and project context as **plain Markdown + JSON** (Obsidian-compatible) and shares them across **Antigravity, Codex, Claude Code, DeepSeek Harness (DSH), Cursor, Windsurf, Cline, Cherry Studio**, and any MCP client using a **persistent catalog + on-demand body** architecture.

---

## How It Works (Persistent Catalog + On-Demand Body)

```mermaid
flowchart LR
  V["Local Markdown Vault\nGlobal / Projects / Candidates"] --> C["Lightweight Catalog Builder\nsrc/catalog.mjs"]
  C -->|"Managed block auto-sync"| R["Client Rule Files\nGEMINI.md / AGENTS.md / CLAUDE.md"]
  C -->|"Handshake & tool"| M["MCP Server\ninitialize / memory_catalog"]
  R --> A["AI Clients\nAntigravity / Codex / Claude / DSH / Cursor"]
  M --> A
  A -->|"Fetch full body on demand"| G["memory_get / memory_search"]
  A -->|"Capture / explicit save"| Q["Durable Source + Background AI Review"]
  Q --> V
```

---

## Screenshots

### Tree Explorer & Markdown Reader
![Tree Explorer & Markdown Reader](docs/screenshots/tree.png)

### Cross-Client Status & Persistent Call Diagnostics
![Cross-Client Status & Diagnostics](docs/screenshots/diagnostics.png)

### Settings & Quick Utilities
![Settings Page](docs/screenshots/settings.png)

---

## Key Features

- **Persistent Catalog + On-Demand Body (0.1.8+ / enhanced in 0.2.1)**
  - Whenever memories are created, updated, forgotten, or reindexed, MemoryVault rebuilds a compact catalog (summaries for all global items within budget, degrading to protected-only, titles-only, then truncated; allows proactive `memory_remember` submission for background AI review).
  - Auto-syncs only the managed block (`<!-- memory-vault:catalog:start/end -->`) in client rule files (`GEMINI.md`, `AGENTS.md`, `CLAUDE.md`) without touching your own rules.
  - Exposes the live catalog via MCP `initialize.instructions` and the `memory_catalog` tool so clients save tokens while never losing awareness of your vault.
- **Antigravity Auto-Capture Hooks & Config Resilience (0.2.1)**
  - Adds `connectors/antigravity-hook.mjs` and configures `~/.gemini/config/hooks.json` (`PreInvocation` at `invocationNum === 0` and `SessionStart`) for automatic conversation capture and context injection.
  - Preflight-validates all JSON/YAML client configs before writing, strips UTF-8 BOMs, and tolerates empty files, `mcpServers: null`, and YAML `null`.
  - Returns lean MCP payloads for `memory_get` / `memory_search` / `memory_catalog` (omitting `source_ids`, stale `quote`, `decision_reason`, `usage`, and duplicate `markdown` to save context while keeping disk audit trails and desktop UI views intact).
- **Practical Utilities (0.2.0)**
  - **One-click Universal MCP Config**: Copy ready-to-use JSON for Cursor, Windsurf, Cline, Cherry Studio, Claude Desktop, and any MCP client.
  - **Catalog Preview**: Inspect the exact markdown catalog and character count synced to AI clients.
  - **Vault Compact & Cleanup**: Safely purge revision history, orphan raw sources, forgotten tombstones, completed jobs, old usage logs, and expired items while keeping active memories intact.
  - **Custom App Icon & CI**: Branded desktop/tray/installer icon and automated GitHub Actions test workflow.
- **Persistent Cross-Client Diagnostics (0.1.9)**
  - Identifies Antigravity, Codex, Claude Code, DSH, and other MCP clients automatically.
  - Persists call counts and per-action logs (`initialize` / `catalog` / `search` / `get`) to `.memory/state.json` without bumping vault `revision`. Browsing in the desktop UI never pollutes AI telemetry.
- **Background AI Maintenance & Review**
  - All captured messages are saved durably first (buffered locally if offline).
  - With a processing LLM configured, MemoryVault decides whether to create, update, merge, queue for confirmation, or ignore — performing a second review pass before committing with full revision history and forget tombstones.
- **Local-First & Privacy-Safe**
  - Plain Markdown storage with strict global vs. project scope isolation.
  - Separate Processing and Embedding APIs (external OpenAI-compatible or local). API keys are encrypted with Windows DPAPI and never included in exports.
  - Optional persisted Embedding vector cache with graceful fallback to full-text search.
  - Strict whitelist packaging ensures zero user memories, keys, or logs ever ship in installers.

---

## Quick Start

### Option 1: Windows Installer (Recommended)

Download the latest `MemoryVault-Setup-x.x.x-x64.exe` (and optional `.sha256` checksum) from **[Releases](https://github.com/BlackenKPeach/MemoryVault/releases)**.

- Bundles Electron and Node.js — no dev setup or `npm` required.
- **Default vault path**: `%USERPROFILE%/MemoryVault/Memories`
- **Default runtime & encrypted keys path**: `%LOCALAPPDATA%/MemoryVault/runtime`
- Closing the window keeps the local service running in the system tray. Uninstalling preserves your memories.
- Note: The installer is not yet code-signed, so Windows may display an "Unknown publisher" warning on first run.

### Option 2: Run from Source

Requires **Node.js >= 22.12** (Windows x64 for full tray and DPAPI support).

```powershell
git clone https://github.com/BlackenKPeach/MemoryVault.git
cd MemoryVault
npm install
npm start
```

---

## Client Integration

Use the **system tray menu** or **Settings → Client Integration** in the desktop app, or run:

```powershell
npm run connectors
```

For any other MCP client (Cursor, Windsurf, Cline, Cherry Studio, Claude Desktop), click **Settings → Copy Universal MCP Config**.

| Client | Integration | Activation |
| :--- | :--- | :--- |
| **Antigravity / Gemini** | `~/.gemini/config/mcp_config.json` + `~/.gemini/config/hooks.json` + `~/.gemini/GEMINI.md` | Start a new chat |
| **Codex** | Hooks + `config.toml` MCP + `~/.codex/AGENTS.md` | Trust Hooks in Codex & restart session |
| **Claude Code** | `~/.claude/CLAUDE.md` catalog sync (if present) | Pair with MCP config |
| **DeepSeek Harness (DSH)** | `cordis.patch.yml` local plugin | Restart DSH client |
| **Any MCP Client** | Universal MCP JSON (`connectors/mcp.mjs`) | 6 tools + handshake catalog |

**MCP Tools (6)**: `memory_catalog`, `memory_search`, `memory_get`, `memory_remember`, `memory_correct`, `memory_forget`.

---

## Vault Structure

```text
Memories/
  全局记忆/                 # Global memories shared across projects
  项目记忆/<project>/       # Project-scoped memories with stable project IDs
  待确认/                   # Unconfirmed candidates (excluded from recall)
  .memory/                  # Raw sources, history, transaction journal, usage state
  vault.json                # Vault identity & format version
  FORMAT.md                 # Format documentation
```

You can inspect and edit `.md` files directly in Obsidian or any editor; MemoryVault rescans and tracks external edits automatically. Do not run two writer instances against the same vault.

---

## Testing & Packaging

```powershell
# Run core & integration tests
npm test

# Build Windows x64 installer with privacy whitelist verification
npm run dist:win

# Run full NSIS install / launch / uninstall acceptance
npm run test:installer
```

---

## Security & Privacy

- MemoryVault contains no built-in telemetry or analytics. Memories are stored locally as plain Markdown/JSON, and API keys are encrypted with Windows DPAPI (never included in migration archives or installers).
- When you explicitly enable a Processing or Embedding API, relevant text and memories are sent to your configured provider; privacy and compliance for that third-party service remain between you and the provider.
- See [SECURITY.md](SECURITY.md) for the full security boundary and private vulnerability reporting instructions.

---

## License & Trademark Notice

- Released under the [MIT License](LICENSE) (`Copyright (c) 2026 BlackenKPeach`). You may freely use, modify, distribute, and commercialize the code under the license terms provided the copyright and permission notices are preserved.
- Third-party dependency notices are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
- **Trademark Notice**: The MIT License covers the source code only, not official branding. The "MemoryVault" name, custom application icons (`desktop/icon.png`, `build/icon.ico`), and official identifiers belong to the author for official releases. Forks or commercial derivatives must not impersonate the official project or imply endorsement by the author.
