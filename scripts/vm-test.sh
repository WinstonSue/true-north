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
# Forward only the repository's registry locations. Never copy user credentials.
node --input-type=module -e '
 import {readFileSync} from "node:fs"
 for(const line of readFileSync(".npmrc","utf8").split(/\r?\n/)){
   if(!line.trim())continue
   const match=/^(@sue:registry|@ylib:registry|electron_mirror)=(https:\/\/[^\s]+)$/.exec(line)
   if(!match)throw Error("Unsupported .npmrc entry for VM")
   const url=new URL(match[2])
   if(url.username||url.password||url.search||url.hash||line.includes("$"))throw Error("Expected a registry URL without credentials")
 }
'
exec "${REMOTE_TEST_BIN:-remote-test}" run --mode=snapshot --include=.npmrc $flags -- /bin/sh -ec '
 export DSH_TELEMETRY_DISABLED=1 DSH_COVERAGE_TEST_TIMEOUT_MS=90000
 git init -q
 git add -A
 git -c user.name=remote-test -c user.email=remote-test@localhost -c commit.gpgsign=false commit -qm snapshot
 cache="$HOME/Library/Caches/remote-test/true-north"
 export pnpm_config_cache_dir="$cache/metadata" npm_config_cache_dir="$cache/metadata"
 pnpm install --frozen-lockfile --prefer-offline --store-dir "$cache/store"
 case "$1" in test|test:product|test:expected|test:snapshot) pnpm run build ;; esac
 case "$1" in test:expected|test:snapshot) export DSH_EXAMPLE_MODE=lib ;; esac
 exec pnpm run "$@"
' true-north "$script" "$@"
