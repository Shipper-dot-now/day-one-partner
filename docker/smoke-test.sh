#!/usr/bin/env bash
# Checks a running self-hosted stack end to end, as a new company would use
# it: health, migrations, sign-up with the emailed code, a workspace, the
# dashboard, and that a second person can't create a workspace. Run on a fresh
# stack after `docker compose up -d` (by default an install takes 1 workspace,
# so a second run needs `docker compose down --volumes` first); needs curl
# and jq.
#
#   docker/smoke-test.sh
#
# WEB_URL, API_URL and MAILPIT_URL override the default local addresses.
set -euo pipefail

WEB_URL="${WEB_URL:-http://localhost:3000}"
API_URL="${API_URL:-http://localhost:3001}"
MAILPIT_URL="${MAILPIT_URL:-http://localhost:8025}"
TIMEOUT="${SMOKE_TIMEOUT:-300}"

jar="$(mktemp)"
trap 'rm -f "$jar"' EXIT

step() { printf '\n==> %s\n' "$*"; }
fail() {
  printf 'FAILED: %s\n' "$*" >&2
  exit 1
}

# Polls a URL until it answers 200, or fails after TIMEOUT seconds.
wait_for() {
  local url="$1" waited=0
  until [ "$(curl -s -o /dev/null -w '%{http_code}' "$url")" = "200" ]; do
    waited=$((waited + 2))
    [ "$waited" -ge "$TIMEOUT" ] && fail "$url not ready after ${TIMEOUT}s"
    sleep 2
  done
  echo "ok: $url"
}

step "API health"
wait_for "$API_URL/health"
wait_for "$API_URL/health/ready"
curl -sf "$API_URL/health/ready"
echo

step "Dashboard"
wait_for "$WEB_URL/sign-in"
if curl -sf "$WEB_URL/sign-up" | grep -q '49/mo'; then
  fail "the self-hosted dashboard shows the hosted service's pricing"
fi
echo "ok: no hosted pricing"

step "Migrations applied"
expected="$(jq '.entries | length' packages/db/migrations/meta/_journal.json)"
applied="$(docker compose exec -T postgres \
  psql -U dop -d dop -tAc 'select count(*) from drizzle.__drizzle_migrations')"
echo "applied ${applied} of ${expected}"
[ "$applied" = "$expected" ] || fail "migrations: ${applied} applied, ${expected} expected"

# Signs a new person up with the emailed code; $jar then holds their session.
sign_up() {
  local email password code="" id
  email="smoke-$(date +%s)-$RANDOM@example.com"
  password="smoke-test-password-$RANDOM"
  : >"$jar"
  curl -sf -c "$jar" -b "$jar" -H "Origin: $WEB_URL" -H 'Content-Type: application/json' \
    -d "$(jq -n --arg email "$email" --arg password "$password" \
      '{name: "Smoke Test", email: $email, password: $password}')" \
    "$WEB_URL/api/auth/sign-up/email" >/dev/null || fail "sign-up refused"
  echo "signed up $email"

  for _ in $(seq 1 60); do
    id="$(curl -sf "$MAILPIT_URL/api/v1/search?query=to:%22$email%22" |
      jq -r '.messages[0].ID // empty')"
    if [ -n "$id" ]; then
      code="$(curl -sf "$MAILPIT_URL/api/v1/message/$id" |
        jq -r '.Text' | grep -oE '\b[0-9]{6}\b' | head -n 1)"
      break
    fi
    sleep 2
  done
  [ -n "$code" ] || fail "no verification email reached Mailpit"

  curl -sf -c "$jar" -b "$jar" -H "Origin: $WEB_URL" -H 'Content-Type: application/json' \
    -d "$(jq -n --arg email "$email" --arg otp "$code" '{email: $email, otp: $otp}')" \
    "$WEB_URL/api/auth/email-otp/verify-email" >/dev/null || fail "code refused"
  echo "code received by email and accepted, signed in"
}

step "Sign up"
sign_up

step "Create a workspace"
workspace="$(curl -sf -c "$jar" -b "$jar" -H "Origin: $WEB_URL" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"Smoke Test Co\",\"slug\":\"smoke-$RANDOM-$RANDOM\"}" \
  "$WEB_URL/api/auth/organization/create" | jq -r '.id // empty')"
[ -n "$workspace" ] || fail "workspace not created"
echo "workspace $workspace"

step "Dashboard and API as the signed-in owner"
status="$(curl -s -o /dev/null -w '%{http_code}' -b "$jar" "$WEB_URL/workspaces/$workspace")"
[ "$status" = "200" ] || fail "dashboard answered $status"
echo "ok: dashboard page"
billing="$(curl -sf -b "$jar" "$WEB_URL/v1/workspaces/$workspace/billing" | jq -r '.enabled')"
[ "$billing" = "false" ] || fail "billing should be off on a self-hosted install, got $billing"
echo "ok: billing is off"

step "A second person can't create a workspace"
sign_up
status="$(curl -s -o /dev/null -w '%{http_code}' -b "$jar" -H "Origin: $WEB_URL" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"Stranger Co\",\"slug\":\"stranger-$RANDOM-$RANDOM\"}" \
  "$WEB_URL/api/auth/organization/create")"
[ "$status" = "403" ] || fail "a second workspace should be refused with 403, got $status"
echo "ok: refused"

printf '\nSmoke test passed.\n'
