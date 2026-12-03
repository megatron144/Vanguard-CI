#!/bin/sh
set -eu

API_URL="${API_URL:-http://localhost:4000}"
COUNT="${1:-25}"
REPLAY="${2:-1}"

echo "Sending ${COUNT} unique scan requests to ${API_URL}..."
i=1
while [ "$i" -le "$COUNT" ]; do
  BODY=$(jq -nc --arg idx "$i" --arg ts "$(date +%s)" '{
    type: "snippet",
    filename: ("load-" + $idx + ".js"),
    content: ("// load-" + $ts + "-" + $idx + "\nconst cp = require(\"child_process\");\ncp.exec(\"ls \" + req.query.dir);")
  }')
  curl -sS -o /dev/null -w "req=%{http_code}\n" -X POST "${API_URL}/api/v1/scans" \
    -H 'Content-Type: application/json' \
    -d "$BODY" &
  i=$((i + 1))
done
wait

if [ "$REPLAY" = "1" ]; then
  echo "Replaying identical payload 5 times to demonstrate cache-hit ratio climbing..."
  SAME=$(jq -nc '{type:"snippet",filename:"cache-demo.js",content:"const x = req.query.id; db.query(`SELECT * FROM t WHERE id=${x}`);"}')
  for _ in 1 2 3 4 5; do
    curl -fsS -X POST "${API_URL}/api/v1/scans" -H 'Content-Type: application/json' -d "$SAME"
    echo ""
  done
fi
