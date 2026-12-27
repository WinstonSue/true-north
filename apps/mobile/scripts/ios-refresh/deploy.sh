#!/bin/sh
# Run on the development Mac. Only the signed release and renewal tools travel over SSH.
set -eu
cd "$(dirname "$0")"
target=${1:?Usage: sh deploy.sh user@mac [--build]}
case "${2:-}" in
  --build) (cd ../.. && pnpm exec tauri ios build --ci --export-method debugging --target aarch64) ;;
  '') ;;
  *) exit 2 ;;
esac
ipa=../../src-tauri/gen/apple/build/arm64/TrueNorth.ipa
unzip -tq "$ipa" Payload/TrueNorth.app/embedded.mobileprovision
ssh "$target" 'umask 077; mkdir -p ~/.true-north/ios-deploy'
scp install.sh refresh.py project.template test_refresh.py "$ipa" "$target:.true-north/ios-deploy/"
digest=$(shasum -a 256 "$ipa" | cut -d' ' -f1)
ssh "$target" "cd ~/.true-north/ios-deploy && echo '$digest  TrueNorth.ipa' | shasum -a 256 -c - && /usr/bin/python3 -m unittest && sh install.sh"
