# Antigravity — Multi-Agent AI Coding Workspace

<p align="center">
  <img src="https://img.shields.io/badge/ANTIGRAVITY-IDE-0f172a?style=for-the-badge&logo=github&logoColor=white" alt="Antigravity IDE" />
  <img src="https://img.shields.io/badge/Local--First-100%25_Offline_Capable-16a34a?style=for-the-badge" alt="Local-first" />
  <img src="https://img.shields.io/badge/Agents-Claude_·_Eigent-6366f1?style=for-the-badge" alt="Agents" />
  <img src="https://img.shields.io/badge/Cloud-Gemini_4--key_rotation-f59e0b?style=for-the-badge" alt="Gemini cloud" />
</p>

<p align="center">
  <strong>A local-first, multi-agent AI orchestration workspace that runs entirely on your machine or routes to Gemini in the cloud — your choice, automatically.</strong>
</p>

---

## What Antigravity actually does

Antigravity is a **Manager-of-Managers (MoM)** orchestration surface. You open one workspace, and it coordinates two AI agents — Claude Code (coder) and Eigent (planner/validator) — to execute complex engineering tasks autonomously. You decide whether those agents use a locally running model (Ollama, fully offline), a model on your LAN, or Google Gemini in the cloud. The system probes all backends on startup and picks the best available one automatically.

There is no SaaS. There is no account. Your code never leaves your machine unless you configure a cloud key.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Antigravity IDE                          │
│  (VS Code workspace + tmux startup dashboard)                   │
└────────────────────────┬────────────────────────────────────────┘
                         │ orchestrates
          ┌──────────────┴──────────────┐
          ▼                             ▼
  ┌──────────────┐             ┌──────────────────┐
  │  Claude Code │             │      Eigent       │
  │  (coder)     │             │  (planner /       │
  │              │             │   validator)      │
  └──────┬───────┘             └────────┬─────────┘
         │ routes to                    │ routes to
         ▼                             ▼
  ┌──────────────────────────────────────────────────────┐
  │                  Backend Router                       │
  │  1. Gemini (Google AI Studio, 4-key round-robin)      │
  │  2. LAN LLM  (your network, e.g. vortex-14b)         │
  │  3. Ollama   (localhost, 100% offline)                │
  └──────────────────────────────────────────────────────┘
```

### The two agents

| Agent | Role | Default backend |
|---|---|---|
| **Claude Code** | Writes, edits, and reviews code; runs shell commands; manages files | Gemini → LAN LLM → Ollama |
| **Eigent** | Plans objectives, generates execution steps, validates requirements | Local Ollama (`qwen2.5-coder:7b` or any model you pull) |

Claude Code is the heavy implementer. Eigent is the strategic planner that breaks down your goal and checks the work. Both are driven by `scripts/claude.sh` and `scripts/eigent.sh` respectively — thin wrappers that wire the right backend before the agent starts.

---

## Backend routing — cloud and 100% local

Antigravity supports three backends in priority order. The launcher probes each before starting and selects the first live one. You can also force a specific backend by editing `.env`.

### 1. Gemini (Google AI Studio) — primary

- Up to **4 API keys** configured in `.env`
- Keys are tried in order at startup; the first live key wins
- Automatically shifts to the next key on quota exhaustion (HTTP 429)
- Models: `gemini-2.0-flash` (configurable)

### 2. LAN LLM — fallback 1

- Any OpenAI-compatible server on your local network (LM Studio, llama.cpp, Ollama on another machine, etc.)
- Set `LOCAL_LLM_BASE_URL` and `LOCAL_LLM_MODEL` in `.env`
- Used automatically when Gemini keys are unavailable

### 3. Ollama — fallback 2 / always-available local

- Runs on `localhost:11434` by default
- **Fully offline, zero data leaves your machine**
- Also serves as the **dedicated Eigent backend** regardless of which backend Claude Code uses
- Pull any model: `ollama pull qwen2.5-coder:7b`, `ollama pull llama3`, etc.

The `scripts/report.sh` command shows exactly which backends are live and which key/model will be used before you start working.

---

## Agent usage flows

### Flow 1 — one-command startup (recommended)

```bash
bash scripts/startup-dashboard.sh
```

This opens a **tmux dashboard** with three panes side by side:

```
┌─────────────────┬──────────────────┐
│   REPORT pane   │   CLAUDE pane    │
│  (backend live  │  (Claude Code    │
│   status check) │   interactive)   │
├─────────────────┘                  │
│   EIGENT pane                      │
│   (planner/validator ready)        │
└────────────────────────────────────┘
```

REPORT runs once and shows which backends are live. CLAUDE and EIGENT drop you into the respective agent CLIs. You can type in any pane independently.

### Flow 2 — Eigent plans, Claude executes

```bash
# Ask Eigent to plan a task
bash scripts/eigent.sh run "add a REST endpoint for user authentication with JWT"

# Eigent responds with:
# 1. Objective understanding
# 2. Step-by-step execution plan
# 3. Parallelizable tasks
# 4. Risks and mitigations
# 5. First concrete action command

# Then hand the plan to Claude Code
bash scripts/claude.sh
```

Eigent outputs a structured plan with concrete shell commands. You review it, then paste the first action into the Claude Code session (or run it directly). Claude Code implements the code; Eigent validates the output.

### Flow 3 — Claude Code solo

```bash
bash scripts/claude.sh
```

Claude Code starts with the best available backend already wired in. You interact with it normally: ask it to write code, run tests, refactor, explain, etc. The backend selection (Gemini/LAN/Ollama) is transparent — you work the same way regardless.

### Flow 4 — health check before working

```bash
bash scripts/validate.sh      # checks all keys, models, tools, and .env isolation
bash scripts/report.sh        # colourised live/dead status for every backend
bash scripts/coordination-audit.sh  # verifies all scripts, tools, and server reachability
```

Run these any time a key expires, a model is updated, or you move to a different machine.

---

## Setup

### Prerequisites

| Tool | Purpose | Install |
|---|---|---|
| `ollama` | Local model runtime (required for Eigent) | [ollama.com](https://ollama.com) |
| `claude` CLI | Claude Code agent | `npm install` (included in `package.json`) |
| `tmux` | Startup dashboard | `sudo apt install tmux` |
| `jq` | JSON construction for Eigent payloads | `sudo apt install jq` |
| `curl` | Backend probing | pre-installed on most systems |

### Install

```bash
git clone https://github.com/BabaBhole09/antigravity.git
cd antigravity
npm install                  # installs Claude Code CLI locally
cp .env.example .env         # fill in your keys (see below)
ollama pull qwen2.5-coder:7b # Eigent's default model (runs fully offline)
```

### Configure `.env`

```bash
# Required for cloud mode — get free keys at aistudio.google.com
GEMINI_KEY_1=your-key-here
GEMINI_KEY_2=...             # optional: up to 4 keys for rotation

# Optional: LAN LLM (e.g. LM Studio on another machine)
LOCAL_LLM_BASE_URL=http://192.168.1.x:1234
LOCAL_LLM_MODEL=your-model-name

# Ollama — already works at defaults below if Ollama is running
EIGENT_OLLAMA_URL=http://127.0.0.1:11434
EIGENT_MODEL=qwen2.5-coder:7b
```

If you only want **100% local** operation: fill in the Ollama section and leave the Gemini keys blank. The router will use Ollama for both agents.

### Validate your setup

```bash
bash scripts/validate.sh
```

All checks green? You're ready.

### Start working

```bash
bash scripts/startup-dashboard.sh   # full dashboard (requires tmux)
# or
bash scripts/claude.sh              # Claude Code only
# or
bash scripts/eigent.sh run "describe your goal here"  # Eigent only
```

---

## Docker

A `docker-compose.yml` and `Dockerfile` are included for containerised deployment. The container uses `network_mode: host` so it can reach your local Ollama instance without additional configuration.

```bash
cp .env.example .env   # fill in credentials
docker compose up -d
```

The container exposes:
- Port `4789` — Antigravity UI / shell console
- Port `4311` — API server

Health check: `curl http://localhost:4789/api-server/api/healthz`

---

## Scripts reference

| Script / command | What it does |
|---|---|
| `bash scripts/startup-dashboard.sh` | tmux dashboard: report + Claude + Eigent panes |
| `bash scripts/claude.sh [args]` | Start Claude Code with auto-selected backend |
| `bash scripts/eigent.sh run "goal"` | Run Eigent planner against a goal |
| `bash scripts/report.sh` | Colourised live/dead status for all backends |
| `bash scripts/validate.sh` | Full workspace validation (keys, tools, isolation) |
| `bash scripts/coordination-audit.sh` | Check all scripts and server reachability |
| `bash scripts/smoke.sh` | Lightweight smoke test |
| `bash scripts/shell-app.sh --open` | Open the browser-based shell UI |
| `npm run dashboard` | Alias for startup-dashboard.sh |
| `npm run validate` | Alias for validate.sh |
| `npm run report` | Alias for report.sh |

---

## Optimisations

- **Probe before connect** — backends are checked with a 5–8 second timeout before any agent starts. No wasted session startup on a dead endpoint.
- **4-key Gemini rotation** — all four keys are tried in order. First live key wins. If one hits a quota limit (HTTP 429), the next session picks a different key.
- **Eigent is always local** — Eigent is pinned to Ollama regardless of Claude's backend. Planning and validation never leave your machine even in cloud mode.
- **Workspace isolation** — `.env`, `.claude/`, and all workspace state are confined to this folder. Global `~/.claude`, `~/.aider.conf.yml`, and system Ollama settings are never touched.
- **Telemetry off by default** — `DISABLE_TELEMETRY=true` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=true` are set in `.env.example`.
- **Persistent tmux session** — the startup dashboard creates a named tmux session (`antigravity`). Re-running `startup-dashboard.sh` reattaches instead of creating a duplicate.

---

## Security and privacy

- **No secrets in source** — `.env` is listed in `.gitignore`. The example file contains only placeholder values.
- **Local-first default** — with no cloud keys configured, everything runs on-device via Ollama.
- **Read-only mounts** — the Docker Compose configuration mounts the GitHub App private key as read-only (`:ro`).
- Automated outputs from AI agents are assistive and require human review before use in production.

---

## Acknowledgements

Built with and on top of:

- [Claude Code](https://github.com/anthropics/claude-code) — Anthropic's coding agent CLI
- [Ollama](https://ollama.com) — local model runtime
- [Gemini API](https://aistudio.google.com) — Google AI Studio
- VS Code, tmux, Node.js, Python, and the broader open-source ecosystem

Missing a credit? Open an issue or PR.
