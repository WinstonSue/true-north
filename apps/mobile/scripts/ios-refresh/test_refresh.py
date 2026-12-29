"""Check the renewal guard without contacting Apple or installing an app."""
import unittest
import refresh as r


class Refresh(unittest.TestCase):
    def test_signing_xcode(self):
        with r.tempfile.TemporaryDirectory() as tmp:
            home = r.Path(tmp)
            system = home / 'system'
            env = {}
            r.select_xcode(env, home, system)
            self.assertNotIn('DEVELOPER_DIR', env)
            for base in (system, home / 'Applications'):
                developer = base / 'Xcode.app/Contents/Developer'
                tool = developer / 'usr/bin/xcodebuild'
                tool.parent.mkdir(parents=True)
                tool.touch()
                env = {}
                r.select_xcode(env, home, system)
                self.assertEqual(env['DEVELOPER_DIR'], str(developer))
            env['DEVELOPER_DIR'] = 'custom'
            r.select_xcode(env, home, system)
            self.assertEqual(env['DEVELOPER_DIR'], 'custom')

    def test_extension(self):
        now = r.dt.datetime(2026, 12, 25)
        expiry = now + r.WINDOW
        data = dict(TeamIdentifier=['T'], ProvisionedDevices=['phone'], ExpirationDate=expiry)
        with self.assertRaises(ValueError):
            r.check_extension(expiry, data, 'T', 'phone', now)
        data['ExpirationDate'] = now + r.dt.timedelta(days=7)
        r.check_extension(expiry, data, 'T', 'phone', now)
        for team, device in [('other', 'phone'), ('T', 'other')]:
            with self.assertRaises(ValueError):
                r.check_extension(expiry, data, team, device, now)

    def test_availability(self):
        props = dict(tunnelState='disconnected', pairingState='paired')
        device = dict(hardwareProperties=dict(deviceType='iPhone', udid='phone'), connectionProperties=props)
        self.assertTrue(r.eligible(device, ['phone']))
        self.assertFalse(r.eligible(device, ['other']))
        props['tunnelState'] = 'unavailable'
        self.assertFalse(r.eligible(device, ['phone']))

    def test_device_consent(self):
        self.assertTrue(r.upgrade_allowed('1.9.9', '1.10.0', '1.10.0'))
        for request in (None, '1.9.8', '1.11.0'):
            self.assertFalse(r.upgrade_allowed('1.9.9', '1.10.0', request))
        self.assertFalse(r.upgrade_allowed('2.0.0', '1.10.0', '1.10.0'))
        with self.assertRaises(ValueError):
            r.upgrade_allowed('../invalid', '1.10.0', None)

    def test_only_requesting_device_upgrades_while_other_renews(self):
        from unittest.mock import patch
        with r.tempfile.TemporaryDirectory() as folder:
            root = r.Path(folder)
            candidate = root / 'TrueNorth.ipa'
            previous = root / 'release-1.0.0.ipa'
            for file, version in ((candidate, '1.1.0'), (previous, '1.0.0')):
                with r.zipfile.ZipFile(file, 'w') as archive:
                    archive.writestr('Payload/TrueNorth.app/' + r.PROFILE, b'profile')
                    archive.writestr('Payload/TrueNorth.app/Info.plist', r.plistlib.dumps(dict(
                        CFBundleIdentifier=r.BUNDLE, CFBundleVersion=version, CFBundleShortVersionString=version)))
            phones = ['first', 'second']
            installed = dict.fromkeys(phones, '1.0.0')
            expiry = r.dt.datetime.utcnow() + r.dt.timedelta(hours=1)
            source = dict(ProvisionedDevices=phones, TeamIdentifier=['TEAM'], ExpirationDate=expiry)

            def fake_devices(directory, *args):
                if args[0] == 'list':
                    return dict(devices=[dict(hardwareProperties=dict(udid=phone, deviceType='iPhone'),
                        connectionProperties=dict(pairingState='paired', tunnelState='connected')) for phone in phones])
                phone = args[args.index('--device') + 1]
                if args[1] == 'install':
                    installed[phone] = r.plistlib.loads((r.Path(args[-1]) / 'Info.plist').read_bytes())['CFBundleVersion']
                return dict(apps=[dict(bundleIdentifier=r.BUNDLE, bundleVersion=installed[phone])])

            def fake_run(*args, **kwargs):
                if args[0] == 'ditto':
                    with r.zipfile.ZipFile(args[-2]) as archive:
                        archive.extractall(args[-1])
                if args[:4] == ('xcrun', 'devicectl', 'device', 'copy'):
                    if args[args.index('--device') + 1] == 'second':
                        raise RuntimeError('No request')
                    r.Path(args[args.index('--destination') + 1]).write_text('1.1.0')

            with patch.multiple(r, ROOT=root, run=fake_run, devices=fake_devices, profile=lambda _: source,
                                sign=lambda *args: expiry + r.dt.timedelta(days=7), select_xcode=lambda *_: None):
                r.refresh(candidate, False, False)
            self.assertEqual(installed, {'first': '1.1.0', 'second': '1.0.0'})
            self.assertEqual(set(r.json.loads((root / 'state.json').read_text())), set(phones))
