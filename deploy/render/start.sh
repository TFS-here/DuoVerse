#!/bin/sh
# Runs Redis (optional), NestJS and Caddy. If any one dies, exit so Render restarts the container.
set -eu

: "${PORT:=10000}"
: "${VERCEL_ORIGIN:?Set VERCEL_ORIGIN, e.g. https://your-app.vercel.app}"
export PORT
export HOME=/tmp XDG_DATA_HOME=/tmp/caddy-data XDG_CONFIG_HOME=/tmp/caddy-config
export CHECKPOINT_DISABLE=1

APP_DIR="${APP_DIR:-/app}"
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
REDIS_PID="" API_PID="" CADDY_PID=""

shutdown() {
  trap '' TERM INT
  # Stop traffic and the API first: the API still needs Redis while closing
  for pid in $CADDY_PID $API_PID; do kill -TERM "$pid" 2>/dev/null || true; done
  for pid in $CADDY_PID $API_PID; do wait "$pid" 2>/dev/null || true; done
  if [ -n "$REDIS_PID" ]; then
    kill -TERM "$REDIS_PID" 2>/dev/null || true
    wait "$REDIS_PID" 2>/dev/null || true
  fi
}
trap 'echo "start.sh: stop signal received"; shutdown; exit 0' TERM INT

# Without an external REDIS_URL, run Redis inside this container (loopback only)
if [ -z "${REDIS_URL:-}" ]; then
  mkdir -p /tmp/redis
  redis-server --bind 127.0.0.1 --port 6379 --dir /tmp/redis --appendonly yes --save "" \
    --maxmemory 64mb --maxmemory-policy noeviction &
  REDIS_PID=$!
  export REDIS_URL=redis://127.0.0.1:6379
  i=0
  until redis-cli -h 127.0.0.1 -p 6379 ping >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -lt 30 ] || { echo "start.sh: Redis did not start" >&2; shutdown; exit 1; }
    sleep 1
  done
fi

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  (cd "$APP_DIR/apps/api" && ./node_modules/.bin/prisma migrate deploy) \
    || { echo "start.sh: migration failed" >&2; shutdown; exit 1; }
fi

cd "$APP_DIR"
PORT=4000 node --max-old-space-size="${API_HEAP_MB:-256}" apps/api/dist/main.js &
API_PID=$!
caddy run --config "$CADDYFILE" --adapter caddyfile &
CADDY_PID=$!

while kill -0 "$API_PID" 2>/dev/null && kill -0 "$CADDY_PID" 2>/dev/null \
  && { [ -z "$REDIS_PID" ] || kill -0 "$REDIS_PID" 2>/dev/null; }; do
  sleep 2 &
  wait $! || true
done

echo "start.sh: a process exited, stopping the rest" >&2
shutdown
exit 1
