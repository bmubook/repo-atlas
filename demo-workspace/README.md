# RepoAtlas Demo Workspace (`demo-workspace/`)

This bundled 5-project sandbox lets you explore RepoAtlas immediately without an API key (discovery, BPE token sizing, local secret redaction, folder breakdown, and template export) and test cross-repo reasoning when connected to SubQ Savant 1.4.

> **Scope note:** `demo-workspace/` is intentionally lightweight for instant onboarding. To verify Savant 1.4's multi-million-token advantage, select your own multi-repo workspace or connect a GitHub account with 10+ repositories (see the live `5.7M`-token benchmark in the root `README.md`).

## Bundled Demo Projects (5)

| Folder | Role / Type | Detected AI Tool(s) | What RepoAtlas Should Catch |
|---|---|---|---|
| `pulse-api/` | Node.js REST API (`backend`) | Cursor (`.cursorrules`), Claude Code (`CLAUDE.md`) | Serves `GET /api/v1/metrics` and `/api/v1/health`, has an unimplemented HMAC/retry `TODO`, and exposes a contract mismatch against `pulse-web`. |
| `pulse-web/` | Web dashboard client (`web`) | Antigravity (`.gemini/antigravity.json`), VS Code (`.vscode/settings.json`) | Calls `GET /api/v2/metrics` (broken route against `pulse-api`'s `/api/v1/metrics`). |
| `legacy-billing/` | Archived billing service (`backend`) | OpenCode (`.opencode/config.json`) | Contains clean, salvageable `webhookVerifier.js` (HMAC verification) and `retryQueue.js` (exponential backoff) modules ready for template export. |
| `doc-guard-cli/` | Python CLI (`cli`) | Claude Code (`CLAUDE.md`) | Standalone Python utility checking markdown files for stale links. |
| `ui-experiment/` | Static HTML/JS prototype (`web`) | Windsurf (`.windsurfrules`) | Early UI prototype with minimal scaffold code. |
