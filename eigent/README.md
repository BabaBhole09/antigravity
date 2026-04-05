# Eigent Wiring

Eigent is launched through `scripts/eigent.sh`.

The wrapper exports these variables before starting Eigent:
- `EIGENT_OLLAMA_URL`
- `EIGENT_MODEL`
- `OLLAMA_HOST`

This keeps the orchestrator pinned to local Ollama without changing any global shell profile.
