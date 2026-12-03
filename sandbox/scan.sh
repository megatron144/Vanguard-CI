#!/bin/sh
set -eu

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'EOF'
Usage: scan.sh [TARGET_DIR]

Read-only static candidate scanner for Vanguard-CI.
Reads rules from /work/.vanguard-rules.json if present, otherwise /opt/vanguard/default-rules.json.
Runs ripgrep across TARGET_DIR (default: /work) and emits candidate matches as JSON via jq.
EOF
  exit 0
fi

TARGET_DIR="${1:-/work}"
RULES_FILE="/work/.vanguard-rules.json"
if [ ! -f "$RULES_FILE" ]; then
  RULES_FILE="/opt/vanguard/default-rules.json"
fi

if [ ! -d "$TARGET_DIR" ]; then
  echo '{"error":"Target directory not found","candidates":[]}' >&2
  exit 2
fi

VERSION=$(jq -r '.version // "1.0.0"' "$RULES_FILE")

# Run ripgrep per rule and aggregate candidate matches into a single JSON document via jq.
# Note: rg exits 1 when no matches are found, which is expected for clean code.
CANDIDATES=$(
  jq -c '.rules[] | {id, cwe, patterns}' "$RULES_FILE" | while IFS= read -r rule_json; do
    RULE_ID=$(printf '%s' "$rule_json" | jq -r '.id')
    CWE=$(printf '%s' "$rule_json" | jq -r '.cwe')

    # Build -e <pattern> argument list safely using newline-delimited patterns passed to rg -f -
    RG_STATUS=0
    RG_OUT=$(
      printf '%s' "$rule_json" | jq -r '.patterns[]' | \
      rg --json --no-ignore --hidden \
         --glob '!.git/**' \
         --glob '!.vanguard-rules.json' \
         --glob '!.vanguard-ready' \
         --glob '!node_modules/**' \
         -i -f - "$TARGET_DIR" 2>/dev/null
    ) || RG_STATUS=$?

    if [ "$RG_STATUS" -gt 1 ]; then
      continue
    fi

    if [ -n "$RG_OUT" ]; then
      printf '%s\n' "$RG_OUT" | jq -c --arg ruleId "$RULE_ID" --arg cwe "$CWE" '
        select(.type == "match") | {
          ruleId: $ruleId,
          cwe: $cwe,
          file: .data.path.text,
          line: .data.line_number,
          text: (.data.lines.text | rtrimstr("\n") | rtrimstr("\r"))
        }
      '
    fi
  done | jq -s '.'
)

jq -n --arg version "$VERSION" --argjson candidates "${CANDIDATES:-[]}" '{
  version: $version,
  candidates: $candidates
}'
