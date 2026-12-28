/** Release checks include the legacy test APK and the next stable upgrade. */
import { expect, it } from 'vitest'
import { androidCode, syncProduct } from './product-version.ts'
import { readFileSync } from 'node:fs'

it('leaves room for the test-to-stable migration and subsequent updates', () => {
  expect(androidCode('0.3.4')).toBe(3005)
  expect(androidCode('0.3.5')).toBeGreaterThan(3005)
  expect(androidCode('0.4.0')).toBeGreaterThan(androidCode('0.3.999'))
})

it.each(['0.3.4-test', '0.3.1000', '2100.0.0', '0.03.4'])('rejects invalid stable version %s', (version) => {
  expect(() => androidCode(version)).toThrow()
})

it('checks all tracked release inputs against the root version', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(syncProduct(version, false)).toHaveLength(6)
  expect(() => syncProduct('0.0.0', false)).toThrow(/Version mismatch/)
})
