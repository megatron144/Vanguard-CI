# Architectural & Design Decisions

This document records conventions chosen where the Vanguard-CI specification left implementation details open.

## 1. Repository & Workspace Layout
- **IDE Workspace vs `~/projects/`:** `/Users/adityaraj/Vanguard-CI` is the active IDE workspace root. `~/projects/Vanguard-CI` is symlinked to `/Users/adityaraj/Vanguard-CI`, while `~/projects/Vanguard-CI-GitOps` and `~/projects/jenkins-shared-library` live alongside it under `~/projects/`.
- **Git default branch:** `main` is configured as the initial branch for all three repositories (`git init -b main`).

## 2. Node.js Runtime & Dependencies
- **ESM everywhere in Node:** Both `api/` and `worker/` set `"type": "module"` and target Node.js 20 LTS (`node:20-alpine` in Docker, `engines.node >= 20`).
- **Tests:** `api/` and `worker/` use built-in `node:test` and `node:assert/strict` with zero external test runner dependencies.

## 3. Shared Rules & Standalone Sandbox Build Context
- `shared/rules.json` is the single source of truth for CWE rules across `api` (rules version for diff hashing) and `worker` (regexes + remediation + patch templates).
- Because `docker build -f sandbox/Dockerfile -t debarr/vanguard-sandbox:latest sandbox` uses `sandbox/` as its build context, `sandbox/default-rules.json` mirrors `shared/rules.json` as an image fallback, while `dockerDriver.js` also injects the live `shared/rules.json` into `/work/.vanguard-rules.json` via `putArchive` at scan time.
- All `patterns` in `shared/rules.json` are written as standard Rust-regex / JS-RegExp compatible expressions (no lookahead/lookbehind) so `ripgrep` inside the sandbox and JavaScript in the worker share identical pattern matching, with rule-specific JS validators handling context and false-positive filtering.

## 4. Failed Scans Metric Label
- `vanguard_scans_total` uses `status="completed|failed|fallback"` and `severity="CRITICAL|HIGH|MEDIUM|LOW|CLEAN|UNKNOWN"`. When a scan terminates with `status="failed"`, `severity="UNKNOWN"` is recorded.

## 5. Seed & Demo Tenant Credentials
- `api/scripts/seed.js` is idempotent: if tenant `demo` already exists, it leaves it untouched and exits 0.
- If `DEMO_API_KEY` or `DEMO_WEBHOOK_SECRET` are provided via environment variables, `seed.js` uses them; otherwise it generates cryptographically random 48-char hex strings and prints them once on creation.

## 6. Embedded Worker & Docker Build Context
- Root directory `.` is the Docker build context for `api/Dockerfile`, `worker/Dockerfile`, and `client/Dockerfile`.
- `api/Dockerfile` copies `shared/rules.json` to `/app/shared/rules.json` and `worker/src` to `/app/worker-src` so `EMBEDDED_WORKER=true` runs the exact same `processScan` pipeline in-process without duplicating engine code.

## 7. Diff Normalization & Line Mapping
- `diffHash` normalizes CRLF to LF, strips trailing whitespace per line, drops `index <sha>..<sha>` lines, and strips trailing timestamps on `---`/`+++` diff file header lines.
- When scanning unified diffs, only `+` added lines (excluding `+++` headers) are analyzed, and findings report the exact new-file line numbers computed from `@@ -a,b +c,d @@` hunk headers.

## 8. GitHub Webhook Commit Status Threshold
- When `GITHUB_TOKEN` is set, `vanguard-ci/security-gate` posts `pending` on enqueue and `failure` on completion if the scan severity is `HIGH` or `CRITICAL` (default tenant gate threshold `HIGH`), otherwise `success`.
