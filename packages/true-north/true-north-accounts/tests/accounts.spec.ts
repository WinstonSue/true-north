import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { TestContext } from 'vitest'
import TrueNorthAccounts from '../src/index.ts'

async function open(test: TestContext, databasePath?: string) {
  const root = await mkdtemp(join(tmpdir(), 'true-north-accounts-'))
  const path = databasePath ?? join(root, 'accounts.sqlite')
  const ctx = new Context()
  const fiber = await ctx.plugin(TrueNorthAccounts, { databasePath: path })
  test.onTestFinished(async () => { await fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  return { service: ctx.trueNorthAccounts, fiber, path, ctx }
}

describe('native account directory', () => {
  it('keeps hints out of summaries, search, options and write receipts', async (test) => {
    const { service } = await open(test)
    const saved = await service.create({ platform: ' 邮箱 ', account: ' me@example.com ', tags: [' 工作 ', '工作'], passwordHint: 'PRIVATE_HINT_VALUE' })
    expect(saved).toMatchObject({ platform: '邮箱', account: 'me@example.com', tags: ['工作'] })
    expect(JSON.stringify(saved)).not.toContain('PRIVATE_HINT_VALUE')
    expect(JSON.stringify(await service.list({}))).not.toContain('PRIVATE_HINT_VALUE')
    expect(await service.list({ keyword: 'PRIVATE_HINT_VALUE' })).toMatchObject({ total: 0 })
    expect(await service.options()).toEqual({ platforms: ['邮箱'], tags: ['工作'] })
    expect(await service.detail(saved.id)).toMatchObject({ passwordHint: 'PRIVATE_HINT_VALUE' })
  })

  it('preserves an unread hint across metadata edits and clears an explicit empty hint', async (test) => {
    const { service } = await open(test)
    const saved = await service.create({ platform: '银行', account: '6222', passwordHint: '纸质备忘' })
    const updated = await service.update(saved.id, { account: '622200' })
    expect(updated).not.toHaveProperty('passwordHint')
    expect(await service.detail(saved.id)).toMatchObject({ account: '622200', passwordHint: '纸质备忘' })
    await service.update(saved.id, { passwordHint: '' })
    expect(await service.detail(saved.id)).not.toHaveProperty('passwordHint')
    expect(await service.delete(saved.id)).toBe(true)
    expect(await service.list({})).toMatchObject({ total: 0 })
    await expect(service.detail(saved.id)).rejects.toMatchObject({ code: 'accounts/missing' })
  })

  it('searches literal user text and retains committed records after plugin restart', async (test) => {
    const first = await open(test)
    await first.service.create({ platform: '邮箱', account: 'normal@example.com' })
    const special = await first.service.create({ platform: '测试', account: 'user_100%' })
    expect(await first.service.list({ keyword: '_100%' })).toMatchObject({ total: 1, list: [{ id: special.id }] })
    await first.fiber.dispose()
    expect(first.ctx.get('trueNorthAccounts')).toBeUndefined()
    const restarted = await open(test, first.path)
    expect(await restarted.service.list({})).toMatchObject({ total: 2 })
    await restarted.fiber.dispose()
  })

  it('publishes only committed summary changes and releases an aborted observer', async (test) => {
    const { service } = await open(test)
    const lifetime = new AbortController()
    const iterator = service.watch({}, lifetime.signal)[Symbol.asyncIterator]()
    expect(await iterator.next()).toMatchObject({ value: { total: 0 } })
    const next = iterator.next()
    await service.create({ platform: '服务', account: 'name', passwordHint: 'HIDDEN_VALUE' })
    const changed = await next
    expect(changed).toMatchObject({ value: { total: 1 } })
    expect(JSON.stringify(changed)).not.toContain('HIDDEN_VALUE')
    lifetime.abort()
    expect(await iterator.next()).toMatchObject({ done: true })
  })

  it('encrypts password hints at rest and wipes them on soft delete', async (test) => {
    const { service, path } = await open(test)
    const created = await service.create({ platform: 'Vault', account: 'alice', passwordHint: 'SECRET_RECOVERY_HINT' })
    const { DatabaseSync } = await import('node:sqlite')
    const rawBefore = new DatabaseSync(path, { readOnly: true })
    try {
      const row = rawBefore.prepare('SELECT password_hint FROM account_entry WHERE id = ?').get(created.id) as { password_hint: string }
      expect(row.password_hint).toMatch(/^enc:v1:/)
      expect(row.password_hint).not.toContain('SECRET_RECOVERY_HINT')
    } finally { rawBefore.close() }
    expect((await service.detail(created.id)).passwordHint).toBe('SECRET_RECOVERY_HINT')
    expect(await service.delete(created.id)).toBe(true)
    const rawAfter = new DatabaseSync(path, { readOnly: true })
    try {
      const row = rawAfter.prepare('SELECT password_hint FROM account_entry WHERE id = ?').get(created.id) as { password_hint: string | null }
      expect(row.password_hint).toBeNull()
    } finally { rawAfter.close() }
  })
})
