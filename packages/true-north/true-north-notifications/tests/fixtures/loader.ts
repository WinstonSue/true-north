/** Test-only Loader probe; no additional supported application entrypoint is exported. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import type { NotificationCommandId } from '@deepseek-ai/dsh-true-north-notifications/types'

async function main(): Promise<void> {
  const [config, stage] = process.argv.slice(2)
  if (!config || !stage) throw new Error('Expected fixture configuration and stage')
  const ctx = await boot('notifications-loader-fixture', config)
  try {
    const inbox = ctx.trueNorthNotifications
    if (stage === 'seed') {
      const provider = await ctx.plugin({ apply: async () => { await inbox.upsert({ source: 'first', dedupeKey: 'same', title: 'First source', body: '', target: null }) } })
      await provider.dispose()
      const original = (await inbox.snapshot()).items[0]!
      await inbox.ignore(original.id, brandString<NotificationCommandId>('ignore-first'))
      await inbox.upsert({ source: 'second', dedupeKey: 'same', title: 'Second source', body: '', target: null })
    }
    const muted = await inbox.upsert({ source: 'first', dedupeKey: 'same', title: 'Suppressed new title', body: '', target: null }), state = await inbox.snapshot(), original = state.items.find(row => row.source === 'first')
    console.log('NOTIFICATIONS:' + JSON.stringify({ total: state.total, unreadCount: state.unreadCount, muted: muted.status, originalTitle: original?.title, read: !!original?.readAt }))
  } finally { await ctx.fiber.dispose() }
}
await main()
