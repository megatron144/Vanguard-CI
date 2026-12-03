#!/bin/sh
set -eu

API_URL="${API_URL:-http://localhost:4000}"
TENANT="${TENANT:-demo}"
SECRET="${WEBHOOK_SECRET:-}"
DIFF_FILE="${1:-samples/vulnerable-cwe78.diff}"

if [ -z "$SECRET" ]; then
  SECRET=$(docker compose exec -T mongo mongosh --quiet vanguard --eval "db.tenants.findOne({slug:'${TENANT}'}).webhookSecret" 2>/dev/null || true)
fi

if [ -z "$SECRET" ]; then
  echo "WEBHOOK_SECRET env var required (or run alongside docker compose mongo)" >&2
  exit 1
fi

PAYLOAD=$(jq -nc --arg diff "$(cat "$DIFF_FILE")" '{
  action: "opened",
  pull_request: {
    number: 42,
    head: { sha: "deadbeef1234567890" },
    url: "https://api.github.com/repos/megatron144/Vanguard-CI/pulls/42",
    diff_url: "https://github.com/megatron144/Vanguard-CI/pull/42.diff"
  },
  repository: {
    name: "Vanguard-CI",
    html_url: "https://github.com/megatron144/Vanguard-CI",
    owner: { login: "megatron144" }
  }
}')

SIG=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')

curl -i -sS -X POST "${API_URL}/api/v1/webhooks/github?tenant=${TENANT}" \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: pull_request' \
  -H "X-Hub-Signature-256: sha256=${SIG}" \
  -d "$PAYLOAD"
echo ""
