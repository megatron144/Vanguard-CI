# Vanguard-CI

**Vanguard-CI** is a multi-tenant AI and static-analysis security gatekeeper for pull requests, code snippets, and GitHub repositories. It blocks code that passes unit tests while shipping CWE-class vulnerabilities, without ever stalling CI/CD pipelines when external LLM or cache services degrade.

---

## 1. Problem & Solution

Traditional CI pipelines either run slow, heavyweight SAST tools or blindly trust LLM calls that stall builds during rate limits or outages. Vanguard-CI combines deterministic CWE pattern validation, hardened ephemeral sandboxing, SHA-256 diff caching, and adaptive Gemini Flash/Pro routing with automatic graceful degradation.

| Capability | Design | Benefit |
|---|---|---|
| **Zero CI Stalls** | Deterministic CWE engine + Gemini circuit breaker (3 failures -> 30s open) | Always completes as `deterministic_fallback` if Gemini is slow, down, or unconfigured |
| **No Wasted Tokens** | Normalized SHA-256 `diffHash` cached in Redis (`CACHE_TTL_SECONDS`) | Unchanged diffs return immediately as `cache_hit` |
| **Untrusted-Code Safety** | Hardened `alpine:3.20` sandbox (`--network none`, `--read-only`, `CapDrop ALL`, UID 10001) | Code is only ever read by `ripgrep`/`jq`, never executed |
| **Adaptive AI Routing** | Complexity score (LOC, branching, nesting, taint hints) routes `skip` / `flash` / `pro` | Saves latency & cost on trivial diffs; escalates complex code to `gemini-2.5-pro` |
| **Drop-In Jenkins Gate** | Shared Library step `vanguardAudit(failOn: 'HIGH')` | 3-line integration with fail-open/fail-closed policy (`onServiceError`) |
| **Redis Resilience** | Automatic fallback to in-memory TTL cache, limiter, and `EventEmitter` runner | Keeps `/healthz` 200 and scans flowing even if Redis drops |

---

## 2. Architecture & Flows

### System Architecture

```mermaid
flowchart LR
  User["Developer / Browser"] --> Client["React Client (Nginx :8080)"]
  GH["GitHub Webhook"] --> API["Vanguard API (:4000)"]
  Jenkins["Jenkins Pipeline"] --> API
  Client -->|/api & /socket.io| API

  API --> Mongo[(MongoDB :27017)]
  API --> Redis[(Redis :6379 / BullMQ)]
  Redis --> Worker["Vanguard Worker (:4100)"]
  Worker --> Mongo
  Worker --> Sandbox["Ephemeral Docker Sandbox (UID 10001)"]
  Worker --> Gemini["Gemini 2.5 Flash / Pro"]
  Worker --> GHStatus["GitHub Commit Status API"]

  Prom["Prometheus"] -->|/metrics| API
  Prom -->|/metrics| Worker
  Graf["Grafana"] --> Prom
  Jenkins -->|Update Image Tags| GitOps["Vanguard-CI-GitOps"]
  Argo["ArgoCD"] -->|Sync| K8s["k3d / Kubernetes"]
  GitOps --> Argo
```

### Scan Sequence

```mermaid
sequenceDiagram
  autonumber
  participant GH as GitHub / Client / Jenkins
  participant API as Vanguard API
  participant RL as Rate Limiter & HMAC
  participant Cache as Redis SHA-256 Cache
  participant Q as BullMQ / In-Process
  participant W as Worker & Sandbox
  participant LLM as Gemini Router
  participant DB as MongoDB & Socket.io

  GH->>API: POST /api/v1/webhooks/github or /scans
  API->>RL: Verify X-Hub-Signature-256 & Sliding Window
  RL-->>API: Allowed
  API->>Cache: Lookup diffHash (rulesVersion + tenantId + normalized diff)
  alt Cache Hit
    Cache-->>API: Cached findings & score
    API-->>GH: 202 { scanId, cacheHit: true }
  else Cache Miss
    API->>DB: Create Scan (status: queued)
    API->>Q: Enqueue audit job (+ pending GitHub status)
    API-->>GH: 202 { scanId, cacheHit: false }
    Q->>W: Dispatch job
    W->>W: sandbox_init (docker or inline) -> static_cwe
    W->>LLM: Complexity route (skip / flash / pro)
    alt LLM Healthy
      LLM-->>W: Refined remediations + extra findings
    else Timeout / Missing Key / Chaos / Circuit Open
      LLM-->>W: deterministic_fallback
    end
    W->>DB: Persist Scan, write Cache, publish progress
    DB-->>GH: Socket.io stage events + GitHub commit status
  end
```

### Degradation State Machine

```mermaid
stateDiagram-v2
  [*] --> Healthy: Mongo + Redis + Gemini OK
  Healthy --> LlmFallback: GEMINI_API_KEY missing / Chaos ON / 3 failures
  LlmFallback --> LlmHalfOpen: 30s cooldown elapsed
  LlmHalfOpen --> Healthy: Probe succeeds
  LlmHalfOpen --> LlmFallback: Probe fails

  Healthy --> InProcessRedisFallback: Redis unreachable or EMBEDDED_WORKER=true
  InProcessRedisFallback --> Healthy: Redis reconnects
```

### CI/CD & GitOps Flow

```mermaid
flowchart LR
  Commit["Git Push (Vanguard-CI)"] --> Test["Parallel Test (api, worker, client)"]
  Test --> Sonar["SonarQube Quality Gate"]
  Sonar --> OWASP["OWASP Dependency-Check"]
  OWASP --> Dogfood["vanguardAudit (failOn: HIGH)"]
  Dogfood --> Build["Docker Build (4 images)"]
  Build --> Trivy["Trivy Image Scan (CRITICAL,HIGH)"]
  Trivy --> Push["Push to Docker Hub (main)"]
  Push --> Bump["updateGitOpsRepo -> Vanguard-CI-GitOps"]
  Bump --> Argo["ArgoCD Auto-Sync"]
  Argo --> Cluster["k3d Cluster (vanguard namespace)"]
```

---

## 3. Quick Start (Docker Compose)

```bash
cp .env.example .env
# On Linux/macOS Colima where /var/run/docker.sock is group-owned, pass DOCKER_GID:
export DOCKER_GID=$(stat -c '%g' /var/run/docker.sock 2>/dev/null || stat -f '%g' /var/run/docker.sock 2>/dev/null || echo 0)
docker compose up -d --build
```

> [!NOTE]
> If port `8080` is already bound by Jenkins on your host, run `CLIENT_PORT=8088 docker compose up -d --build`.

Retrieve the provisioned `demo` tenant credentials from the one-shot `seed` container:

```bash
docker compose logs seed
```

Run a quick scan unauthenticated (`DEMO_MODE=true`) or with `X-Vanguard-Key`:

```bash
curl -sS -X POST http://localhost:4000/api/v1/scans \
  -H 'Content-Type: application/json' \
  -d '{"type":"snippet","filename":"app.js","content":"require(\"child_process\").exec(\"ls \" + req.query.dir)"}'
```

Run the automated smoke test & WebSocket verification:

```bash
make smoke
node scripts/ws-check.js
```

---

## 4. Local DevSecOps Lab (k3d + ArgoCD + Observability + Jenkins)

### Prerequisites
`docker`, `kubectl`, `kustomize`, `helm`, `k3d`, `jq`, `openssl`.

### 1. Bootstrap k3d, ArgoCD & kube-prometheus-stack
From `~/projects/Vanguard-CI-GitOps`:

```bash
./k3d/create-cluster.sh
echo "127.0.0.1 vanguard.localhost" | sudo tee -a /etc/hosts
```

Access URLs and ports:
- **Vanguard UI & API (Traefik Ingress):** `http://vanguard.localhost:8081` (k3d LB maps `8081:80@loadbalancer`)
- **ArgoCD UI:**
  ```bash
  kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath="{.data.password}" | base64 -d; echo
  kubectl port-forward svc/argocd-server -n argocd 8443:443
  ```
- **Grafana:**
  ```bash
  kubectl port-forward svc/kube-prometheus-stack-grafana -n monitoring 3000:80
  ```
  Import `grafana/vanguard-dashboard.json` manually or let the Grafana sidecar auto-load the `vanguard-grafana-dashboard` ConfigMap (`grafana_dashboard: "1"`).

### 2. Jenkins & SonarQube Setup
Required Jenkins plugins:
- Pipeline, Git, Docker Pipeline, Credentials Binding, SonarQube Scanner, OWASP Dependency-Check, Pipeline Utility Steps, Workspace Cleanup.

Required Jenkins Credential IDs:
- `dockerhub-creds` (Username with password — Docker Hub `debarr`)
- `github-pat` (Username with password — GitHub PAT for `megatron144/Vanguard-CI-GitOps`)
- `sonar-token` (Secret text — SonarQube token)
- `nvd-api-key` (Secret text — NVD API key for OWASP Dependency-Check)
- `slack-webhook` (Secret text — Slack incoming webhook URL)
- `vanguard-api-key` (Secret text — `X-Vanguard-Key` from `seed` logs)

Configure Global Pipeline Library in Jenkins (`Manage Jenkins -> System -> Global Trusted Pipeline Libraries`):
- Name: `jenkins-shared-library`, Default version: `main`, Source: `https://github.com/megatron144/jenkins-shared-library.git`.

---

## 5. Cloud Demo (MongoDB Atlas + Upstash + Render + Vercel)

1. **MongoDB Atlas (M0 Free Tier):** Create a cluster, create a database user, allowlist `0.0.0.0/0` (or Render outbound IPs) for demo, and copy `MONGO_URI`.
2. **Upstash Redis (Free Tier):** Create a Redis database and copy the `rediss://` `REDIS_URL`.
3. **Render Blueprint (`render.yaml`):**
   - Connect `Vanguard-CI` repo on Render using `render.yaml`.
   - It deploys `vanguard-api` on the free tier with `EMBEDDED_WORKER=true`, `SANDBOX_MODE=inline`, `DEMO_MODE=true`.
   - Set `MONGO_URI`, `REDIS_URL`, `CORS_ORIGINS` (your Vercel origin), and optionally `GEMINI_API_KEY`.
   - **Scaling to paid tier:** To split into separate `api` and `worker` services, set `EMBEDDED_WORKER=false` on `vanguard-api` and add a Render Background Worker service using `./worker/Dockerfile` (`dockerContext: .`).
4. **Vercel (`client/`):**
   - Import the repo with **Root Directory** set to `client/`.
   - Set environment variable `VITE_API_URL=https://<your-render-service>.onrender.com`.
   - Socket.io automatically connects to `VITE_API_URL` using `transports: ['websocket', 'polling']`.

---

## 6. Security Model

### Hardened Sandbox Flags (`worker/src/sandbox/dockerDriver.js`)

| Flag / Setting | Value | Mitigation |
|---|---|---|
| `NetworkDisabled` / `NetworkMode` | `true` / `'none'` | Blocks data exfiltration & reverse shells |
| `ReadonlyRootfs` | `true` | Prevents tampering with system binaries or `/opt/vanguard/scan.sh` |
| `CapDrop` | `['ALL']` | Drops all Linux kernel capabilities |
| `SecurityOpt` | `['no-new-privileges']` | Blocks setuid privilege escalation |
| `PidsLimit` | `64` | Mitigates fork bombs |
| `Memory` / `NanoCpus` | `256 MB` / `0.5 vCPU` | Prevents resource exhaustion DoS |
| `Tmpfs` | `/tmp`, `/work` (`noexec,nosuid`) | Prevents executing dropped binaries even in writable scratch mounts |
| `User` | `10001:10001` | Unprivileged non-root execution |
| Input Delivery | `tar` piped via `stdin` (no host bind mount) | Works when worker itself runs inside Docker; code is never executed |

### Kubernetes Sandbox Model & Production Path
Inside Kubernetes, pods cannot safely mount the host Docker socket without granting effective root access to the node. Therefore, `vanguard-worker` runs with `SANDBOX_MODE=inline` (pure-JS read-only analysis). For multi-tenant untrusted execution at scale, isolate each scan into an ephemeral Kubernetes `Job` scheduled on **Kata Containers** or **gVisor** (`runtimeClassName: gvisor`).

### Guardrails & Known Limitations
- **SSRF Guard:** `type: "repo"` strictly validates `https://github.com/<owner>/<repo>` and clones with `git clone --depth 1 --no-tags --single-branch -c core.hooksPath=/dev/null`, removing `.git` immediately.
- **Webhook Security:** Raw 5 MB payload verified via HMAC-SHA256 + `crypto.timingSafeEqual` and sliding-window Redis rate limiting.
- **Tenant Isolation:** Every query/lookup scopes by `tenantId` derived from `sha256(X-Vanguard-Key)`.
- **Static Regex / Heuristic Limits:** Pattern + validator scanning cannot perform full inter-procedural AST dataflow or cross-file taint tracking. Complex multi-hop wrappers may produce false negatives (partially mitigated by Gemini `flash`/`pro` slice review), while unusual code idioms may trigger heuristic warnings (e.g., `CWE-639` missing tenant filter).

---

## 7. Configuration & API Reference

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` / `WORKER_METRICS_PORT` | `4000` / `4100` | HTTP ports for API and Worker metrics/health |
| `MONGO_URI` | `mongodb://mongo:27017/vanguard` | MongoDB connection URI |
| `REDIS_URL` | `redis://redis:6379` | Redis URL (optional at runtime; falls back in-process) |
| `CORS_ORIGINS` | `http://localhost:8080,http://localhost:5173` | Comma-separated allowed CORS origins |
| `DEMO_MODE` | `true` | Allows unauthenticated scans scoped to `demo` tenant (200 KB cap) |
| `EMBEDDED_WORKER` | `false` | Runs worker in-process inside API with `SANDBOX_MODE=inline` |
| `SANDBOX_MODE` | `docker` | `docker` or `inline` |
| `SANDBOX_IMAGE` / `SANDBOX_TIMEOUT_MS` | `debarr/vanguard-sandbox:latest` / `30000` | Sandbox container image and kill timeout |
| `GEMINI_API_KEY` | `""` | Google Gemini API key (empty = `deterministic_fallback`) |
| `GEMINI_MODEL_FLASH` / `GEMINI_MODEL_PRO` | `gemini-2.5-flash` / `gemini-2.5-pro` | Models for complexity routing |
| `LLM_TIMEOUT_MS` / `COMPLEXITY_PRO_THRESHOLD` | `8000` / `60` | LLM request timeout and complexity threshold |
| `CACHE_TTL_SECONDS` | `86400` | Redis SHA-256 diff-hash cache TTL |
| `WEBHOOK_RATE_LIMIT` / `DEMO_RATE_LIMIT` | `60` / `10` | Requests per 60s window per tenant / IP |
| `MAX_REPO_MB` / `MAX_FILES` | `25` / `500` | Repository size & file count limits |
| `WORKER_CONCURRENCY` | `2` | BullMQ / in-process concurrent jobs |
| `ADMIN_TOKEN` / `GITHUB_TOKEN` | — | Bearer token for `/admin/chaos`; GitHub token for PR diffs/statuses |

### HTTP Endpoints
- `POST /api/v1/webhooks/github?tenant=<slug>` — HMAC-verified GitHub PR webhook (`202 {scanId, cacheHit}`)
- `POST /api/v1/scans` — Submit `snippet`, `diff`, or GitHub `repo` (`202 {scanId, cacheHit}`)
- `GET /api/v1/scans` / `GET /api/v1/scans/:id` — Tenant-scoped scan history and full report
- `GET /api/v1/stats` — Telemetry summary for dashboard cards
- `POST /api/v1/admin/chaos` — Toggle `{"llmOutage": true|false}` (`Bearer $ADMIN_TOKEN`)
- `GET /healthz` / `GET /metrics` — Dependency readiness and Prometheus exposition

---

## 8. Chaos & Incident Runbook

### Scenario A: CWE-78 PR Block (Webhook + Jenkins Gate)
1. Compute HMAC signature and trigger webhook with `samples/vulnerable-cwe78.diff`:
   ```bash
   SECRET=$(docker compose exec -T mongo mongosh --quiet vanguard --eval 'db.tenants.findOne({slug:"demo"}).webhookSecret')
   ./scripts/send-webhook.sh samples/vulnerable-cwe78.diff
   ```
   Expected: `HTTP/1.1 202 Accepted` with `{"scanId":"...","cacheHit":false}`.
2. Inspect the scan (`GET /api/v1/scans/<id>`): shows `severity: CRITICAL`, `CWE-78` at line 16 of `src/routes/diag.js`, and a before/after `execFileSync` patch. If `GITHUB_TOKEN` is set, commit status `vanguard-ci/security-gate` transitions `pending` -> `failure`.
3. In Jenkins, `vanguardAudit(failOn: 'HIGH')` prints the findings table and fails the stage:
   ```text
   ERROR: vanguardAudit blocked build: severity=CRITICAL meets/exceeds failOn=HIGH
   ```
4. **Grafana Panel:** *Scans by Severity* increments `CRITICAL`.

### Scenario B: LLM Outage -> Deterministic Fallback
1. Trigger chaos outage:
   ```bash
   make chaos-on
   ```
2. Submit a snippet (`make smoke` or `POST /api/v1/scans`).
   Expected: scan completes with `mode: "deterministic_fallback"` and `fallbackReason: "Chaos LLM outage enabled"` (or `llm_timeout` / `GEMINI_API_KEY is not configured`). After 3 consecutive real API errors, the circuit breaker stays `OPEN` for 30s before probing `HALF_OPEN`.
3. **Grafana Panels & Alert:** *LLM Routing Split* and *Deterministic Fallback Spike (%)* rise above 50%, triggering `VanguardDeterministicFallbackSpike`.
4. Recover:
   ```bash
   make chaos-off
   ```

### Scenario C: Redis Outage -> In-Process Runner
1. Stop Redis:
   ```bash
   docker compose stop redis
   curl -fsS http://localhost:4000/healthz
   ```
   Expected: `/healthz` remains `200 OK` (`"redisUp":false,"inProcessFallback":true`).
2. POST a scan -> completes cleanly via `api/src/embeddedWorker.js`.
3. Recover:
   ```bash
   docker compose start redis
   ```

### Scenario D: Burst Load & HPA Scaling
1. Send burst load + cache replays:
   ```bash
   ./scripts/load.sh 40 1
   ```
2. Watch worker HPA and cache ratio:
   ```bash
   kubectl get hpa -n vanguard -w
   ```
   Expected: `vanguard-worker` scales from 2 toward 8 replicas under load, while *SHA-256 Diff Cache Hit Ratio* climbs on replayed payloads.

### Resume Screenshot Checklist
- [ ] Vanguard-CI React UI showing CWE-78 diff highlight, Live Stepper, and Radial Health Gauge
- [ ] Dashboard showing amber **Deterministic Fallback** badge during `make chaos-on`
- [ ] Grafana dashboard showing Scan Throughput, Fallback Spike, Queue Depth, and p50/p95 Latency
- [ ] Jenkins Blue Ocean / Stage View blocking a PR on `Vanguard Security Gate (Dogfood)`
- [ ] ArgoCD UI showing `vanguard-ci` Synced & Healthy in `k3d`

---

## 9. Repository Layout & Testing

- `api/` — Express API, Socket.io, BullMQ producer, embedded worker (`cd api && npm test`)
- `worker/` — BullMQ worker, CWE engine, Docker/inline sandbox, Gemini router (`cd worker && npm test`)
- `shared/rules.json` — Single source of truth for all CWE rules
- `client/` — Vite + React 18 + Tailwind dashboard (`cd client && npm run build`)
- `sandbox/` — Hardened `alpine:3.20` ripgrep/jq container

Licensed under the [MIT License](LICENSE).
