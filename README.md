# Antigravity IDE

<p align="center">
  <img src="https://img.shields.io/badge/ANTIGRAVITY-IDE-0f172a?style=for-the-badge&logo=github&logoColor=white" alt="Antigravity IDE" />
  <img src="https://img.shields.io/badge/Local--First-Workspace-16a34a?style=for-the-badge" alt="Local-first workspace" />
</p>

<p align="center">
  <strong>Launch, validate, and operate your local AI workspace from one place.</strong>
</p>

Antigravity is a local-first workspace for development, orchestration, and tooling.

## What this workspace provides

- Unified shell surface for project operations
- Multi-backend routing with local fallback support
- Validation, report, and smoke-test runbooks
- Startup dashboard and profile bootstrap scripts

## Quick start

Open your local clone in VS Code or Cursor, then run:

```bash
bash scripts/antigravity
```

You can also run common tasks directly:

```bash
bash scripts/startup-dashboard.sh
bash scripts/validate.sh
bash scripts/report.sh
bash scripts/smoke.sh
bash scripts/coordination-audit.sh
bash scripts/shell-app.sh --open
```

## Workspace controls

- Startup dashboard
- Backend report
- Coordination audit
- Profile bootstrap
- Calculator project launcher

## Backend routing

The runtime uses an ordered fallback model:

1. Primary cloud endpoint
2. Local/LAN endpoint configured in `.env`
3. Local runtime endpoint

## Isolation guarantees

- Uses project-local `.env`
- Keeps tool behavior scoped to this folder
- Leaves global machine setup untouched

## Disclaimer

- This repository is a local-first workspace and orchestration surface, not a hosted SaaS product.
- Automated outputs are assistive and require human verification.
- Runtime behavior depends on local configuration, credentials, and network reachability.
- Do not commit secrets. Use environment variables and local secret management.

## Testing disclaimer

- Treat checks as health signals, not complete correctness guarantees.
- Re-run checks after changing dependencies, endpoints, or environment settings.
- Validate critical workflows before production use.

Recommended verification commands:

```bash
bash scripts/validate.sh
bash scripts/report.sh
bash scripts/smoke.sh
bash scripts/coordination-audit.sh
```

## Thanks to open-source tools

Built with support from open-source ecosystems and maintainers, including:

- VS Code-compatible tooling
- Local model runtimes
- Terminal multiplexer tooling
- Node.js and Python ecosystems

If we missed a dependency or project, open an issue or PR and we will add proper credit.
