/** Localized source renderers disappear with their owner while stored inbox history survives. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { TrueNorthNotificationPresentation } from '../src/client/presentation.ts'
import type { NotificationId, NotificationRecord } from '@deepseek-ai/dsh-true-north-notifications/types'

it('uses the current source renderer and restores stored text after its registration is disposed', () => {
  const registry = new TrueNorthNotificationPresentation()
  const row: NotificationRecord = {
    source: 'test', dedupeKey: 'one', muteKey: 'one', id: brandString<NotificationId>('notification'),
    title: 'Stored title', body: 'Stored body', target: null,
    createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z', readAt: null,
  }
  const original = structuredClone(row)
  let language = 'en'
  const dispose = registry.register('test', value => ({ title: `${language}: ${value.title}`, body: value.body, source: language }))
  expect(registry.describe(row).title).toBe('en: Stored title')
  language = 'zh'
  expect(registry.describe(row).title).toBe('zh: Stored title')
  expect(() => registry.register('test', () => ({ title: '', body: '', source: '' }))).toThrow('already registered')
  dispose()
  expect(registry.describe(row)).toEqual({ title: row.title, body: row.body, source: row.source })
  const next = registry.register('test', () => ({ title: 'Successor', body: '', source: 'test' }))
  dispose()
  expect(registry.describe(row).title).toBe('Successor')
  next()
  expect(row).toEqual(original)
})
