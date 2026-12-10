/** Notification destinations require an active product entity or native main-panel registration. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { NotificationTarget } from '@deepseek-ai/dsh-true-north-notifications/types'

/**
 * Open a view without reading the notification or confirming a domain write.
 * @param ctx - Active Client registrations.
 * @param target - Source-owned destination.
 * @returns whether navigation committed.
 */
export async function openInboxTarget(ctx: Context, target: NotificationTarget): Promise<boolean> {
  if (target.kind === 'entity') return (await ctx.trueNorthNavigation.open(target.uri)).status === 'opened'
  const panel = ctx.slots.entries('main').find(entry => entry.options.key === target.panelId)
  if (!panel) return false
  ctx.layout.beginNavigation().throwIfAborted()
  ctx.layout.selectPanel(brandString<MainPanelId>(target.panelId))
  return true
}
