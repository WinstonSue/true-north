/** Product entity links use native layout admission and domain-owned store actions. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'

/** Parsed opaque entity identity; the receiving domain assigns its own identifier type. */
export type TrueNorthEntityId = Branded<'TrueNorthEntityId'>
/** A canonical personal-affairs entity address. */
export interface TrueNorthEntityTarget {
  namespace: string
  collection: string
  id: TrueNorthEntityId
}
/** Preparing a navigation reads data; its returned commit only changes the domain's view. */
export type TrueNorthNavigationPrepare = (
  target: TrueNorthEntityTarget,
  signal: AbortSignal,
) => Promise<(() => void) | null>

/** An exact current record rendered in the workbench independently of the main domain page. */
export interface TrueNorthWorkbenchRecord {
  readonly title: string
  readonly facts: readonly { readonly label: string; readonly value: string | number }[]
}

/** The record currently shown by a domain's workbench tab. */
export interface TrueNorthWorkbenchSelection extends TrueNorthWorkbenchRecord {
  readonly uri: string
  readonly target: TrueNorthEntityTarget
  readonly signal: AbortSignal
}

/** Exact record context and refresh for domain-owned workbench controls. */
export interface TrueNorthWorkbenchActionsOwner {
  readonly uri: string
  readonly target: TrueNorthEntityTarget
  /** The selected record ends when another record replaces it, its tab closes, or its provider unloads. */
  readonly signal: AbortSignal
  /** This selection's tab body is currently visible. */
  readonly visible: boolean
  /** Refresh this selection if it is still current after a domain action. */
  readonly reload: () => Promise<void>
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Actions contributed by the domain that owns the selected resource. */
    'trueNorth.workbench.recordActions': { kind: 'keyed'; scope: 'root'; owner: TrueNorthWorkbenchActionsOwner }
  }
}

/** A domain-owned read that returns one exact record with localized labels. */
export type TrueNorthWorkbenchRead = (
  target: TrueNorthEntityTarget,
  signal: AbortSignal,
) => Promise<TrueNorthWorkbenchRecord | null>

/** Workbench tab admission and occurrence lifetime supplied by the product integration. */
export interface TrueNorthWorkbenchNavigation {
  /** @param namespace - Domain whose admitted record will appear. */
  open(namespace: string): void
  /** @param namespace - Domain tab identity. @returns Its lifetime when the tab exists. */
  signal(namespace: string): AbortSignal | undefined
}
/** Navigation never confirms a business mutation or replaces an unresolved form submission. */
export type TrueNorthNavigationResult = {
  status: 'opened' | 'invalid' | 'unavailable' | 'notFound' | 'superseded'
}

interface Entry {
  panelId: MainPanelId
  prepare: TrueNorthNavigationPrepare
  readWorkbench: TrueNorthWorkbenchRead | undefined
  lifetime: AbortController
  operations: Set<Promise<TrueNorthNavigationResult>>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Exact entity navigation contributed by the product's active domain pages. */
    trueNorthNavigation: TrueNorthNavigation
  }
}

/**
 * Decode one entity link without accepting credentials, suffixes or extra path segments.
 * @param value - A user-selected product resource URI.
 * @returns its domain target, or absence for an unsupported address form.
 */
export function parseTrueNorthEntity(value: string): TrueNorthEntityTarget | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch (_error) {
    return undefined
  }
  if (url.protocol !== 'tn:' || url.username || url.password || url.port || url.search || url.hash) return undefined
  const parts = url.pathname.split('/')
  const collection = parts[1]
  const encodedId = parts[2]
  if (
    parts.length !== 3 ||
    parts[0] !== '' ||
    collection === undefined ||
    encodedId === undefined ||
    !/^[a-z][a-z0-9-]*$/u.test(url.hostname) ||
    !/^[a-z][a-z0-9-]*$/u.test(collection)
  )
    return undefined
  let id: string
  try {
    id = decodeURIComponent(encodedId)
  } catch (_error) {
    return undefined
  }
  if (!id || /[\u0000-\u001f\u007f/\\]/u.test(id)) return undefined
  return { namespace: url.hostname, collection, id: brandString<TrueNorthEntityId>(id) }
}

type WorkbenchAccent = 'pine' | 'gold' | 'violet' | 'blue' | 'teal' | 'slate'

/** Resolve the palette for a record or a suggestion editor.
 * @param namespace - Business domain shared by resource URLs and suggestion kinds.
 * @returns The owning page's palette, or slate for extension domains.
 */
export function workbenchAccent(namespace: string): WorkbenchAccent {
  switch (namespace) {
    case 'growth': return 'pine'
    case 'expense': return 'gold'
    case 'inventory': return 'violet'
    case 'library': return 'blue'
    case 'travel': return 'teal'
    default: return 'slate'
  }
}

/** Resolve current entities before committing navigation through native layout and root stores. */
export class TrueNorthNavigation extends Service {
  static inject = ['layout', 'slots']
  /** Palette lookup for independently rendered workbench panels. */
  readonly workbenchAccent: (namespace: string) => WorkbenchAccent = workbenchAccent
  private readonly entries = new Map<string, Entry>()
  private readonly workbenchRecords = createSnapshotStore<Readonly<Record<string, TrueNorthWorkbenchSelection>>>({})
  /** The current record displayed by each open domain tab. */
  readonly records: ObservableSnapshot<Readonly<Record<string, TrueNorthWorkbenchSelection>>> = this.workbenchRecords
  private workbench: TrueNorthWorkbenchNavigation | undefined
  private workbenchRequest: AbortController | undefined
  private readonly workbenchLifetimes = new Map<string, AbortSignal>()
  private readonly selectionLifetimes = new Map<string, AbortController>()
  private stopping = false

  /** @param ctx - Owner of layout admission and all domain navigation registrations. */
  constructor(ctx: Context) {
    super(ctx, 'trueNorthNavigation')
    ctx.effect(
      () => async () => {
        this.stopping = true
        this.workbenchRequest?.abort()
        const entries = [...this.entries.values()]
        for (const entry of entries) entry.lifetime.abort()
        await Promise.allSettled(entries.flatMap(entry => [...entry.operations]))
        this.entries.clear()
      },
      'true-north: drain entity navigation',
    )
  }

  /**
   * Open a URL in a new application-wide Browser tab.
   * @param url - The HTTP(S) address chosen from the product page.
   * @returns Whether the workbench accepted the tab. Browser owns address validation and load feedback.
   */
  openBrowser(url: string): boolean {
    const sidebar = this.ctx.get('sidebarRight')
    if (!sidebar?.workbench || this.stopping) return false
    try {
      sidebar.openWorkbenchTab('browser', { params: { url } })
      return true
    } catch (error) {
      this.ctx.logger.error(error)
      return false
    }
  }

  /**
   * Register an active domain after its main panel and shared store registration.
   * @param namespace - Domain hostname in tn:// addresses.
   * @param panelId - Already registered native main panel.
   * @param prepare - Read current data without side effects, then return a synchronous view-only commit.
   * @param readWorkbench - Optional exact record read for the independent workbench view.
   * @returns disposer that cancels and drains admitted reads before the domain releases its store.
   */
  register(
    namespace: string, panelId: MainPanelId, prepare: TrueNorthNavigationPrepare, readWorkbench?: TrueNorthWorkbenchRead,
  ): () => Promise<void> {
    if (this.stopping) throw new Error('Entity navigation is stopping')
    if (!/^[a-z][a-z0-9-]*$/u.test(namespace)) throw new Error('Entity navigation requires a domain hostname')
    if (this.entries.has(namespace)) throw new Error(`Entity navigation already registered: ${namespace}`)
    if (!this.hasPanel(panelId)) throw new Error(`Entity navigation requires a registered main panel: ${panelId}`)
    const entry: Entry = { panelId, prepare, readWorkbench, lifetime: new AbortController(), operations: new Set() }
    this.entries.set(namespace, entry)
    return async () => {
      entry.lifetime.abort()
      await Promise.allSettled([...entry.operations])
      if (this.entries.get(namespace) === entry) this.entries.delete(namespace)
      this.clearWorkbenchRecord(namespace)
    }
  }

  /**
   * Attach the product workbench once while its tab registrations are active.
   * @param workbench - Current tab opener and lifetime reader.
   * @returns The disposer that ends pending opens and clears their views.
   */
  registerWorkbench(workbench: TrueNorthWorkbenchNavigation): () => void {
    if (this.workbench) throw new Error('True North workbench is already registered')
    this.workbench = workbench
    return () => {
      if (this.workbench !== workbench) return
      this.workbenchRequest?.abort()
      this.workbench = undefined
      this.workbenchLifetimes.clear()
      for (const selection of this.selectionLifetimes.values()) selection.abort()
      this.selectionLifetimes.clear()
      this.workbenchRecords.set({})
    }
  }

  /**
   * Read a current resource into the domain's workbench tab without changing the main page.
   * @param uri - Authored product resource URI selected by the user.
   * @returns Whether the exact record opened, was superseded, or is unavailable.
   */
  openInWorkbench(uri: string): Promise<TrueNorthNavigationResult> {
    const target = parseTrueNorthEntity(uri)
    if (!target) return Promise.resolve({ status: 'invalid' })
    return this.readWorkbench(uri, target)
  }

  /**
   * Update a still-current workbench record without changing the focused tab.
   * @param selection - Exact selection whose domain action just settled.
   * @returns whether the current record was updated or could not be read.
   */
  refreshWorkbench(selection: TrueNorthWorkbenchSelection): Promise<TrueNorthNavigationResult> {
    return this.readWorkbench(selection.uri, selection.target, selection)
  }

  private readWorkbench(
    uri: string, target: TrueNorthEntityTarget, selection?: TrueNorthWorkbenchSelection,
  ): Promise<TrueNorthNavigationResult> {
    const entry = this.entries.get(target.namespace)
    const workbench = this.workbench
    if (this.stopping || !workbench || !entry?.readWorkbench || entry.lifetime.signal.aborted)
      return Promise.resolve({ status: 'unavailable' })
    if (selection && !this.isCurrentWorkbenchSelection(selection)) return Promise.resolve({ status: 'superseded' })
    if (selection && this.workbenchRequest) return Promise.resolve({ status: 'superseded' })
    this.workbenchRequest?.abort()
    const request = new AbortController()
    this.workbenchRequest = request
    const tab = workbench.signal(target.namespace)
    const signal = AbortSignal.any(tab ? [request.signal, entry.lifetime.signal, tab] : [request.signal, entry.lifetime.signal])
    const operation = this.performWorkbench(uri, target, signal, entry.readWorkbench, workbench, selection)
    entry.operations.add(operation)
    const release = (): void => {
      entry.operations.delete(operation)
      if (this.workbenchRequest === request) this.workbenchRequest = undefined
    }
    void operation.then(release, release)
    return operation
  }

  private isCurrentWorkbenchSelection(selection: TrueNorthWorkbenchSelection): boolean {
    return !selection.signal.aborted &&
      this.workbenchRecords.getSnapshot()[selection.target.namespace]?.signal === selection.signal
  }

  private async performWorkbench(uri: string, target: TrueNorthEntityTarget, signal: AbortSignal,
    read: TrueNorthWorkbenchRead, workbench: TrueNorthWorkbenchNavigation,
    selection: TrueNorthWorkbenchSelection | undefined): Promise<TrueNorthNavigationResult> {
    let record: TrueNorthWorkbenchRecord | null
    try {
      record = await read(target, signal)
    } catch (error) {
      if (signal.aborted) return { status: 'superseded' }
      throw error
    }
    if (signal.aborted) return { status: 'superseded' }
    if (!record) return { status: 'notFound' }
    const { namespace } = target
    if (selection && !this.isCurrentWorkbenchSelection(selection)) return { status: 'superseded' }
    if (!selection) workbench.open(namespace)
    const lifetime = workbench.signal(namespace)
    if (!lifetime || lifetime.aborted) return { status: 'unavailable' }
    if (lifetime !== this.workbenchLifetimes.get(namespace)) {
      this.workbenchLifetimes.set(namespace, lifetime)
      lifetime.addEventListener('abort', () => {
        if (this.workbenchLifetimes.get(namespace) === lifetime) this.clearWorkbenchRecord(namespace)
      }, { once: true })
    }
    let selectionLifetime = this.selectionLifetimes.get(namespace)
    const current = this.workbenchRecords.getSnapshot()
    if (!selectionLifetime || current[namespace]?.uri !== uri) {
      selectionLifetime?.abort()
      selectionLifetime = new AbortController()
      this.selectionLifetimes.set(namespace, selectionLifetime)
    }
    this.workbenchRecords.set({
      ...current, [namespace]: { ...record, uri, target, signal: selectionLifetime.signal },
    })
    return { status: 'opened' }
  }

  private clearWorkbenchRecord(namespace: string): void {
    this.workbenchLifetimes.delete(namespace)
    this.selectionLifetimes.get(namespace)?.abort()
    this.selectionLifetimes.delete(namespace)
    const { [namespace]: _previous, ...records } = this.workbenchRecords.getSnapshot()
    this.workbenchRecords.set(records)
  }

  /**
   * Open the exact current record without applying a domain command.
   * @param uri - Product entity address chosen by the user.
   * @param beforeCommit - Optional current-tab check and presentation handoff after the read succeeds.
   * @returns whether navigation committed, was superseded or could not resolve an active record.
   */
  open(uri: string, beforeCommit?: () => boolean): Promise<TrueNorthNavigationResult> {
    const target = parseTrueNorthEntity(uri)
    if (!target) return Promise.resolve({ status: 'invalid' })
    const entry = this.entries.get(target.namespace)
    if (this.stopping || !entry || entry.lifetime.signal.aborted) return Promise.resolve({ status: 'unavailable' })
    const signal = AbortSignal.any([this.ctx.layout.beginNavigation(), entry.lifetime.signal])
    const operation = this.perform(entry, target, signal, beforeCommit)
    entry.operations.add(operation)
    const release = (): void => {
      entry.operations.delete(operation)
    }
    void operation.then(release, release)
    return operation
  }

  private async perform(
    entry: Entry,
    target: TrueNorthEntityTarget,
    signal: AbortSignal,
    beforeCommit?: () => boolean,
  ): Promise<TrueNorthNavigationResult> {
    let commit: (() => void) | null
    try {
      commit = await entry.prepare(target, signal)
    } catch (error) {
      if (signal.aborted) return { status: 'superseded' }
      throw error
    }
    if (signal.aborted) return { status: 'superseded' }
    if (!commit) return { status: 'notFound' }
    if (!this.hasPanel(entry.panelId)) return { status: 'unavailable' }
    if (beforeCommit && !beforeCommit()) return { status: 'superseded' }
    commit()
    this.ctx.layout.selectPanel(entry.panelId)
    return { status: 'opened' }
  }

  private hasPanel(panelId: MainPanelId): boolean {
    return this.ctx.slots.entries('main').some(entry => entry.options.key === panelId)
  }
}
