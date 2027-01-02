#!/bin/bash
# Install the local unsigned DMG for this Mac, or audit the installed copy.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
app=/Applications/知止.app
registry=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
validate() {
  local plist="$1/Contents/Info.plist"
  [[ $(plutil -extract CFBundleIdentifier raw "$plist") == app.truenorth.desktop ]] || { echo "Unexpected application: $1" >&2; return 1; }
  [[ $(plutil -extract CFBundleShortVersionString raw "$plist") == "$version" ]] || { echo "Expected $version in $1" >&2; return 1; }
  codesign --verify --deep --strict "$1"
}
audit() {
  validate "$app"
  local paths
  paths=$(osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLsForApplicationsWithBundleIdentifier("app.truenorth.desktop").js.map(x => x.path.js).join("\n")')
  [[ "$paths" == "$app" ]] || { printf 'Unexpected application registrations:\n%s\n' "$paths" >&2; return 1; }
  echo "$app $version"
}
case "${1:-}" in
  --verify) audit; exit ;;
  --install) ;;
  *) echo "Use --install or --verify" >&2; exit 2 ;;
esac
if pgrep -f '/Contents/MacOS/知止( |$)' >/dev/null; then
  echo 'Quit 知止 before installing.' >&2
  exit 1
fi
arch=$(uname -m)
[[ "$arch" != x86_64 ]] || arch=x64
image=".desktop-build/targets/mac-$arch/unsigned-artifacts/true-north-$version-mac-$arch-unsigned.dmg"
hdiutil verify "$image"
stage=$(mktemp -d /Applications/.true-north.XXXXXXXX)
cleanup() {
  if mount | grep -Fq " on $stage/image ("; then hdiutil detach "$stage/image"; fi
  rm -rf "$stage/知止.app"
  if [[ -d "$stage/old" && ! -e "$app" ]]; then mv "$stage/old" "$app"; fi
  rmdir "$stage/image" "$stage"
}
trap cleanup EXIT
mkdir "$stage/image"
hdiutil attach -readonly -nobrowse -mountpoint "$stage/image" "$image"
validate "$stage/image/知止.app"
ditto "$stage/image/知止.app" "$stage/知止.app"
hdiutil detach "$stage/image"
validate "$stage/知止.app"
if [[ -e "$app" ]]; then
  [[ ! -L "$app" && $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == app.truenorth.desktop ]]
  installed=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
  node -e 'if (process.argv[1].localeCompare(process.argv[2], "en", {numeric:true}) > 0) throw Error("Refusing downgrade")' "$installed" "$version"
  mkdir -p "$HOME/.agents/backups/true-north"
  backup=$(mktemp -d "$HOME/.agents/backups/true-north/$(date +%Y%m%d)-install-XXXXXXXX")
  echo "Backup: $backup"
  echo "Restore $app from installed.zip after quitting. Remove after verifying the upgrade." > "$backup/README.md"
  ditto -c -k --keepParent "$app" "$backup/installed.zip"
  unzip -tq "$backup/installed.zip"
  "$registry" -u "$app" || true
  mv "$app" "$stage/old"
fi
if ! mv "$stage/知止.app" "$app"; then
  if [[ -d "$stage/old" ]]; then mv "$stage/old" "$app"; fi
  exit 1
fi
rm -rf "$stage/old"
"$registry" -f "$app"
audit
