#!/usr/bin/env bash
# RsPOS test runner. Starts the Firebase emulators (auth, firestore,
# functions), a fake LHDN MyInvois server and the Vite dev server, then runs
# each suite on freshly seeded data and prints a summary.
#
#   tests/run.sh                 # every suite
#   tests/run.sh sales b12 rules # just these (names from SUITES below)
#   KEEP_RUNNING=1 tests/run.sh  # leave the servers up afterwards
#
# Needs: Node 20+, Java 11+ (Firestore emulator), `npm ci` in RsPOS2/,
# RsPOS2/functions/ and RsPOS2/tests/, and Chromium for Playwright
# (`npx playwright@1.56.1 install chromium`, or set CHROMIUM_PATH).
set -u
TESTS="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$TESTS/.." && pwd)"
LOGS="${RSPOS_TEST_LOGS:-$TESTS/.logs}"
mkdir -p "$LOGS"
export NO_PROXY="127.0.0.1,localhost,::1${NO_PROXY:+,$NO_PROXY}" no_proxy="127.0.0.1,localhost,::1${no_proxy:+,$no_proxy}"
export MYINVOIS_TEST_BASE_URL="http://127.0.0.1:7788"
PROJECT=demo-rspos
FIREBASE="$TESTS/node_modules/.bin/firebase"
IS_TERMUX_ANDROID=0
if [ "$(uname -o 2>/dev/null || true)" = "Android" ] || [ -n "${TERMUX_VERSION:-}" ] || command -v termux-info >/dev/null 2>&1; then
  IS_TERMUX_ANDROID=1
fi

# name:kind[:env]   kind = e2e | rules | unit. "a+b" runs b straight after
# a on the same data (b continues where a left off).
SUITES=(
  sales+closeday:e2e round:e2e units:e2e quick:e2e approvals:e2e partial+crosssession:e2e
  qrall:e2e rnote:e2e einv:e2e stocktake:e2e lang:e2e
  b12:e2e b36:e2e b7:e2e c:e2e
  test:e2e hwui:e2e ble:e2e blesale:e2e offline:e2e emp:e2e po:e2e misc:e2e
  povariants:e2e:LEGACY_STOCK=1 branchstock:e2e:LEGACY_STOCK=1
  rules-test:rules rules-sub:rules
  mathtest:unit
)

up() { curl -s -m 2 -o /dev/null "$1"; }
wait_for() { for _ in $(seq 1 90); do up "$1" && return 0; sleep 2; done; echo "timed out waiting for $1"; return 1; }
PIDS=()
cleanup() { [ "${KEEP_RUNNING:-}" = "1" ] || for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; }
trap cleanup EXIT

start_services() {
  if ! up http://127.0.0.1:7788; then
    node "$TESTS/support/fakeMyinvois.cjs" > "$LOGS/fake-myinvois.log" 2>&1 & PIDS+=($!)
  fi
  if ! up http://127.0.0.1:8080; then
    (cd "$APP" && exec "$FIREBASE" emulators:start --project "$PROJECT" --only auth,firestore,functions) > "$LOGS/emulators.log" 2>&1 & PIDS+=($!)
    for _ in $(seq 1 90); do grep -q "All emulators ready" "$LOGS/emulators.log" && break; sleep 2; done
    grep -q "All emulators ready" "$LOGS/emulators.log" || { echo "Emulators failed to start:"; tail -30 "$LOGS/emulators.log"; exit 1; }
  fi
  if ! up http://127.0.0.1:5199; then
    (cd "$APP" && VITE_USE_EMULATORS=true VITE_FIREBASE_API_KEY=demo-key VITE_FIREBASE_PROJECT_ID=$PROJECT \
      VITE_FIREBASE_APP_ID=1:1:web:1 VITE_FIREBASE_AUTH_DOMAIN=$PROJECT.firebaseapp.com VITE_FIREBASE_STORAGE_BUCKET=$PROJECT.appspot.com \
      exec npx vite --port 5199 --strictPort --host 127.0.0.1) > "$LOGS/vite.log" 2>&1 & PIDS+=($!)
    wait_for http://127.0.0.1:5199 || exit 1
  fi
}

# Wipe Firestore + Auth and seed: superadmin, a company made through the
# superadmin console (owner1), then branches, products, customer and staff.
reset_data() { # [env assignments for the seed, e.g. LEGACY_STOCK=1]
  curl -s -X DELETE "http://127.0.0.1:8080/emulator/v1/projects/$PROJECT/databases/(default)/documents" > /dev/null
  curl -s -X DELETE "http://127.0.0.1:9099/emulator/v1/projects/$PROJECT/accounts" > /dev/null
  (cd "$TESTS/support" && node seed.cjs > /dev/null 2>&1) &&
  if [ "$IS_TERMUX_ANDROID" -eq 1 ]; then
    (cd "$TESTS/support" && node seed-rules.cjs > "$LOGS/rules-seed.log" 2>&1) &&
    (cd "$TESTS/support" && env "$@" node seed2.cjs > /dev/null 2>&1)
  else
    (cd "$TESTS/e2e" && node setup.mjs > "$LOGS/setup.log" 2>&1) &&
    (cd "$TESTS/support" && env "$@" node seed2.cjs > /dev/null 2>&1)
  fi
}

# The production build (service worker, obfuscation) against the
# emulators, served on :4173 — for the offline suite.
start_preview() {
  up http://127.0.0.1:4173 && return 0
  (cd "$APP" && VITE_USE_EMULATORS=true VITE_FIREBASE_API_KEY=demo-key VITE_FIREBASE_PROJECT_ID=$PROJECT \
    VITE_FIREBASE_APP_ID=1:1:web:1 VITE_FIREBASE_AUTH_DOMAIN=$PROJECT.firebaseapp.com VITE_FIREBASE_STORAGE_BUCKET=$PROJECT.appspot.com \
    npx vite build --outDir "$LOGS/preview-dist" --emptyOutDir) > "$LOGS/preview-build.log" 2>&1 || { echo "production build failed (see $LOGS/preview-build.log)"; return 1; }
  (cd "$APP" && exec npx vite preview --outDir "$LOGS/preview-dist" --port 4173 --strictPort --host 127.0.0.1) > "$LOGS/preview.log" 2>&1 & PIDS+=($!)
  wait_for http://127.0.0.1:4173
}

run_suite() { # name kind env [noreset]
  local name=$1 kind=$2 envs=${3:-} noreset=${4:-} dir file
  if [ "$IS_TERMUX_ANDROID" -eq 1 ] && [ "$kind" = "e2e" ]; then
    SKIPPED+=( "$name" )
    printf "  SKIP  %-14s Playwright unsupported on Android/Termux\\n" "$name"
    return 0
  fi
  case $kind in e2e) dir=e2e; file=$name.mjs ;; rules) dir=rules; file=$name.cjs ;; unit) dir=unit; file=$name.cjs ;; esac
  if [ "$kind" != unit ] && [ -z "$noreset" ]; then
    # shellcheck disable=SC2086
    reset_data $envs || { echo "seeding failed (see $LOGS/setup.log)"; return 1; }
  fi
  if [ "$name" = offline ]; then start_preview || return 1; fi
  # shellcheck disable=SC2086
  (cd "$TESTS/$dir" && env $envs timeout 600 node "$file") > "$LOGS/$name.txt" 2>&1
  local code=$? pass fail
  pass=$(grep -c "^PASS" "$LOGS/$name.txt"); fail=$(grep -c "^FAIL" "$LOGS/$name.txt")
  if [ $code -eq 0 ] && [ "$fail" -eq 0 ] && [ "$pass" -gt 0 ]; then
    printf "  ok    %-14s %3d passed\n" "$name" "$pass"; return 0
  fi
  printf "  FAIL  %-14s %3d passed, %d failed, exit %d  (log: %s)\n" "$name" "$pass" "$fail" "$code" "$LOGS/$name.txt"
  grep -E "^FAIL|Error" "$LOGS/$name.txt" | head -5 | sed 's/^/          /'
  return 1
}

WANT=("$@")
# A chain "a+b" is selected by asking for a, b or "a+b".
selected() {
  [ ${#WANT[@]} -eq 0 ] && return 0
  for w in "${WANT[@]}"; do [ "$w" = "$1" ] && return 0; for part in ${1//+/ }; do [ "$w" = "$part" ] && return 0; done; done
  return 1
}

start_services
echo "RsPOS tests — logs in $LOGS"
FAILED=()
SKIPPED=()
for entry in "${SUITES[@]}"; do
  IFS=: read -r name kind envs <<< "$entry"
  selected "$name" || continue
  first=1
  for part in ${name//+/ }; do
    if [ $first = 1 ]; then run_suite "$part" "$kind" "$envs" || FAILED+=("$part")
    else run_suite "$part" "$kind" "$envs" noreset || FAILED+=("$part"); fi
    first=0
  done
done
if [ ${#FAILED[@]} -gt 0 ]; then echo "Failed: ${FAILED[*]}"; exit 1; fi
if [ ${#SKIPPED[@]} -gt 0 ]; then echo "Skipped: ${SKIPPED[*]}"; fi
echo "All runnable suites passed."
