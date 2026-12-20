#!/usr/bin/env bash
# Times NextTodo with a big account (docs/web.md#长列表): builds the server and the web app as released, serves them
# on 127.0.0.1:8094 with an account of their own, apart from the demo, fills it and times it with
# apps/web/scripts/perf.js. Deletes what it made when done.
#   ./perf.sh [open tasks] [done tasks]   4000 and 0 by default
set -euo pipefail

cd "$(dirname "$0")"
port=8094
if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null; then
  echo "端口 $port 已被占用" >&2
  exit 1
fi
tmp=$(mktemp -d)
server=
cleanup() {
  if [[ -n $server ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

cargo build -q --release -p nexttodo-server
(cd apps/web && ./node_modules/.bin/vite build --outDir "$tmp/web" --emptyOutDir --logLevel error)
openssl rand -hex 8 > "$tmp/pass"
printf '%s\n%s\n' "$(<"$tmp/pass")" "$(<"$tmp/pass")" | target/release/nexttodo-server --data "$tmp/data" create-admin perf >/dev/null
target/release/nexttodo-server --data "$tmp/data" serve --listen 127.0.0.1:$port --web "$tmp/web" > "$tmp/server.log" 2>&1 &
server=$!
for _ in {1..100}; do
  lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null && break
  sleep 0.3
done
cd apps/web
PERF_URL=http://127.0.0.1:$port PERF_PASS=$tmp/pass node scripts/perf.js "${1:-4000}" "${2:-0}"
