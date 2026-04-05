# 🌌 Antigravity: The Ultimate Multi-Agent Console

Welcome to **Antigravity**, a state-of-the-art orchestration layer designed for high-intensity autonomous engineering. This manual covers every feature, control, and troubleshooting protocol for your environment.

---

## 🎯 Architecture Overview
Antigravity is a "Manager of Managers" (MoM) system. It coordinates three specialized AI agents to solve complex coding tasks:
- **Aider (Orchestrator)**: Strategic planning and final quality review.
- **ClawCode (Worker)**: Heavy implementation, middleware, and logic.
- **EigenT (Validator)**: Test suite generation and requirements validation.

---

## 🔘 Control Palette: Orchestration Modes
You can shift the system's "Brain" in real-time using slash commands in the chat.

| Command | Driver | Best For... |
| :--- | :--- | :--- |
| `/mode local` | **GTX 1050 (Ollama)** | Low-latency, privacy-first offline work. |
| `/mode hybrid` | **Local + Remote** | **Gold State**: Strategic planning + heavy coding. |
| `/mode cloud` | **Remote Vortex** | Massive refactors and large-scale logic. |
| `/mode gemini` | **Google Cloud** | Highest intelligence & 4-key load balancing. |

> [!TIP]
> **Gemini Load Balancing**: In Gemini mode, the system automatically rotates through your 4 keys to ensure you never hit rate limits during parallel agent runs.

---

## 🖥️ UI Navigation & Features

### 📁 Sidebar Panels
- **Files**: Navigate and edit your workspace at `/home/invinsible/code/antigravity`.
- **AI Agents**: Interactive dashboard for Aider, ClawCode, and EigenT.
- **Telegram Bot**: Monitor broadcast notifications sent to Chat ID `8579815527`.
- **Debugger (Bug Icon)**: Real-time "Heartbeat" monitor for the background servers.
- **Settings (Gear Icon)**: View your **Global IPv6 Address** and active AI mode.

### ⌨️ Terminal Controls
- Type standard Shell commands to execute tasks in your workspace.
- **Stop Command**: Use the "Square" stop button to terminate hanging background tasks.

---

## 🌐 Connectivity & Networking
Antigravity is designed with **Dual-Stack Reachability** (IPv4 + Global IPv6).

- **Local Access**: `http://localhost:4789`
- **Global IPv6 Access**: `http://[2409:4090:4008:e600:d8a6:2b27:4f88:6172]:4789`
- **API Backend**: Listening on port `4310`.

---

## 🛠️ System Persistence (Systemd)
The console is managed by a Linux background service: **`antigravity.service`**.

| Action | Command |
| :--- | :--- |
| **Check Health** | `sudo systemctl status antigravity` |
| **Restart System** | `sudo systemctl restart antigravity` |
| **Live Logs** | `journalctl -u antigravity.service -f` |

---

## 🚑 Troubleshooting Protocol

### 1. Connection Refused (ERR_CONNECTION_REFUSED)
- **Cause**: The background service might be down.
- **Fix**: Run `sudo systemctl restart antigravity`.

### 2. Rate Limit (429 Resource Exhausted)
- **Cause**: Pushing the Gemini API too hard.
- **Fix**: The system rotates keys automatically, but you can switch to `/mode hybrid` or `/mode cloud` to use the Remote Vortex instead.

### 3. Port Conflicts
- **Cause**: Multiple instances running on port 4789.
- **Fix**: `fuser -k 4789/tcp 4310/tcp` followed by a service restart.

### 4. Telegram Notifications Not Arriving
- **Cause**: Bot polling stopped or Chat ID mismatch.
- **Fix**: Check `journalctl` for "Telegram bot started" logs. Message the bot `/start` to re-register.

---

> [!IMPORTANT]
> Always keep your **`.env`** file up to date in the root directory. Credentials for Gemini, Vortex, and Telegram are sourced directly from there.

**Version**: 2.0 (Gold State Recovery)
**Last Updated**: 2026-04-05
