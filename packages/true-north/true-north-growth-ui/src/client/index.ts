/** Register native Growth pages, shared focus state, exact entity navigation and Session review groups. */
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type {} from '@deepseek-ai/dsh-true-north-workflow-ui/client'
import type {} from '@deepseek-ai/dsh-true-north-client-core/notifications'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { GrowthCollection, GrowthCommandId } from '@deepseek-ai/dsh-true-north-growth/types'
import { growthNotificationPresentation } from '@deepseek-ai/dsh-true-north-client-core/growth'
import { en, zh, type GrowthLocaleKey } from './locales.ts'
import { growthResourceProvider } from './resource.ts'
import { createGrowthUiStore, type GrowthRequest } from './store.ts'
import { GrowthPage, GrowthIcon } from './Page.tsx'
import { growthRecordFacts } from './RecordFacts.tsx'
import { GrowthTimerOverlay } from './Timer.tsx'
import { CreationSuggestionEditor } from './CreationSuggestionEditor.tsx'
import { TodoSuggestionEditor, DecompositionSuggestionEditor } from './SuggestionEditor.tsx'
import {
  DecompositionEntries,
  DecompositionWorkspace,
  decompositionId,
  type DecompositionActions,
} from './Decomposition.tsx'
import { GrowthToolRow } from './ToolRow.tsx'
import type { GrowthUiActions, GrowthPageActions } from './types.ts'
import { submitGrowthRequest } from './submit.ts'
import type { GrowthWorkflowPorts, GrowthWorkflowSelection } from './workflow.ts'
import { growthConfirmationResourceProvider } from './confirmation-resource.ts'
import { WorkbenchRecordActions, type WorkbenchGrowthActions } from './WorkbenchRecordActions.tsx'
import { Config, GROWTH_UI_CONFIG_GLOBAL } from '../config.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Organizer pages, focus timer and independently reviewed decomposition. */ trueNorthGrowth: GrowthLocaleKey
  }
}

export const inject = [
  'slots',
  'locale',
  'resources',
  'remote',
  'remote.trueNorthGrowth',
  'remote.trueNorthBusiness',
  'remote.trueNorthWorkflow',
  'trueNorthPlugins', 'trueNorthNavigation',
  'trueNorthWorkflowNavigation',
  'sidebarRight',
  'sidebarRightTabs',
  'sessions',
  'conversation',
  'uiWorkspace',
  'layout',
]
const collections: GrowthCollection[] = ['goals', 'tasks', 'todos', 'habits', 'repeats', 'times']
type Pending = Map<'editor' | 'timer', { request: GrowthRequest; running: Promise<boolean> | null }>

/**
 * Register domain-owned presentation and command admission through native Client services.
 * @param ctx - Owner of dictionaries, resources, root stores, session tabs and registrations.
 */
export function apply(ctx: Context): void {
  const page = globalThis as Partial<Record<typeof GROWTH_UI_CONFIG_GLOBAL, unknown>>
  const publishedConfig = page[GROWTH_UI_CONFIG_GLOBAL]
  const config = Config(publishedConfig === undefined ? {} : publishedConfig)
  ctx.effect(() => ctx.locale.register('trueNorthGrowth', { en, zh }), 'Growth dictionaries')
  ctx.effect(() => ctx.resources.register(growthResourceProvider(ctx)), 'Growth committed resource')
  ctx.effect(
    () => ctx.resources.register(growthConfirmationResourceProvider(ctx)),
    'Growth exact confirmation receipts',
  )
  ctx.inject(['trueNorthNotificationPresentation'], (scope) => {
    scope.effect(
      () => scope.trueNorthNotificationPresentation.register('growth', row => growthNotificationPresentation(row, t)),
      'growth: localized inbox presentation',
    )
  })
  const store = createGrowthUiStore(config.focusDurationSeconds),
    workbenchStore = createGrowthUiStore(config.focusDurationSeconds),
    panelId = 'true-north-growth' as MainPanelId,
    t = ctx.locale.bind('trueNorthGrowth')
  const pending: Pending = new Map(),
    workbenchPending: Pending = new Map(),
    operations = new Set<Promise<boolean>>()
  let stopping = false
  const workflow: GrowthWorkflowPorts = {
    label: (key, fallback) => {
      const dot = key.indexOf('.')
      if (dot < 1) return fallback
      const local = key.slice(dot + 1),
        value = ctx.locale.bind(key.slice(0, dot))(local)
      return value === local ? fallback : value
    },
    associate: (id, input) => ctx.remote.trueNorthWorkflow.associateReviewed(id, input),
    preview: owner => ctx.remote.trueNorthWorkflow.rollbackPreview(owner),
    rollback: (id, revision) => ctx.remote.trueNorthWorkflow.rollback(id, revision, true),
    detach: (id, revision) => ctx.remote.trueNorthWorkflow.detachSource(id, revision),
    openPending: () => ctx.trueNorthWorkflowNavigation.openPending(),
    openAssociation: async id =>
      (await ctx.trueNorthNavigation.open(`tn://workflow/associations/${encodeURIComponent(id)}`)).status === 'opened',
  }
  const dispatchFor = (store: ReturnType<typeof createGrowthUiStore>, pending: Pending): GrowthUiActions['dispatch'] =>
    (request, scope, now) => {
      if (stopping) return Promise.resolve(false)
      const previous = pending.get(scope)
      if (
        previous &&
        (previous.request.id !== request.id ||
          JSON.stringify(previous.request.command) !== JSON.stringify(request.command))
      )
        return Promise.resolve(false)
      if (previous?.running) return previous.running
      const retained = previous ?? { request: structuredClone(request), running: null }
      pending.set(scope, retained)
      const actions = ctx.slots.rootActions(store)
      if (scope === 'editor') actions.begin(retained.request)
      else actions.beginTimer(retained.request, now)
      const operation = (async () => {
        try {
          if (scope === 'editor') {
            const result = await submitGrowthRequest(retained.request, {
              ...workflow,
              execute: (command, id) => ctx.remote.trueNorthGrowth.execute(command, id),
              progress: (next) => {
                retained.request = next
                actions.progress(next)
              },
            })
            if (result.status === 'blocked') {
              retained.request = result.request
              actions.workflowBlocked(result.request, result.error)
              return false
            }
            pending.delete(scope)
            actions.settled(result.result)
            if (
              'output' in result.result &&
              retained.request.command.kind === 'transition' &&
              retained.request.command.collection === 'todos' &&
              retained.request.command.action === 'complete'
            )
              actions.awaitPending(retained.request.command.id)
            return 'output' in result.result
          }
          const result = await ctx.remote.trueNorthGrowth.execute(retained.request.command, retained.request.id)
          if (!result.ok) {
            actions.uncertainTimer()
            return false
          }
          pending.delete(scope)
          actions.settleTimer(result.value, Date.now(), brandString<GrowthCommandId>(randomUUID()))
          return 'output' in result.value
        } catch (_error) {
          if (scope === 'editor') actions.uncertain()
          else actions.uncertainTimer()
          return false
        }
      })()
      retained.running = operation
      operations.add(operation)
      void operation.finally(() => {
        retained.running = null
        operations.delete(operation)
      })
      return operation
    }
  const dispatch = dispatchFor(store, pending)
  const reviewAssociation = (
    store: ReturnType<typeof createGrowthUiStore>,
    pending: Pending,
    selection: GrowthWorkflowSelection,
  ) => {
    const retained = pending.get('editor'),
      current = retained?.request.association
    if (!retained || retained.running || !current?.result || current.result.status === 'updated') return
    const input = {
      ...current.input,
      definitionId: selection.definitionId,
      expectedRevision: selection.expectedRevision,
      enabled: selection.definitionId !== null,
    }
    retained.request = {
      ...retained.request,
      workflow: selection,
      association: {
        id: brandString<W.WorkflowAssociationCommandId>(
          JSON.stringify(['growth-ui-association-review', retained.request.id, randomUUID()]),
        ),
        input,
      },
    }
    ctx.slots.rootActions(store).workflowBlocked(
      retained.request,
      retained.request.domainReceipt ? 'workflowDomainSaved' : 'workflowRepeatDelete',
    )
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register(
      {
        name: 'main',
        key: panelId,
        locale: 'trueNorthGrowth',
        store,
        inject: (): GrowthPageActions => ({
          backToPlugins: () => { ctx.trueNorthPlugins.openDirectory(panelId) },
          dispatch,
          workflow,
          reviewPlans: (decision) => {
            const retained = pending.get('editor')
            if (
              !retained ||
              retained.running ||
              retained.request.domainReceipt ||
              !retained.request.decision?.failure ||
              retained.request.decision.failure === 'unknown'
            )
              return
            retained.request = {
              ...retained.request,
              decision: { ...decision, completed: [...retained.request.decision.completed] },
            }
            ctx.slots.rootActions(store).workflowBlocked(retained.request, 'workflowPlansHelp')
          },
          reviewAssociation: (selection) => {
            reviewAssociation(store, pending, selection)
          },
          prepareCreation: (kind) => {
            ctx.uiWorkspace.startSession(undefined, {
              prompt: t(({
                goal: 'createGoalPrompt',
                habit: 'createHabitPrompt',
                task: 'createTaskPrompt',
                todo: 'createTodoPrompt',
                repeat: 'createRepeatPrompt',
              } as const)[kind]),
              whenDraftExists: { replacePrompt: 'growth.create' },
            })
          },
          prepareDecomposition: (kind, id, name) => {
            ctx.uiWorkspace.startSession(undefined, {
              prompt: t('decomposePrompt', {
                kind: t(kind),
                name,
                uri: `tn://growth/${kind === 'goal' ? 'goals' : 'tasks'}/${encodeURIComponent(id)}`,
              }),
              whenDraftExists: 'append',
            })
          },
        }),
      },
      GrowthPage,
    )
    yield ctx.trueNorthPlugins.register({ panelId, order: 10,
      title: () => t('title'), description: () => t('description') }, GrowthIcon)
    const read = async (target: TrueNorthEntityTarget, signal: AbortSignal) => {
      const collection = collections.find(collection => collection === target.collection)
      if (!collection) return null
      signal.throwIfAborted()
      const result = await ctx.remote.trueNorthGrowth.snapshot()
      signal.throwIfAborted()
      if (!result.ok)
        throw new RemoteError(
          'growth/resource-failed',
          'Growth could not resolve the selected record. Reconnect and retry.',
          {},
          { cause: result.error },
        )
      const row = result.value[collection].find(row => String(row.id) === String(target.id))
      return row ? { collection, row } : null
    }
    const digestTargets: Partial<Record<string, GrowthCollection>> = {
      'todos/digest-todo': 'todos',
      'tasks/digest-task': 'tasks',
      'habits/digest-habit': 'habits',
    }
    yield ctx.trueNorthNavigation.register('growth', panelId, async (target, signal) => {
      if (target.collection === 'todos' && /^overdue-(habit|repeat)-.+$/u.test(target.id))
        return () => { ctx.slots.rootActions(store).openTarget('todos', target.id) }
      const digestCollection = digestTargets[`${target.collection}/${target.id}`]
      if (digestCollection)
        return () => { ctx.slots.rootActions(store).openTarget(digestCollection, target.id) }
      const record = await read(target, signal)
      return record ? () => { ctx.slots.rootActions(store).openTarget(record.collection, record.row.id) } : null
    }, async (target, signal) => {
      const record = await read(target, signal)
      if (!record) return null
      const { row } = record
      return {
        title: 'name' in row ? row.name : row.notes || t('focusRecord'),
        facts: growthRecordFacts(row, Intl.DateTimeFormat().resolvedOptions().timeZone, t),
      }
    })
    yield async () => {
      stopping = true
      await Promise.allSettled([...operations])
    }
  })
  const workbenchDispatch = dispatchFor(workbenchStore, workbenchPending)
  ctx.slots.inject('trueNorth.workbench.recordActions', () =>
    ctx.slots.register(
      {
        name: 'trueNorth.workbench.recordActions',
        key: 'growth',
        store: workbenchStore,
        locale: 'trueNorthGrowth',
        inject: (): WorkbenchGrowthActions => ({
          collections,
          dispatch: workbenchDispatch,
          workflowLabel: workflow.label,
          reviewAssociation: (selection) => {
            reviewAssociation(workbenchStore, workbenchPending, selection)
          },
        }),
      },
      WorkbenchRecordActions,
    ),
  )
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'growth-focus',
        locale: 'trueNorthGrowth',
        store,
        inject: (): GrowthUiActions => ({ dispatch }),
      },
      GrowthTimerOverlay,
    ),
  )
  ctx.slots.inject('business.suggestion.editor', function* () {
    for (const key of ['growth.create-goal', 'growth.create-habit', 'growth.create-repeat']) {
      yield ctx.slots.register(
        {
          name: 'business.suggestion.editor',
          key,
          locale: 'trueNorthGrowth',
          inject: () => ({ workflowLabel: workflow.label }),
        },
        CreationSuggestionEditor,
      )
    }
    yield ctx.slots.register(
      {
        name: 'business.suggestion.editor',
        key: 'growth.create-todo',
        locale: 'trueNorthGrowth',
        inject: () => ({ workflowLabel: workflow.label }),
      },
      TodoSuggestionEditor,
    )
    for (const key of ['growth.decompose-item', 'growth.create-task']) yield ctx.slots.register(
      {
        name: 'business.suggestion.editor',
        key,
        locale: 'trueNorthGrowth',
        inject: () => ({ workflowLabel: workflow.label }),
      },
      DecompositionSuggestionEditor,
    )
  })
  const groupId = '@deepseek-ai/dsh-true-north-growth-ui/decomposition'
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: groupId,
        kind: 'growth-decomposition',
        keepMounted: ctx.sidebarRight.workbench,
        patterns: ['dsh-resource://growth-decomposition/**'],
        priority: 'builtin',
        canOpen: address => decompositionId(address) !== null,
        title: () => t('decomposition'),
      }),
    'Growth decomposition sidebar type',
  )
  ctx.slots.inject('conversation.chat.turnTail', () =>
    ctx.slots.register(
      {
        name: 'conversation.chat.turnTail',
        id: groupId,
        locale: 'trueNorthGrowth',
        inject: (sessionId: SessionId) => ({
          openGroup: (batchId: string) => {
            ctx.sidebarRight.openResourceIn(
              sessionId,
              `dsh-resource://growth-decomposition/${encodeURIComponent(batchId)}`,
            )
          },
        }),
      },
      DecompositionEntries,
    ),
  )
  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      {
        name: 'sidebar.right.pane.tab',
        key: groupId,
        locale: 'trueNorthGrowth',
        inject: (sessionId: SessionId): DecompositionActions => ({
          save: (ref, input) => ctx.remote.trueNorthBusiness.saveDraft(sessionId, ref, input),
          confirm: (ref, input) => ctx.remote.trueNorthBusiness.confirm(sessionId, ref, input),
          dismiss: ref => ctx.remote.trueNorthBusiness.dismiss(sessionId, ref),
          prefill: (text) => {
            const binding = ctx.sessions.binding(sessionId)
            return (
              binding !== undefined &&
              ctx.conversation.input.requestDraftInitialization(binding, {
                prompt: text,
                whenDraftExists: 'append',
              }) === 'applied'
            )
          },
          openEntity: async uri => (await ctx.trueNorthNavigation.openInWorkbench(uri)).status === 'opened',
          openSuggestion: (id) => {
            ctx.sidebarRight.openResourceIn(sessionId, `dsh-resource://business-suggestion/${encodeURIComponent(id)}`)
          },
        }),
      },
      DecompositionWorkspace,
    ),
  )
  ctx.slots.inject('tool.call.toolview', function* () {
    for (const key of [
      'search_goals',
      'search_tasks',
      'get_growth_goal',
      'get_growth_task',
      'decompose_goal',
      'decompose_task',
      'suggest_todo',
      'suggest_growth_goal',
      'suggest_growth_task',
      'suggest_repeat_todo',
      'suggest_habit',
    ])
      yield ctx.slots.register({ name: 'tool.call.toolview', key, locale: 'trueNorthGrowth' }, GrowthToolRow)
  })
}
