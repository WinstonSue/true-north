import { expect, it } from 'vitest'
import { captureUrl, publicCaptureAddress } from '../src/capture-network.ts'

it('blocks loopback, private and reserved networks even in normalized URL forms', () => {
  for (const address of [
    '169.254.169.254',
    '100.64.0.1',
    '172.16.10.1',
    '192.168.0.1',
    '10.0.0.1',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:c0a8:201',
    '2002:7f00:1::',
    '2001:db8::1',
    '224.0.0.1',
  ])
    expect(publicCaptureAddress(address), address).toBe(false)
  for (const url of [
    'https://127.1/',
    'http://0x7f000001/',
    'file:///tmp/item',
    'https://user:pass@example.org',
    'http://host.local',
    'https://example.org:8443/',
    'http://[::1]',
  ])
    expect(captureUrl(url), url).toBe(false)
  expect(publicCaptureAddress('2606:4700:4700::1111')).toBe(true)
  expect(captureUrl('https://example.org/page')).toBe(true)
})
