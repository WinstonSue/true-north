/**
 * UI-free Cordis client runtime assembled for one paired True North desktop host.
 * Shares Typert Remotes, SessionController, WorkspaceController, ResourceRegistry,
 * and `@deepseek-ai/dsh-true-north-client-core` logic with PC without any desktop UI plugins.
 */
import { Context } from '@deepseek-ai/cordis'
import { apply as applyGateway } from '@deepseek-ai/dsh-api-gateway/client'
import { apply as applySessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { apply as applyWorkspaces } from '@deepseek-ai/dsh-api-workspace-controller/client'
import {
  installConnection,
  type ConnectionHandle,
  type ConnectionState,
} from '@deepseek-ai/dsh-client-connection/client'
import { FileUploadRuntime } from '@deepseek-ai/dsh-client-file-upload/src/client/runtime.ts'
import type { ClientFileUploadHooks } from '@deepseek-ai/dsh-client-file-upload/types'
import { ResourceRegistry } from '@deepseek-ai/dsh-client-resources/src/client/resources.ts'
import { accountsResourceProvider } from '@deepseek-ai/dsh-true-north-client-core/accounts'
import {
  automationDeliveryResource,
  automationResource,
} from '@deepseek-ai/dsh-true-north-client-core/automation'
import { provideBusinessConfirmation } from '@deepseek-ai/dsh-true-north-client-core/business'
import { expenseResourceProvider } from '@deepseek-ai/dsh-true-north-client-core/expense'
import {
  en as growthEn,
  zh as growthZh,
  growthNotificationPresentation,
  growthResourceProvider,
  type GrowthLocaleKey,
} from '@deepseek-ai/dsh-true-north-client-core/growth'
import { inventoryResourceProvider } from '@deepseek-ai/dsh-true-north-client-core/inventory'
import { libraryResourceProvider } from '@deepseek-ai/dsh-true-north-client-core/library'
import {
  inboxResource,
  TrueNorthNotificationPresentation,
} from '@deepseek-ai/dsh-true-north-client-core/notifications'
import type { PairedHost } from '@deepseek-ai/dsh-true-north-client-core/pairing'
import {
  travelResourceProvider,
  travelWorkflowResourceProvider,
} from '@deepseek-ai/dsh-true-north-client-core/travel'
import {
  en as workflowEn,
  zh as workflowZh,
  workflowNotificationPresentation,
  workflowResourceNameProvider,
  workflowResourceProvider,
  workflowResourceSearchProvider,
  workflowScheduleHistoryProvider,
  workflowSourceProvider,
  workflowVersionsProvider,
  type WorkflowLocaleKey,
} from '@deepseek-ai/dsh-true-north-client-core/workflow'
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry'
import type { ActiveHostTransport } from '../bridge/types.ts'
import { MobileAccessController } from './access.ts'
import { MobileInteractionCenter } from './interactions.ts'
import { mountCompanionRemotes } from './remotes.ts'

interface FileUploadGlobal {
  __DSH_FILE_UPLOAD__?: ClientFileUploadHooks
}

/** Supported UI languages for the mobile companion. */
export type MobileLocale = 'zh' | 'en'

/** Active per-host Cordis runtime consumed by mobile pages. */
export interface MobileSessionRuntime {
  /** Authenticated requests to the selected host only. */
  readonly deviceFetch?: ActiveHostTransport['transport']['fetch']
  readonly host: PairedHost
  readonly ctx: Context
  readonly connection: ConnectionHandle
  readonly fileUpload: FileUploadRuntime
  readonly resources: ResourceRegistry
  readonly access: MobileAccessController
  readonly interactions: MobileInteractionCenter
  readonly notificationPresentation: TrueNorthNotificationPresentation
  reconnect(): void
  connectionState(): ConnectionState | undefined
  dispose(): Promise<void>
}

export interface BootMobileRuntimeOptions {
  readonly host: PairedHost
  readonly activeTransport: ActiveHostTransport
  readonly getLocale: () => MobileLocale
  readonly beginNavigation: () => AbortSignal
  readonly onReportError: (error: unknown) => void
}

function formatDomainLocale<K extends string>(
  locale: MobileLocale,
  enDict: Readonly<Record<K, string>>,
  zhDict: Readonly<Record<K, string>>,
  key: K,
  params?: Record<string, unknown>,
): string {
  const dict = locale === 'zh' ? zhDict : enDict
  const template: string = dict[key]
  if (!params) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : ''
  })
}

/**
 * Boot a fresh, isolated UI-free Cordis Client context for a paired desktop host.
 * @param options - Host metadata, authenticated transport, locale reader, and navigation hooks.
 * @returns Live {@link MobileSessionRuntime} ready for mobile views.
 */
export async function bootMobileRuntime(options: BootMobileRuntimeOptions): Promise<MobileSessionRuntime> {
  const ctx = new Context()
  const cleanup: Array<() => void | Promise<void>> = []

  const globals = globalThis as FileUploadGlobal
  const previousFileUpload = globals.__DSH_FILE_UPLOAD__
  globals.__DSH_FILE_UPLOAD__ = options.activeTransport.fileUpload
  cleanup.push(() => {
    if (globals.__DSH_FILE_UPLOAD__ === options.activeTransport.fileUpload) {
      if (previousFileUpload === undefined) delete globals.__DSH_FILE_UPLOAD__
      else globals.__DSH_FILE_UPLOAD__ = previousFileUpload
    }
  })

  try {
    // 1. Core Typert registry + Connection carrier (explicitly companion-only: ownsHost = false)
    new TypertRegistry(ctx)
    installConnection(ctx, {
      interactions: 'answer',
      transport: {
        ...options.activeTransport.transport,
        ownsHost: false,
      },
    })
    const connection = ctx.get('connection') as ConnectionHandle

    // 2. API Gateway + companion-safe Remotes
    applyGateway(ctx)
    const unmountRemotes = await mountCompanionRemotes(ctx)
    cleanup.push(unmountRemotes)

    // 3. Peer RBAC access stream (slot-free)
    const access = new MobileAccessController()
    const stopAccess = access.start(ctx)
    cleanup.push(stopAccess)

    // 4. File Upload + Session Controller + Workspace Controller
    const fileUpload = new FileUploadRuntime(ctx)
    applySessions(ctx)
    applyWorkspaces(ctx)

    // 5. Native Resource Registry + all shared True North resource providers
    const resources = new ResourceRegistry(ctx)
    const disposeResourcesService = ctx.reflect.provide('resources', resources)
    cleanup.push(() => { void disposeResourcesService() })

    for (const register of [
      () => resources.register(inboxResource(ctx)),
      () => resources.register(growthResourceProvider(ctx)),
      () => resources.register(expenseResourceProvider(ctx)),
      () => resources.register(inventoryResourceProvider(ctx)),
      () => resources.register(libraryResourceProvider(ctx)),
      () => resources.register(travelResourceProvider(ctx)),
      () => resources.register(travelWorkflowResourceProvider(ctx)),
      () => resources.register(accountsResourceProvider(ctx)),
      () => resources.register(workflowResourceProvider(ctx)),
      () => resources.register(workflowVersionsProvider(ctx)),
      () => resources.register(workflowScheduleHistoryProvider(ctx)),
      () => resources.register(workflowSourceProvider(ctx)),
      () => resources.register(workflowResourceSearchProvider(ctx)),
      () => resources.register(workflowResourceNameProvider(ctx)),
      () => resources.register(automationResource(ctx)),
      () => resources.register(automationDeliveryResource(ctx)),
    ]) {
      cleanup.push(register())
    }

    // 6. Localized notification presentation + durable business confirmation controller
    const notificationPresentation = new TrueNorthNotificationPresentation()
    const disposePresentationService = ctx.reflect.provide('trueNorthNotificationPresentation', notificationPresentation)
    cleanup.push(() => { void disposePresentationService() })
    cleanup.push(
      notificationPresentation.register('workflow', row =>
        workflowNotificationPresentation(row, (key: WorkflowLocaleKey, params) =>
          formatDomainLocale(options.getLocale(), workflowEn, workflowZh, key, params),
        ),
      ),
      notificationPresentation.register('growth', row =>
        growthNotificationPresentation(row, (key: GrowthLocaleKey, params) =>
          formatDomainLocale(options.getLocale(), growthEn, growthZh, key, params),
        ),
      ),
    )

    provideBusinessConfirmation(ctx, {
      beginNavigation: options.beginNavigation,
      report: options.onReportError,
    })

    // 7. Interactive host waterfalls (approvals & user questions)
    const interactions = new MobileInteractionCenter()
    cleanup.push(interactions.attach(ctx))

    let disposed = false
    return {
      host: options.host,
      deviceFetch:options.activeTransport.transport.fetch,
      ctx,
      connection,
      fileUpload,
      resources,
      access,
      interactions,
      notificationPresentation,
      reconnect: () => { connection.reconnect() },
      connectionState: () => connection.state.getSnapshot(),
      dispose: async () => {
        if (disposed) return
        disposed = true
        for (const fn of [...cleanup].reverse()) {
          try {
            await fn()
          } catch (error) {
            options.onReportError(error)
          }
        }
        try {
          await ctx.fiber.dispose()
        } catch (error) {
          options.onReportError(error)
        }
        options.activeTransport.dispose()
      },
    }
  } catch (error) {
    for (const fn of [...cleanup].reverse()) {
      try {
        await fn()
      } catch (_cleanupError) {
        // Preserve original startup error.
      }
    }
    try {
      await ctx.fiber.dispose()
    } catch (_stopError) {
      // Preserve original startup error.
    }
    options.activeTransport.dispose()
    throw error
  }
}
