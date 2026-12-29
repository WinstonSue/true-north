"""Renew the embedded development profile of a stable True North iOS release."""
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import logging
import logging.handlers
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
BUNDLE = 'ai.truenorth.mobile'
WINDOW = dt.timedelta(hours=48)
PROFILE = 'embedded.mobileprovision'


def notify(message):
    """Display a fixed local reminder without exposing device identifiers."""
    try:
        run('osascript', '-e', 'display notification "' + message + '" with title "知止 · iOS"', timeout=10)
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        logging.warning('Notification unavailable: %s', error)


def run(*args, timeout=120):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed: {(result.stdout + result.stderr).decode(errors="replace")[-1800:]}')
    return result.stdout


def profile(file):
    data = plistlib.loads(run('security', 'cms', '-D', '-i', file))
    team, = data['TeamIdentifier']
    if data['Entitlements']['application-identifier'] != team + '.' + BUNDLE or not data['ProvisionedDevices']:
        raise ValueError('Unexpected provisioning profile')
    return data


def check_extension(old_expiry, new, team, device, now):
    if (new['TeamIdentifier'] != [team] or device not in new['ProvisionedDevices']
            or new['ExpirationDate'] <= max(old_expiry, now + WINDOW)):
        raise ValueError('Xcode did not extend coverage for this device. Check Signing & Capabilities.')


def project(directory, team):
    """Build an empty app with matching signing settings, independent of Tauri."""
    path = directory / 'Renew.xcodeproj'
    path.mkdir()
    (directory / 'main.c').write_text('int main(void) { return 0; }\n')
    (path / 'project.pbxproj').write_text((ROOT / 'project.template').read_text().replace('TEAM_ID', team))
    return path


def sign(directory, app, team, device, expiry):
    path = project(directory, team)
    command = ('xcodebuild', '-quiet', '-project', path, '-scheme', 'Renew',
        '-destination', 'platform=iOS,id=' + device, '-derivedDataPath', directory / 'build',
        '-allowProvisioningUpdates', 'build')
    run(*command, timeout=360)
    donor = directory / 'build/Build/Products/Debug-iphoneos/Renew.app'
    fresh = profile(donor / PROFILE)
    if fresh['ExpirationDate'] <= max(expiry, dt.datetime.utcnow() + WINDOW):
        # Only isolate the exact stale profile selected by Xcode. Never replace a new download.
        for base in ('Developer/Xcode/UserData', 'MobileDevice'):
            cached = Path.home() / 'Library' / base / 'Provisioning Profiles' / (fresh['UUID'] + '.mobileprovision')
            if not cached.exists() or cached.read_bytes() != (donor / PROFILE).read_bytes():
                continue
            backup = ROOT / (cached.name + '.bak')
            cached.rename(backup)
            try:
                run(*command, timeout=360)
                fresh = profile(donor / PROFILE)
            finally:
                if not cached.exists():
                    backup.rename(cached)
            break
    check_extension(expiry, fresh, team, device, dt.datetime.utcnow())
    cert = directory / 'cert'
    run('codesign', '-d', '--extract-certificates=' + str(cert), donor)
    fingerprint = hashlib.sha1((directory / 'cert0').read_bytes()).hexdigest()
    rights = directory / 'rights.plist'
    rights.write_bytes(run('codesign', '-d', '--xml', '--entitlements', '-', app))
    if plistlib.loads(rights.read_bytes())['application-identifier'] != team + '.' + BUNDLE:
        raise ValueError('Release entitlements do not match the signing team')
    shutil.copyfile(donor / PROFILE, app / PROFILE)
    run('codesign', '--force', '--sign', fingerprint, '--entitlements', rights,
        '--generate-entitlement-der', app)
    run('codesign', '--verify', '--deep', '--strict', app)
    return fresh['ExpirationDate']


def devices(directory, *args):
    output = directory / 'result.json'
    output.unlink(missing_ok=True)
    run('xcrun', 'devicectl', *args, '--json-output', output, '--timeout', '90')
    return json.loads(output.read_text())['result']


def eligible(device, registered):
    hardware = device['hardwareProperties']
    connection = device['connectionProperties']
    return (hardware.get('deviceType') == 'iPhone' and hardware.get('udid') in registered
            and connection.get('pairingState') == 'paired'
            and connection.get('tunnelState') in ('connected', 'disconnected'))


def select_xcode(environment, home, applications=Path('/Applications')):
    """Prefer the signing user's Xcode and preserve an explicit developer directory."""
    for directory in (home / 'Applications', applications):
        developer = directory / 'Xcode.app/Contents/Developer'
        if (developer / 'usr/bin/xcodebuild').is_file():
            environment.setdefault('DEVELOPER_DIR', str(developer))
            return


def release_version(ipa):
    with zipfile.ZipFile(ipa) as archive:
        info = plistlib.loads(archive.read('Payload/TrueNorth.app/Info.plist'))
    version = info['CFBundleShortVersionString']
    if info['CFBundleIdentifier'] != BUNDLE or not re.fullmatch(r'[0-9]+[.][0-9]+[.][0-9]+', version):
        raise ValueError('Expected a stable True North release')
    return version


def requested_version(directory, udid):
    """Read consent only from this phone's application container."""
    target = directory / 'request'
    try:
        run('xcrun', 'devicectl', 'device', 'copy', 'from', '--device', udid,
            '--domain-type', 'appDataContainer', '--domain-identifier', BUNDLE,
            '--source', 'Documents/update.txt', '--destination', target, '--timeout', '30')
    except RuntimeError:
        # A missing request or a locked device never authorizes a version change.
        logging.info('…%s no readable update request', udid[-4:])
        return None
    return target.read_bytes()[:64].decode('ascii')


def upgrade_allowed(current, candidate, request):
    if not re.fullmatch(r'[0-9]+[.][0-9]+[.][0-9]+', current):
        raise ValueError('Cannot verify installed version')
    return request == candidate and tuple(map(int, current.split('.'))) < tuple(map(int, candidate.split('.')))


def refresh(ipa, check, force):
    candidate = release_version(ipa)
    digest = hashlib.sha256(ipa.read_bytes()).hexdigest()
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        with zipfile.ZipFile(ipa) as archive:
            source = profile(Path(archive.extract('Payload/TrueNorth.app/' + PROFILE, work)))
        targets = source['ProvisionedDevices']
        logging.info('Release SHA256 %s, %d devices, source expires %s UTC', digest, len(targets), source['ExpirationDate'])
        state_file = ROOT / 'state.json'
        state = json.loads(state_file.read_text()) if state_file.exists() else {}
        def expiry_for(udid):
            return dt.datetime.fromisoformat(state[udid]['expires']) if udid in state else source['ExpirationDate']
        if not check and any(expiry_for(u) - dt.datetime.utcnow() < WINDOW / 2 for u in targets):
            marker = ROOT / 'last-notice'
            if not marker.exists() or dt.datetime.now().timestamp() - marker.stat().st_mtime >= 86400:
                notify('有设备签名即将到期或已过期，请检查 Xcode 并连接 iPhone。')
                marker.touch()
        select_xcode(os.environ, Path.home())
        run('xcodebuild', '-version')
        online = {d['hardwareProperties']['udid'] for d in devices(work, 'list', 'devices')['devices']
                  if eligible(d, targets)}
        errors = []
        for udid in targets:
            saved = state.get(udid)
            expiry = expiry_for(udid)
            due = force or expiry - dt.datetime.utcnow() < WINDOW
            logging.info('…%s available=%s due=%s expiry=%s UTC (%s)', udid[-4:], udid in online, due,
                         expiry, 'installed' if saved else 'IPA estimate')
            if check or udid not in online:
                continue
            try:
                directory = work / udid
                directory.mkdir()
                apps = devices(directory, 'device', 'info', 'apps', '--device', udid)['apps']
                installed = next((a for a in apps if a['bundleIdentifier'] == BUNDLE), None)
                if installed is None:
                    continue
                current = installed.get('version') or installed['bundleVersion']
                selected = ipa
                if current != candidate:
                    request = requested_version(directory, udid)
                    if upgrade_allowed(current, candidate, request):
                        expiry = dt.datetime.min
                    else:
                        selected = ROOT / ('release-' + current + '.ipa')
                        if not selected.exists() or release_version(selected) != current:
                            raise ValueError('Missing archived IPA for renewal of ' + current)
                        if not saved:
                            with zipfile.ZipFile(selected) as archive:
                                original = archive.extract('Payload/TrueNorth.app/' + PROFILE, directory)
                                expiry = profile(Path(original))['ExpirationDate']
                            due = force or expiry - dt.datetime.utcnow() < WINDOW
                        if not due:
                            continue
                elif not due:
                    continue
                run('ditto', '-x', '-k', selected, directory)
                app = directory / 'Payload/TrueNorth.app'
                run('codesign', '--verify', '--deep', '--strict', app)
                info = plistlib.loads((app / 'Info.plist').read_bytes())
                if info['CFBundleIdentifier'] != BUNDLE or (app / 'PlugIns').exists() or (app / 'Frameworks').exists():
                    raise ValueError('Expected a standalone True North release')
                end = sign(directory, app, source['TeamIdentifier'][0], udid, expiry)
                devices(directory, 'device', 'install', 'app', '--device', udid, str(app))
                apps = devices(directory, 'device', 'info', 'apps', '--device', udid)['apps']
                if not any(a['bundleIdentifier'] == BUNDLE and a.get('bundleVersion') == info['CFBundleVersion']
                           and (a.get('version') or a['bundleVersion']) == info['CFBundleShortVersionString'] for a in apps):
                    raise RuntimeError('Installed app version unconfirmed')
                state[udid] = dict(expires=end.isoformat(), sha256=hashlib.sha256(selected.read_bytes()).hexdigest(), installed=dt.datetime.utcnow().isoformat())
                pending = ROOT / 'state.tmp'
                pending.write_text(json.dumps(state))
                pending.replace(state_file)
                notify('安装成功，签名有效期至 ' + end.strftime('%Y-%m-%d %H:%M UTC'))
                logging.info('…%s installed, expires %s UTC', udid[-4:], end)
            except Exception as error:
                errors.append(f'…{udid[-4:]}: {error}')
        if errors:
            raise RuntimeError('\n'.join(errors))


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ipa', type=Path, default=ROOT / 'TrueNorth.ipa')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--check', action='store_true')
    mode.add_argument('--force', action='store_true')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s',
                        handlers=([logging.StreamHandler()] if os.isatty(2) or args.check else []) + [logging.handlers.RotatingFileHandler(
                            ROOT / 'refresh.log', maxBytes=2097152, backupCount=1)])
    with (ROOT / 'refresh.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            refresh(args.ipa.resolve(), args.check, args.force)
        except Exception as problem:
            logging.error('%s', problem)
            raise SystemExit(1)
