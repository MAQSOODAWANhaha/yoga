#!/usr/bin/env bash
set -euo pipefail

image=${1:?Usage: bash scripts/smoke-container.sh IMAGE}
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
project="yoga-smoke-$(openssl rand -hex 4)"
port=${YOGA_SMOKE_PORT:-32180}
url="http://127.0.0.1:$port"
email=admin@example.test
password=$(openssl rand -hex 18)
fixture=$(mktemp -d)
compose=(docker compose -p "$project" --env-file "$fixture/.env" -f "$root/deploy/compose.yaml")

cleanup() {
  local status=$?
  if (( status != 0 )); then
    "${compose[@]}" ps -a || true
    "${compose[@]}" logs --tail 40 setup web worker || true
  fi
  "${compose[@]}" down -v || status=1
  rm -rf -- "$fixture"
  exit "$status"
}
trap cleanup EXIT

cat > "$fixture/.env" <<EOF
YOGA_IMAGE=$image
APP_URL=$url
APP_PORT=$port
POSTGRES_PASSWORD=$(openssl rand -hex 24)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
APP_CONFIG_ENCRYPTION_KEY=$(openssl rand -hex 32)
ADMIN_EMAIL=$email
ADMIN_PASSWORD=$password
RUSTFS_SECRET_ACCESS_KEY=$(openssl rand -hex 24)
EOF

"${compose[@]}" up -d --wait --wait-timeout 120

request() {
  curl --fail --silent --show-error --max-time 20 --header "Origin: $url" \
    --cookie-jar "$fixture/cookies" --cookie "$fixture/cookies" "$@"
}

request --json "$(jq -cn --arg email "$email" --arg password "$password" '{email: $email, password: $password}')" \
  "$url/api/auth/sign-in/email" > /dev/null
request "$url/api/me" | jq -e '.user.role == "admin"' > /dev/null
request --json '{"service":"rustfs"}' "$url/api/settings/test" \
  | jq -e '.result.connected and .result.available' > /dev/null

deadline=$((SECONDS + 30))
until [[ $("${compose[@]}" logs --no-color worker) == *"Evaluation worker is ready."* ]]; do
  if (( SECONDS >= deadline )); then
    echo "Evaluation worker did not become ready." >&2
    exit 1
  fi
  sleep 1
done

echo "Container smoke test passed: administrator sign-in, RustFS read/write, and worker startup."
