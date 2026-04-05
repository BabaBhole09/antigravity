# Antigravity Workspace

This workspace is the local-first coding surface for Antigravity.

Antigravity IDE means this project-local workspace is the integration point for Claude Code, Eigent, Gemini, the LAN LLM, and Ollama.

Operational rules:
- Use `scripts/claude.sh` for Claude Code sessions.
- Use `scripts/eigent.sh` for Eigent sessions.
- Use the VS Code tasks named `Antigravity:*` when launching from the IDE.
- Keep Claude Code on `ANTHROPIC_BASE_URL` from `.env`.
- Keep Eigent on local Ollama from `.env`.
- Do not modify global `~/.claude`, `~/.aider.conf.yml`, or system Ollama settings from this workspace.

Roles:
- IDE: Antigravity workspace rooted at `/home/invinsible/code/antigravity`
- Coding client: Claude Code CLI
- Main coding LLM: Gemini (via Google AI Studio) with 4-key rotation; falls back to `http://192.168.31.55:5002` (vortex-14b:latest) then local Ollama
- Agent orchestrator: Eigent
- Eigent backend: local Ollama at `http://127.0.0.1:11434`
