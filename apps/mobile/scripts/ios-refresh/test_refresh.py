"""Check the renewal guard without contacting Apple or installing an app."""
import unittest
import refresh as r


class Refresh(unittest.TestCase):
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
