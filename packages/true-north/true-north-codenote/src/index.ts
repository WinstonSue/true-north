/** CodeNote project-operation client: capability checks and a read-only probe of the existing local MCP endpoint. */
import { constants as fsConstants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as json } from 'zod'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type * as C from './types.ts'

/** Connection discovery never implies availability of the project-operation protocol. */
export interface Config {
  /** Absolute user-selected CodeNote descriptor path; empty disables local discovery. */ descriptorPath: string
  /** Deadline for discovery and individual adapter requests. */ requestTimeoutMs: number
  /** Maximum complete descriptor size. */ maxDescriptorBytes: number
  /** Maximum MCP tools/list pages before refusing an incomplete listing. */ maxToolPages: number
  /** Maximum total tool names retained from the complete listing. */ maxToolNames: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Project tasks submitted exclusively through CodeNote. */ trueNorthCodeNote: TrueNorthCodeNote
  }
}

const descriptorSchema = json.object({
  pid: json.number().int().positive(),
  port: json.number().int().min(1).max(65535),
  token: json.string().min(1),
})
const blocked = (): C.CodeNoteCapabilities => ({
  protocolVersion: null,
  durableRequestIds: false,
  durableCursor: false,
  ready: false,
  blockedReason: 'protocol-unavailable',
})
interface AdapterEntry {
  adapter: C.CodeNoteAdapter
  lifetime: AbortController
  active: Set<Promise<unknown>>
}

/** No built-in adapter invents CodeNote's unpublished project-operation wire protocol. */
export class TrueNorthCodeNote extends TypertRemoteService {
  static Config: z<Config> = z.object({
    descriptorPath: z.string().default(''),
    requestTimeoutMs: z.number().min(1).step(1).default(30000),
    maxDescriptorBytes: z.number().min(1).step(1).default(65536),
    maxToolPages: z.number().min(1).step(1).default(16),
    maxToolNames: z.number().min(1).step(1).default(512),
  })
  private readonly adapters = new Map<string, AdapterEntry>()
  private readonly lifetime = new AbortController()
  private readonly active = new Set<Promise<unknown>>()

  /** @param ctx - Owner of connections and registered protocol adapters. @param config - Local discovery and request limits. */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'trueNorthCodeNote')
    if (config.descriptorPath && !isAbsolute(config.descriptorPath))
      throw new HarnessError('CodeNote descriptor path must be absolute.', 'codenote/configuration')
    ctx.effect(
      () => async () => {
        this.lifetime.abort()
        await Promise.allSettled(this.active)
      },
      'codenote: close requests',
    )
  }

  /**
   * Attach the adapter for a published protocol without exposing CodeNote tools to the model.
   * @param adapter - Provider with durable acceptance and durable cursor semantics.
   * @param connectionId - User-configured connection alias; aliases never share an adapter implicitly.
   * @returns disposer aborting and draining this adapter's calls and streams before its dependencies are released.
   */
  registerAdapter(adapter: C.CodeNoteAdapter, connectionId: string = 'default'): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.adapters.has(connectionId))
        throw new HarnessError(
          'A CodeNote protocol adapter is already registered for this connection.',
          'codenote/duplicate-adapter',
        )
      const entry: AdapterEntry = { adapter, lifetime: new AbortController(), active: new Set() }
      this.adapters.set(connectionId, entry)
      return async () => {
        if (this.adapters.get(connectionId) === entry) this.adapters.delete(connectionId)
        entry.lifetime.abort()
        await Promise.allSettled(entry.active)
      }
    }, 'codenote: official protocol adapter')
  }

  /**
   * Read the selected connection's project-operation protocol guarantees.
   * @param connectionId - User-configured connection alias.
   * @returns installed guarantees, or a visible reason project submission is disabled.
   */
  @Remote
  async capabilities(connectionId: string): Promise<C.CodeNoteCapabilities> {
    const entry = this.adapters.get(connectionId)
    if (!entry) return blocked()
    return this.request(async (signal) => {
      const caps = await this.callEntry(entry, signal, combined => entry.adapter.capabilities(combined))
      if (this.adapters.get(connectionId) !== entry) return blocked()
      return this.compatible(caps)
        ? caps
        : { ...caps, ready: false, blockedReason: caps.blockedReason ?? 'protocol-incompatible' }
    })
  }

  /**
   * Discover and list existing local MCP tools without invoking a project or Space tool.
   * @param descriptorPath - Explicitly selected descriptor path; null selects the configured path.
   * @returns token-free transport metadata; a live endpoint alone never authorizes project submission.
   */
  @Remote
  probeTools(descriptorPath: string | null): Promise<C.CodeNoteProbe> {
    return this.request(async (signal) => {
      const empty: C.CodeNoteProbe = {
        status: 'unconfigured',
        serverName: null,
        serverVersion: null,
        tools: [],
        protocolReady: false,
      }
      descriptorPath ??= this.config.descriptorPath
      if (!descriptorPath) return empty
      if (!isAbsolute(descriptorPath))
        throw new HarnessError('CodeNote descriptor path must be absolute.', 'codenote/configuration')
      const client = new Client(
        { name: 'true-north-codenote', version: '1.0.0' },
        { capabilities: {}, versionNegotiation: { mode: 'auto' } },
      )
      const close = (): void => {
        void client.close().catch(() => undefined)
      }
      signal.addEventListener('abort', close, { once: true })
      try {
        // Open without following symlinks and validate the opened file descriptor to prevent TOCTOU swaps.
        const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0)
        const handle = await open(descriptorPath, flags)
        let raw: string
        try {
          const info = await handle.stat()
          if (
            info.size > this.config.maxDescriptorBytes ||
            !info.isFile() ||
            (process.platform !== 'win32' && (info.mode & 0o077) !== 0)
          )
            throw new Error('CodeNote descriptor must be a private regular file within the configured limit.')
          raw = await handle.readFile({ encoding: 'utf8' })
        } finally {
          await handle.close()
        }
        if (Buffer.byteLength(raw) > this.config.maxDescriptorBytes)
          throw new Error('CodeNote descriptor exceeds the configured complete-input byte limit.')
        const descriptor = descriptorSchema.parse(JSON.parse(raw))
        process.kill(descriptor.pid, 0)
        signal.throwIfAborted()
        const transport = new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${String(descriptor.port)}/mcp/desktop`),
          { requestInit: { headers: { Authorization: `Bearer ${descriptor.token}` } } },
        )
        await client.connect(transport)
        const tools: string[] = []
        let cursor: string | undefined
        for (let page = 0; page < this.config.maxToolPages; page++) {
          const listed = await client.listTools(cursor === undefined ? {} : { cursor }, { signal })
          if (tools.length + listed.tools.length > this.config.maxToolNames)
            throw new Error('CodeNote tool listing exceeded the configured complete-list limit.')
          tools.push(...listed.tools.map(tool => tool.name))
          cursor = listed.nextCursor
          if (cursor === undefined) break
        }
        if (cursor !== undefined) throw new Error('CodeNote tool listing exceeded its configured page limit.')
        const server = client.getServerVersion()
        return {
          status: 'connected',
          serverName: server?.name ?? null,
          serverVersion: server?.version ?? null,
          tools,
          protocolReady: false,
        }
      } catch (_error) {
        // A descriptor may contain a secret URL or token; discovery reports only its availability.
        return { ...empty, status: 'unavailable' }
      } finally {
        signal.removeEventListener('abort', close)
        await client.close()
      }
    })
  }

  /**
   * Submit project work to its exclusive CodeNote owner.
   * @param input - Original immutable request.
   * @param connectionId - User-configured connection alias.
   * @returns a durably accepted CodeNote operation; never submits directly to T3.
   */
  submitProjectTask(input: C.CodeNoteProjectTask, connectionId: string = 'default'): Promise<C.CodeNoteOperation> {
    return this.withAdapter(connectionId, (adapter, signal) => adapter.submitProjectTask(input, signal))
  }
  /**
   * Read authoritative project progress.
   * @param id - CodeNote operation identity.
   * @param connectionId - User-configured connection alias.
   * @returns current project progress.
   */
  getOperation(id: C.CodeNoteOperationId, connectionId: string = 'default'): Promise<C.CodeNoteOperation> {
    return this.withAdapter(connectionId, (adapter, signal) => adapter.getOperation(id, signal))
  }
  /**
   * Request cancellation with an explicit execution-interruption choice.
   * @param input - Cancellation scope and immutable request identity.
   * @param connectionId - User-configured connection alias.
   * @returns durable cancellation acceptance.
   */
  cancelOperation(input: C.CodeNoteCancelRequest, connectionId: string = 'default'): Promise<C.CodeNoteOperation> {
    return this.withAdapter(connectionId, (adapter, signal) => adapter.cancelOperation(input, signal))
  }
  /**
   * Resume observation from the caller's committed position.
   * @param cursor - Last durably committed cursor.
   * @param signal - Subscription lifetime; abortion does not cancel the operation.
   * @param connectionId - User-configured connection alias.
   * @returns authoritative project changes.
   */
  async *watchOperations(
    cursor: C.CodeNoteCursor | null,
    signal: AbortSignal,
    connectionId: string = 'default',
  ): AsyncIterable<C.CodeNoteChange> {
    const entry = await this.readyAdapter(connectionId)
    const combined = AbortSignal.any([signal, this.lifetime.signal, entry.lifetime.signal])
    const source = entry.adapter.watchOperations(cursor, combined)[Symbol.asyncIterator]()
    const settled = Promise.withResolvers<void>()
    entry.active.add(settled.promise)
    this.active.add(settled.promise)
    let closing: Promise<void> | undefined
    const close = (): Promise<void> =>
      (closing ??= (async () => {
        try {
          await source.return?.()
        } finally {
          combined.removeEventListener('abort', aborted)
          settled.resolve()
          entry.active.delete(settled.promise)
          this.active.delete(settled.promise)
        }
      })())
    const aborted = (): void => {
      void close().catch((error: unknown) => {
        this.ctx.logger.warn('CodeNote observation cleanup failed.', error)
      })
    }
    const ended = (): boolean => combined.aborted
    combined.addEventListener('abort', aborted, { once: true })
    if (combined.aborted) aborted()
    try {
      while (!ended()) {
        const next = await source.next()
        if (next.done) return
        if (ended() || this.adapters.get(connectionId) !== entry) return
        yield next.value
      }
    } finally {
      await close()
    }
  }

  private compatible(caps: C.CodeNoteCapabilities): boolean {
    return caps.ready && caps.protocolVersion === 1 && caps.durableRequestIds && caps.durableCursor
  }
  private async readyAdapter(connectionId: string): Promise<AdapterEntry> {
    const entry = this.adapters.get(connectionId)
    if (!entry || !(await this.capabilities(connectionId)).ready || this.adapters.get(connectionId) !== entry)
      throw new HarnessError(
        'CodeNote project operations require a published compatible protocol with durable request identities and cursors.',
        'codenote/protocol-unavailable',
      )
    return entry
  }
  private withAdapter<R>(
    connectionId: string,
    work: (adapter: C.CodeNoteAdapter, signal: AbortSignal) => Promise<R>,
  ): Promise<R> {
    return this.request(async (signal) => {
      const entry = await this.readyAdapter(connectionId)
      return this.callEntry(entry, signal, combined => work(entry.adapter, combined))
    })
  }
  private callEntry<R>(
    entry: AdapterEntry,
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<R>,
  ): Promise<R> {
    const combined = AbortSignal.any([signal, entry.lifetime.signal])
    combined.throwIfAborted()
    const result = work(combined)
    entry.active.add(result)
    void result.finally(() => entry.active.delete(result)).catch(() => undefined)
    return result
  }
  private request<R>(work: (signal: AbortSignal) => Promise<R>): Promise<R> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new HarnessError('The CodeNote connection is stopping.', 'codenote/closed'))
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.config.requestTimeoutMs)])
    const result = work(signal)
    this.active.add(result)
    void result.finally(() => this.active.delete(result)).catch(() => undefined)
    return result
  }
}
export default TrueNorthCodeNote
