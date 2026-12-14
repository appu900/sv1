#!/usr/bin/env bash
# Post-deploy smoke check for sv1 (Saveful Savers, V8). READ-ONLY and safe against production: GETs without login,
# plus one unsigned POST to the events receiver that the server must refuse before reading or storing anything.
# Nothing is created, changed, sent or charged. Prints only status codes and timings.
#
# Usage: scripts/savers-smoke-live.sh [base]                     (default https://backend.saveful.app/api)
#        SAVERS_EXPECT=on scripts/savers-smoke-live.sh [base]     (after SAVERS_ENABLED=true)
set -u
B="${1:-https://backend.saveful.app/api}"
EXPECT="${SAVERS_EXPECT:-off}"
fail=0
check() { # name method path expected-status(es) [body]
  local name=$1 method=$2 path=$3 want=$4 body=${5:-}
  local got
  if [ "$method" = POST ]; then
    got=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST -H 'content-type: application/json' --data "$body" "$B$path")
  else
    got=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$B$path")
  fi
  if [[ " $want " == *" $got "* ]]; then echo "ok   $name ($got)"; else echo "FAIL $name: got $got, want $want"; fail=1; fi
}

check "health"                                GET  /health                    "200"
check "swagger (app team docs)"               GET  /api-docs                  "200 301"
# Existing features still mounted (need login → 401, never 404/5xx)
check "existing: auth me"                     GET  /auth/me                   "401"
check "existing: user me"                     GET  /user/me                   "401"
check "existing: My Kitchen"                  GET  /inventory                 "401"
check "existing: notifications"               GET  /notifications             "401"
# V7 email deep links are plain redirects (not flag-gated)
check "deep link /savers"                     GET  /deeplink/savers           "302"
check "deep link /savers/orders"              GET  /deeplink/savers-orders    "302"
if [ "$EXPECT" = off ]; then
  # SAVERS_ENABLED=false → every Savers route answers like an unknown route
  check "savers hidden: discover"             GET  /savers/discover           "404"
  check "savers hidden: savings"              GET  /savers/savings            "404"
  check "savers hidden: events receiver"      POST /internal/savers/events    "404" '{"events":[]}'
else
  check "savers on: discover needs login"     GET  /savers/discover           "401"
  check "savers on: savings needs login"      GET  /savers/savings            "401"
  check "savers on: orders need login"        GET  /savers/orders             "401"
  # Unsigned → refused (401 INTERNAL_AUTH_INVALID) before the body is read; nothing stored
  check "savers on: events receiver needs HMAC" POST /internal/savers/events  "401" '{"events":[]}'
fi
lat=$(curl -s -o /dev/null -w '%{time_total}' --max-time 20 "$B/health")
echo "health latency ${lat}s"
[ $fail = 0 ] && echo "SMOKE PASS" || echo "SMOKE FAIL"
exit $fail
