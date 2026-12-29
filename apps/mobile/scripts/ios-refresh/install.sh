#!/bin/sh
# Run on the signing Mac as the logged-in user.
set -eu
umask 077
cd "$(dirname "$0")"
root="$HOME/.true-north/ios-refresh"
label=ai.truenorth.mobile.refresh
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$root" "$HOME/Library/LaunchAgents"
test -f TrueNorth.ipa
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
if test -f "$root/TrueNorth.ipa"; then
  version=$(/usr/bin/python3 -c 'import refresh,sys; print(refresh.release_version(sys.argv[1]))' "$root/TrueNorth.ipa")
  cp "$root/TrueNorth.ipa" "$root/release-$version.ipa"
fi
for file in refresh.py project.template TrueNorth.ipa; do
  install -m 600 "$file" "$root/$file.new"
  mv "$root/$file.new" "$root/$file"
done
/usr/bin/python3 - "$plist" "$label" "$root" <<'PY'
from pathlib import Path
import plistlib, sys
file, label, root = sys.argv[1:]
Path(file).write_bytes(plistlib.dumps(dict(Label=label, RunAtLoad=True, StartInterval=300,
    ProgramArguments=['/usr/bin/python3', root + '/refresh.py'], ProcessType='Background',
    StandardErrorPath=root + '/launch-error.log')))
PY
plutil -lint "$plist"
launchctl bootstrap "$domain" "$plist"
