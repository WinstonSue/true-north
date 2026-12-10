/** Automation shares its sidebar highlight with the registered schedules launcher. */
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Own the Automation highlight while both main panels and the sidebar launcher exist.
 * @param ctx - Automation context owning subscriptions and the highlight registration.
 * @param panelId - Automation's registered main panel.
 * @returns Disposer that stops observation and releases the current sidebar ownership.
 */
export function ownAutomationSidebar(ctx: Context, panelId: MainPanelId): () => Promise<void> {
  const launcherId = 'schedules' as MainPanelId
  return ctx.effect(function* () {
    let release: (() => void) | undefined
    let stopped = false
    const update = (): void => {
      if (stopped) return
      const panels = ctx.slots.entries('main')
      const ready = panels.some(row => row.options.key === launcherId)
        && panels.some(row => row.options.key === panelId)
        && ctx.slots.entriesOfSlot('sidebar.panellist').some(row => row.options.id === launcherId)
      if (ready && !release) release = ctx.sidebarNavigation.registerPanelOwner(panelId, launcherId)
      else if (!ready && release) { release(); release = undefined }
    }
    yield () => { stopped = true; release?.(); release = undefined }
    yield ctx.slots.subscribe('main', update)
    yield ctx.slots.subscribe('sidebar.panellist', update)
    update()
  }, 'automation: shared sidebar owner')
}
