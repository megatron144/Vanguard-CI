#!/bin/sh
set -eu

API_URL="${API_URL:-http://localhost:4000}"
CLIENT_URL="${CLIENT_URL:-http://localhost:8080}"

echo "[1/5] Checking /healthz on ${API_URL}..."
curl -fsS "${API_URL}/healthz" | jq -e '.status == "ok" and .mongoUp == true' >/dev/null

echo "[2/5] Checking SPA and nginx proxy on ${CLIENT_URL}..."
curl -fsS "${CLIENT_URL}/" | grep -q "Vanguard-CI"
curl -fsS "${CLIENT_URL}/api/v1/stats" | jq -e '.mongoUp == true' >/dev/null

echo "[3/5] Submitting unique CWE-78 smoke payload..."
STAMP=$(date +%s)
PAYLOAD=$(jq -nc --arg s "$STAMP" '{
  type: "snippet",
  filename: ("smoke-" + $s + ".js"),
  content: ("// smoke " + $s + "\nrequire(\"child_process\").exec(\"ls \" + req.query.dir)")
}')

RESP=$(curl -fsS -X POST "${API_URL}/api/v1/scans" \
  -H 'Content-Type: application/json' \
  -d "$PAYLOAD")

SCAN_ID=$(printf '%s' "$RESP" | jq -r '.scanId')
CACHE_HIT=$(printf '%s' "$RESP" | jq -r '.cacheHit')
if [ "$CACHE_HIT" != "false" ] || [ -z "$SCAN_ID" ] || [ "$SCAN_ID" = "null" ]; then
  echo "Unexpected initial scan response: $RESP" >&2
  exit 1
fi

echo "[4/5] Polling scan ${SCAN_ID} for completion..."
STATUS=""
SCAN_JSON=""
for _ in $(seq 1 40); do
  SCAN_JSON=$(curl -fsS "${API_URL}/api/v1/scans/${SCAN_ID}")
  STATUS=$(printf '%s' "$SCAN_JSON" | jq -r '.status')
  if [ "$STATUS" = "completed" ] || [ "$STATUS" = "failed" ]; then
    break
  fi
  sleep 0.5
done

if [ "$STATUS" != "completed" ]; then
  echo "Scan did not complete cleanly: $SCAN_JSON" >&2
  exit 1
fi

SEVERITY=$(printf '%s' "$SCAN_JSON" | jq -r '.severity')
HAS_CWE78=$(printf '%s' "$SCAN_JSON" | jq -r '[.findings[].cwe] | any(. == "CWE-78")')
if [ "$SEVERITY" != "CRITICAL" ] || [ "$HAS_CWE78" != "true" ]; then
  echo "Expected CRITICAL CWE-78 finding, got: $SCAN_JSON" >&2
  exit 1
fi

echo "[5/5] Re-posting same payload to verify SHA-256 cache hit..."
RESP2=$(curl -fsS -X POST "${API_URL}/api/v1/scans" \
  -H 'Content-Type: application/json' \
  -d "$PAYLOAD")
CACHE_HIT2=$(printf '%s' "$RESP2" | jq -r '.cacheHit')
if [ "$CACHE_HIT2" != "true" ]; then
  echo "Expected cacheHit=true on second submission, got: $RESP2" >&2
  exit 1
fi

HITS=$(curl -fsS "${API_URL}/metrics" | awk '/^vanguard_cache_hits_total /{print $2}')
if [ -z "$HITS" ] || [ "$HITS" -lt 1 ]; then
  echo "Expected vanguard_cache_hits_total >= 1, got: ${HITS:-empty}" >&2
  exit 1
fi

echo "Smoke test passed! scanId=${SCAN_ID} severity=${SEVERITY} cacheHits=${HITS}"
