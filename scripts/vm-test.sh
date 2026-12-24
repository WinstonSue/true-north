#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
task=${1:-test}
if [ $# -gt 0 ]; then shift; fi
case "$task" in
  test) script=test ;;
  product|expected|snapshot|docs) script=test:$task ;;
  build|typecheck|lint) script=$task ;;
  *) echo 'Usage: scripts/vm-test.sh test|product|expected|snapshot|docs|build|typecheck|lint [args]' >&2; exit 64 ;;
esac
flags=
case "$task" in test|product|expected|snapshot) flags=--desktop ;; esac
exec "${REMOTE_TEST_BIN:-remote-test}" run --mode=snapshot $flags -- /bin/sh -ec '
 export DSH_TELEMETRY_DISABLED=1 DSH_COVERAGE_TEST_TIMEOUT_MS=90000
 git init -q
 git add -A
 git -c user.name=remote-test -c user.email=remote-test@localhost -c commit.gpgsign=false commit -qm snapshot
 pnpm install --frozen-lockfile
 case "$1" in test|test:product|test:expected|test:snapshot) pnpm run build ;; esac
 exec pnpm run "$@"
' true-north "$script" "$@"
