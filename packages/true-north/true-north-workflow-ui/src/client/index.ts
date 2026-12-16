/** Register native business workflow navigation, resources and retained authoring drafts. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type {} from '@deepseek-ai/dsh-true-north-notifications-ui/client'
import type {} from '@deepseek-ai/dsh-client-ui-schedule/client'
import { WorkflowSchedules, createWorkflowScheduleStore, workflowScheduleDraft, type WorkflowScheduleActions } from './WorkflowSchedules.tsx'
export type {} from './resource.ts'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkflowPlanStatus } from '@deepseek-ai/dsh-true-north-workflow/types'
import { PlanStatus } from './PlanStatus.tsx'
import { WorkflowIcon, WorkflowPage } from './Page.tsx'
import { createWorkflowStore, workflowAssociationLocation } from './store.ts'
import { WorkflowAssociationController } from './association-controller.ts'
import { workflowNotificationPresentation } from './notification-presentation.ts'
import type { WorkflowActions } from './types.ts'
import {
  ConflictSuggestion,
  ConflictSuggestions,
  type ConflictReviewActions,
  type ConflictSuggestionActions,
} from './Suggestions.tsx'
import { conflictSuggestionDefinition } from './conflict-suggestion-definition.ts'
import { en, zh, type WorkflowLocaleKey } from './locales.ts'
import {
  workflowResourceProvider,
  workflowResourceSearchProvider,
  workflowResourceNameProvider,
  workflowSourceProvider,
  workflowVersionsProvider,
  workflowScheduleHistoryProvider,
} from './resource.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Run status for the combined automation history. */
    'trueNorth.workflow.planStatus': { kind: 'single'; scope: 'root'; owner: { status: WorkflowPlanStatus } }
    /** Navigation shared by the workflow page and its retained editor. */
    'trueNorth.workflow.header': { kind: 'list'; scope: 'root'; owner: { active: 'tasks' | 'workflows' } }
  }
  interface LocaleNamespaceMap {
    /** Business graph authoring and reviewed execution controls. */ trueNorthWorkflow: WorkflowLocaleKey
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Client-only entry to the registered Workflow pending reviews. */
    trueNorthWorkflowNavigation: TrueNorthWorkflowNavigation
  }
}

/** Navigate to pending reviews without submitting or discarding retained drafts. */
export class TrueNorthWorkflowNavigation {
  /**
   * @param ctx - Native layout admission and live root-slot ownership.
   * @param panelId - Workflow's registered main panel.
   * @param store - The handle already owned by that main registration.
   * @param lifetime - Aborted before the provider and main registration are released.
   */
  constructor(
    private readonly ctx: Pick<Context, 'layout' | 'slots'>,
    private readonly panelId: MainPanelId,
    private readonly store: ReturnType<typeof createWorkflowStore>,
    private readonly lifetime: AbortSignal,
  ) {}

  /**
   * Open pending reviews using the existing Workflow root store.
   * @param signal - Existing navigation admission, or omission to begin a new user navigation.
   * @param prepareHandoff - Release the originating presentation before selecting the workflow panel.
   * @returns false when its registration is inactive or another navigation supersedes this request.
   */
  openPending(signal?: AbortSignal, prepareHandoff?: () => void): boolean {
    if (!this.available()) return false
    const admission = signal ?? this.ctx.layout.beginNavigation()
    if (!this.available(admission)) return false
    this.ctx.slots.rootActions(this.store).tab('issues')
    if (!this.available(admission)) return false
    prepareHandoff?.()
    if (!this.available(admission)) return false
    this.ctx.layout.selectPanel(this.panelId)
    return true
  }

  private available(signal?: AbortSignal): boolean {
    return !this.lifetime.aborted && !signal?.aborted && this.ctx.slots.entries('main').some(entry =>
      entry.options.key === this.panelId && entry.store === this.store)
  }
}

export const inject = [
  'slots',
  'layout',
  'locale',
  'resources',
  'uiWorkspace',
  'uiConversation',
  'sessions',
  'remote',
  'remote.trueNorthWorkflow',
  'remote.trueNorthWorkflowAssist',
  'sidebarNavigation', 'scheduleUi', 'trueNorthNavigation', 'remote.schedule',
]

/**
 * Register business workflow presentation through native Client extension points.
 * @param ctx - Owner of localized resources, draft lifetime and reversible slots.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('trueNorthWorkflow', { en, zh }), 'workflow: dictionaries')
  ctx.effect(() => ctx.resources.register(workflowResourceProvider(ctx)), 'workflow: resource')
  ctx.effect(() => ctx.resources.register(workflowResourceSearchProvider(ctx)), 'workflow: resource search')
  ctx.effect(() => ctx.resources.register(workflowResourceNameProvider(ctx)), 'workflow: resource names')
  ctx.effect(() => ctx.resources.register(workflowSourceProvider(ctx)), 'workflow: suggestion sources')
  ctx.effect(() => ctx.resources.register(workflowVersionsProvider(ctx)), 'workflow: published versions')
  ctx.effect(() => ctx.resources.register(workflowScheduleHistoryProvider(ctx)), 'workflow: execution history')
  ctx.slots.inject('trueNorth.workflow.planStatus', () => ctx.slots.register({
    name: 'trueNorth.workflow.planStatus', locale: 'trueNorthWorkflow',
  }, PlanStatus))
  const scheduleStore = createWorkflowScheduleStore()
  ctx.slots.inject('schedule.manager.executions', () => ctx.slots.register({
    name: 'schedule.manager.executions', id: 'true-north-workflow-tasks', locale: 'trueNorthWorkflow', store: scheduleStore,
    inject: (): WorkflowScheduleActions => ({
      hooks: { catalog: ctx.scheduleUi.catalog }, refresh: ctx.scheduleUi.refresh,
      defaultTiming: ctx.scheduleUi.defaultTiming, timingFromDraft: ctx.scheduleUi.timingFromDraft,
      timingFromRecord: ctx.scheduleUi.timingFromRecord,
      createTask: input => ctx.remote.schedule.create(input), editTask: input => ctx.remote.schedule.edit(input),
      runTask: (id, requestId, retryInvocationId) => ctx.remote.schedule.run({ id,
        ...(requestId ? { requestId } : {}), ...(retryInvocationId ? { retryInvocationId } : {}),
      }),
      openRun: (reference) => { void ctx.trueNorthNavigation.open(reference) },
    }),
  }, WorkflowSchedules))
  const t = ctx.locale.bind('trueNorthWorkflow'),
    panelId = 'true-north-workflow' as MainPanelId
  const localization = {
    getSnapshot: () => ctx.locale.getSnapshot(),
    subscribe: (listener: () => void) => ctx.locale.subscribe(listener),
  }
  ctx.inject(['trueNorthNotificationPresentation'], (scope) => {
    scope.effect(() => scope.trueNorthNotificationPresentation.register(
      'workflow', row => workflowNotificationPresentation(row, t),
    ), 'workflow: localized inbox presentation')
  })
  const review: ConflictReviewActions = {
    investigate: async (binding) => {
      const result = await ctx.remote.trueNorthWorkflowAssist.open(binding)
      if (result.ok && (result.value.status === 'started' || result.value.status === 'existing'))
        ctx.uiWorkspace.openSession(result.value.sessionId)
      return result
    },
    resolve: input => ctx.remote.trueNorthWorkflow.resolveConflict(input),
    label: (key, fallback) => {
      if (!key) return fallback
      const dot = key.indexOf('.')
      if (dot < 1) return fallback
      const localKey = key.slice(dot + 1),
        value = ctx.locale.bind(key.slice(0, dot))(localKey)
      return value === localKey ? fallback : value
    },
  }
  ctx.effect(
    () => ctx.uiConversation.events.register(conflictSuggestionDefinition),
    'workflow: conflict recommendation nodes',
  )
  ctx.slots.inject('conversation.chat.node', () =>
    ctx.slots.register(
      {
        name: 'conversation.chat.node',
        key: 'workflow-conflict-suggestion',
        locale: 'trueNorthWorkflow',
        inject: (): ConflictReviewActions => review,
      },
      ConflictSuggestion,
    ),
  )
  ctx.slots.inject('conversation.chat.turnTail', () =>
    ctx.slots.register(
      {
        name: 'conversation.chat.turnTail',
        id: 'workflow-conflict-suggestions',
        locale: 'trueNorthWorkflow',
        inject: (sessionId: SessionId): ConflictSuggestionActions => {
          const binding = ctx.sessions.binding(sessionId)
          if (!binding) throw new Error('Workflow recommendations require a bound Session')
          const chat = ctx.uiConversation.binding(binding).target('chat')
          return {
            ...review,
            keyedHooks: {
              suggestions: (turn) => {
                const snapshot = chat.getSnapshot()
                if (!snapshot) throw new Error('Workflow recommendations require a Chat target')
                return snapshot.nodes.turnDataSource(Number(turn), 'workflow-conflict-suggestion')
              },
            },
          }
        },
      },
      ConflictSuggestions,
    ),
  )
  ctx.slots.inject('main', function* () {
    const associations = new WorkflowAssociationController(
      ctx, panelId, createWorkflowStore(),
      (commandId, input) => ctx.remote.trueNorthWorkflow.associateReviewed(commandId, input),
    )
    const store = associations.store
    yield ctx.slots.register(
      {
        name: 'main',
        key: panelId,
        children: { 'trueNorth.workflow.header': { kind: 'list', scope: 'root' } },
        locale: 'trueNorthWorkflow',
        store,
        inject: (): WorkflowActions => ({
          schedule: (id, version) => {
            ctx.slots.rootActions(scheduleStore).open(`new:${id}:${version}`, workflowScheduleDraft(ctx.scheduleUi.defaultTiming(), id, version))
            ctx.layout.selectPanel('schedules' as MainPanelId)
          },
          ...review,
          saveComposition: (id, revision, input) => ctx.remote.trueNorthWorkflow.saveComposition(id, revision, input),
          activateComposition: (id, revision) => ctx.remote.trueNorthWorkflow.activateComposition(id, revision, true),
          create: input => ctx.remote.trueNorthWorkflow.createDefinition(input),
          save: (id, revision, input) => ctx.remote.trueNorthWorkflow.saveDefinition(id, revision, input),
          publish: (id, revision) => ctx.remote.trueNorthWorkflow.publishDefinition(id, revision),
          validate: graph => ctx.remote.trueNorthWorkflow.validateGraph(graph, true),
          connection: (graph, from, to) => ctx.remote.trueNorthWorkflow.connectionIssue(graph, from, to),
          sources: (graph, key, path) => ctx.remote.trueNorthWorkflow.inputSources(graph, key, path),
          associate: key => associations.submit(key),
          saveWorkspace: (id, revision, fields) => ctx.remote.trueNorthWorkflow.saveWorkspace(id, revision, fields),
          confirm: (id, revision, fields) => ctx.remote.trueNorthWorkflow.confirmWorkspace(id, revision, fields),
          rollback: (id, revision) => ctx.remote.trueNorthWorkflow.rollback(id, revision, true),
          detach: (id, revision) => ctx.remote.trueNorthWorkflow.detachSource(id, revision),
          recover: () => ctx.remote.trueNorthWorkflow.recover(),
          retryDelivery: id => ctx.remote.trueNorthWorkflow.retryDelivery(id),
          openEventResource: uri => ctx.trueNorthNavigation.open(uri),
          hooks: { localization },
        }),
      },
      WorkflowPage,
    )
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'schedules',
      order: 20, locale: 'trueNorthWorkflow', label: () => t('automation') }, WorkflowIcon))
    yield ctx.effect(() => {
      let release: (() => void) | undefined
      const update = (): void => {
        const panels = ctx.slots.entries('main')
        const ready = panels.some(entry => entry.options.key === 'schedules') && panels.some(entry => entry.options.key === panelId)
        if (ready && !release) release = ctx.sidebarNavigation.registerPanelOwner(panelId, 'schedules' as MainPanelId)
        else if (!ready && release) { release(); release = undefined }
      }
      const stop = ctx.slots.subscribe('main', update)
      update()
      return () => { stop(); release?.() }
    }, 'workflow: automation sidebar ownership')
    yield ctx.trueNorthNavigation.register('workflow', panelId, async (target, signal) => {
      if (!['associations', 'workspaces', 'tickets', 'plans'].includes(target.collection)) return null
      const result = await ctx.remote.trueNorthWorkflow.snapshot()
      signal.throwIfAborted()
      if (!result.ok) throw result.error
      if (target.collection === 'plans') {
        const plan = result.value.plans.find(value => value.id === String(target.id))
        return plan ? () => { ctx.slots.rootActions(store).locateReview({ kind: 'plan', id: plan.id }) } : null
      }
      if (target.collection === 'workspaces') {
        const workspace = result.value.workspaces.find(value => value.id === String(target.id))
        return workspace ? () => { ctx.slots.rootActions(store).locateReview({ kind: 'workspace', id: workspace.id }) } : null
      }
      if (target.collection === 'tickets') {
        const ticket = result.value.tickets.find(value => value.id === String(target.id))
        return ticket ? () => { ctx.slots.rootActions(store).locateReview({ kind: 'ticket', id: ticket.id }) } : null
      }
      const id = workflowAssociationLocation(result.value, target)
      return id
        ? () => {
          ctx.slots.rootActions(store).locateAssociation(id)
        }
        : null
    })
    const lifetime = new AbortController()
    const disposeNavigation = ctx.reflect.provide(
      'trueNorthWorkflowNavigation',
      new TrueNorthWorkflowNavigation(ctx, panelId, store, lifetime.signal),
    )
    yield async () => {
      lifetime.abort()
      await associations.dispose()
      await disposeNavigation()
    }
  })
}
