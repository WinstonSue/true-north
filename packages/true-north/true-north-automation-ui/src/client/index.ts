/** Native automation navigation, committed resource observation and exact request retry ownership. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AutomationOperationId, AutomationRequestId } from '@deepseek-ai/dsh-true-north-automation/types'
import type { DesktopNotificationNavigation } from '@deepseek-ai/dsh-true-north-notification-delivery/desktop-protocol'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-schedule/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-true-north-workflow-ui/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { dispatchAutomationCommand, TERMINAL_AUTOMATION_ERROR_CODES } from '@deepseek-ai/dsh-true-north-client-core/automation'
import { automationResource, automationDeliveryResource } from './resource.ts'
import { DeliveryList } from './Deliveries.tsx'
import { createAutomationStore, type AutomationTab } from './store.ts'
import { AutomationPage } from './Page.tsx'
import { AutomationNavigation } from './Navigation.tsx'
import { en, zh, type AutomationLocaleKey } from './locales.ts'
import type { AutomationActions, AutomationCommand } from './types.ts'
import { ownAutomationSidebar } from './sidebar-owner.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** All automation sections share view-only native navigation. */ 'trueNorth.automation.header': { kind: 'list'; scope: 'root'; owner: { active: AutomationTab } }
    /** One operation's delivery records and version-bound recovery actions. */ 'trueNorth.automation.deliveries': {
      kind: 'single'
      scope: 'root'
      owner: {
        operationId: AutomationOperationId
        disabled: boolean
        busy: boolean
        uncertain: boolean
        notice: AutomationLocaleKey | null
      }
    }
  }
  interface LocaleNamespaceMap { /** Rules, operation evidence and connection configuration. */ trueNorthAutomation: AutomationLocaleKey }
}

export const inject = ['slots', 'locale', 'resources', 'remote', 'remote.trueNorthAutomation', 'remote.trueNorthNotificationDelivery', 'layout', 'sidebarNavigation', 'trueNorthNavigation', 'uiWorkspace', 'scheduleUi']

/**
 * Register automation UI while retaining the schedules sidebar launcher and each feature's drafts.
 * @param ctx - Native Client registrations and generated automation remote.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('trueNorthAutomation', { en, zh }), 'automation: dictionaries')
  ctx.effect(() => ctx.resources.register(automationResource(ctx)), 'automation: resource')
  ctx.effect(() => ctx.resources.register(automationDeliveryResource(ctx)), 'automation: delivery history')
  const panelId = brandString<MainPanelId>('true-north-automation'), store = createAutomationStore()
  const open = (tab: AutomationTab): void => {
    ctx.layout.beginNavigation().throwIfAborted()
    if (tab !== 'tasks' && tab !== 'workflows') ctx.slots.rootActions(store).tab(tab)
    ctx.layout.selectPanel(tab === 'tasks' ? brandString<MainPanelId>('schedules') : tab === 'workflows' ? brandString<MainPanelId>('true-north-workflow') : panelId)
  }
  for (const name of ['schedule.manager.header', 'trueNorth.workflow.header', 'trueNorth.automation.header'] as const)
    ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'true-north-automation-navigation', locale: 'trueNorthAutomation', inject: () => ({ open }) }, AutomationNavigation))

  let stopping = false
  let pending: { requestId: AutomationRequestId; command: AutomationCommand } | null = null
  let running: Promise<boolean> | null = null
  const dispatch = (submission: NonNullable<typeof pending>) =>
    dispatchAutomationCommand(ctx, submission.requestId, submission.command)
  const execute = (): Promise<boolean> => {
    if (stopping || !pending) return Promise.resolve(false)
    if (running) return running
    const submission = pending, actions = ctx.slots.rootActions(store)
    actions.begin()
    running = (async () => {
      try {
        const result = await dispatch(submission)
        if (!result.ok) {
          if (TERMINAL_AUTOMATION_ERROR_CODES.has(result.error.code)) {
            pending = null; actions.settled(); actions.notice('failed')
          } else actions.unknown()
          return false
        }
        pending = null; actions.settled()
        if (submission.command.kind === 'saveRule') actions.ruleDraft(null)
        if (submission.command.kind === 'saveConnection') actions.connectionDraft(null)
        return true
      } catch (_error) { actions.unknown(); return false }
      finally { running = null }
    })()
    return running
  }
  const send: AutomationActions['send'] = (command) => {
    if (stopping || pending) return Promise.resolve(false)
    pending = { requestId: brandString<AutomationRequestId>(randomUUID()), command: structuredClone(command) }
    return execute()
  }
  const openExecution: AutomationActions['openExecution'] = (execution) => {
    if (execution.sessionId) { ctx.uiWorkspace.openSession(brandString<SessionId>(execution.sessionId)); return }
    if (!execution.link) return
    let url: URL
    try { url = new URL(execution.link) } catch (_error) { return }
    if (['https:', 'http:', 'codenote:'].includes(url.protocol) && !url.username && !url.password) window.open(url.href, '_blank', 'noopener,noreferrer')
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panelId, locale: 'trueNorthAutomation', store,
      children: {
        'trueNorth.automation.header': { kind: 'list', scope: 'root' },
        'trueNorth.automation.deliveries': { kind: 'single', scope: 'root' },
        'trueNorth.workflow.planStatus': { kind: 'single', scope: 'root' },
      },
      inject: (): AutomationActions => ({
        send, retry: execute, openExecution, hooks: { catalog: ctx.scheduleUi.catalog },
        openPlan: (id) => { void ctx.trueNorthNavigation.open(`tn://workflow/plans/${id}`) },
        openConversation: (id) => { ctx.uiWorkspace.openSession(brandString<SessionId>(id)) },
      }),
    }, AutomationPage)
    yield ctx.slots.inject('trueNorth.automation.deliveries', () => ctx.slots.register({
      name: 'trueNorth.automation.deliveries', locale: 'trueNorthAutomation', inject: () => ({ send, retry: execute }),
    }, DeliveryList))
    yield ctx.trueNorthNavigation.register('automation', panelId, async (target, signal) => {
      if (target.collection !== 'operations') return null
      const result = await ctx.remote.trueNorthAutomation.operation(brandString<AutomationOperationId>(target.id))
      if (signal.aborted || !result.ok || !result.value) return null
      const operation = result.value
      return () => { ctx.slots.rootActions(store).operation(operation.id) }
    })
    const desktop = globalThis as typeof globalThis & { dshDesktop?: { notifications?: DesktopNotificationNavigation } }
    const native = desktop.dshDesktop?.notifications
    if (native) yield ctx.effect(() => {
      let stopped = false
      const tasks = new Set<Promise<void>>()
      const wake = (): void => {
        if (stopped) return
        const task = native.takeTarget().then(async (target) => {
          if (!stopped && target) await ctx.trueNorthNavigation.open(target)
        }).catch((error: unknown) => { if (!stopped) ctx.logger.warn('Desktop notification navigation failed.', error) })
        tasks.add(task)
        void task.finally(() => { tasks.delete(task) })
      }
      const off = native.subscribe(wake)
      wake()
      return async () => { stopped = true; off(); await Promise.allSettled([...tasks]) }
    }, 'automation: native notification navigation')
    yield ownAutomationSidebar(ctx, panelId)
    yield async () => { stopping = true; await running }
  })
}
