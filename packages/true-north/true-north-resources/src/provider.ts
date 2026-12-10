/** Bounded MCP resource responses and drainable optional domain readers. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { McpResourceRequest } from '@deepseek-ai/dsh-mcp-resources'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import type { Config } from './index.ts'
import type { ResourceAdapter, ResourceDomain } from './types.ts'

/** Fixed identity used by native MCP resource tools and conflict-preset policy. */
export const RESOURCE_SERVER = 'true-north'

const domains: readonly ResourceDomain[] = ['growth', 'expense', 'inventory', 'library', 'travel']
const cursorSchema = z
  .object({
    version: z.literal(1),
    method: z.enum(['resources/list', 'resources/templates/list']),
    offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })
  .strict()
const uriPattern = /^tn:\/\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)$/u

/** Resource absence, provider lifetime and response-size failures stay distinct in Session results. */
export class TrueNorthResourceError extends HarnessError {
  /**
   * @param code - Stable failure class for the resource caller.
   * @param message - Bounded explanation without user-authored record content.
   * @param options - Underlying domain failure when one was converted.
   */
  constructor(
    code: 'RESOURCE_NOT_FOUND' | 'RESOURCE_PROVIDER_UNAVAILABLE' | 'RESOURCE_OUTPUT_TOO_LARGE' | 'RESOURCE_READ_FAILED',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, code, options)
  }
}

interface DomainLease {
  adapter: ResourceAdapter
  lifetime: AbortController
  active: Set<Promise<unknown>>
}

/** One local resource server; optional domain generations own and drain their admitted reads. */
export class TrueNorthResourceProvider {
  private readonly entries = new Map<ResourceDomain, DomainLease>()
  private readonly lifetime = new AbortController()

  /** @param config - Complete-response and per-page admission limits. */
  constructor(private readonly config: Config) {}

  /**
   * Attach one current domain service generation.
   * @param domain - Original business namespace.
   * @param adapter - Code-owned current reader and URI templates.
   * @returns an asynchronous disposer that aborts and drains reads before releasing the service.
   */
  attach(domain: ResourceDomain, adapter: ResourceAdapter): () => Promise<void> {
    this.lifetime.signal.throwIfAborted()
    if (this.entries.has(domain)) throw new Error('A True North resource domain is already registered')
    const lease: DomainLease = { adapter, lifetime: new AbortController(), active: new Set() }
    this.entries.set(domain, lease)
    return async () => {
      if (this.entries.get(domain) === lease) this.entries.delete(domain)
      lease.lifetime.abort(
        new TrueNorthResourceError(
          'RESOURCE_PROVIDER_UNAVAILABLE',
          'The resource domain was removed during this read. Restore its plugin and retry.',
        ),
      )
      await Promise.allSettled([...lease.active])
    }
  }

  /**
   * Serve one original MCP resource operation without executing a business command.
   * @param request - Validated native MCP operation and opaque continuation cursor.
   * @param signal - Cancellation owned by the calling native tool.
   * @returns complete bounded JSON; missing records and unavailable providers throw distinct errors.
   */
  async request(request: McpResourceRequest, signal: AbortSignal): Promise<JsonValue> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    combined.throwIfAborted()
    if (request.method === 'resources/read') {
      if (Buffer.byteLength(request.uri, 'utf8') > this.config.maxOutputBytes)
        throw new ToolArgsError(['The resource URI exceeds the response budget. Choose a discovered URI.'])
      const match = uriPattern.exec(request.uri)
      const domain = domains.find(value => value === match?.[1])
      if (!match || !domain) throw new ToolArgsError(['Choose an original True North resource URI.'])
      const lease = this.entries.get(domain)
      if (!lease)
        throw new TrueNorthResourceError(
          'RESOURCE_PROVIDER_UNAVAILABLE',
          'The resource domain is unavailable. Restore its plugin and retry.',
        )
      if (!lease.adapter.templates.some(value => request.uri.startsWith(value.uriTemplate.slice(0, -4))))
        throw new ToolArgsError(['This resource collection does not belong to the selected domain.'])
      const records = await this.read(lease, combined)
      const record = records.find(value => value.uri === request.uri)
      if (!record)
        throw new TrueNorthResourceError(
          'RESOURCE_NOT_FOUND',
          'The current resource no longer exists. Refresh its resource list.',
        )
      const value = { contents: [{ uri: record.uri, mimeType: 'application/json', text: record.text }] }
      if (!this.fits(value))
        throw new TrueNorthResourceError(
          'RESOURCE_OUTPUT_TOO_LARGE',
          'The complete resource exceeds the response budget. Review it on its domain page.',
        )
      return value
    }
    const offset = this.offset(request),
      leases = [...this.entries.entries()]
    const reads =
      request.method === 'resources/list'
        ? await Promise.allSettled(leases.map(([, lease]) => this.read(lease, combined)))
        : []
    const records = []
    for (const read of reads) {
      if (read.status === 'rejected') throw read.reason
      records.push(...read.value)
    }
    const values =
      request.method === 'resources/templates/list'
        ? leases.flatMap(([, lease]) => lease.adapter.templates.map(value => ({ ...value })))
        : records.map(({ uri, name }) => ({ uri, name, mimeType: 'application/json' }))
    combined.throwIfAborted()
    values.sort((a, b) => {
      const left = 'uri' in a ? a.uri : a.uriTemplate,
        right = 'uri' in b ? b.uri : b.uriTemplate
      return left < right ? -1 : left > right ? 1 : 0
    })
    const unavailableDomains = domains.filter(domain => !this.entries.has(domain))
    const key = request.method === 'resources/list' ? 'resources' : 'resourceTemplates'
    const items: JsonValue[] = [],
      omitted: JsonValue[] = []
    let next = Math.min(offset, values.length)
    const response = (): JsonValue => ({
      [key]: items,
      omitted,
      unavailableDomains,
      ...(next < values.length
        ? {
          nextCursor: Buffer.from(JSON.stringify({ version: 1, method: request.method, offset: next })).toString(
            'base64url',
          ),
        }
        : {}),
    })
    for (const value of values.slice(offset, offset + this.config.pageSize)) {
      items.push(value)
      next++
      if (this.fits(response())) continue
      items.pop()
      next--
      if (items.length || omitted.length) break
      next++
      const uri = 'uri' in value ? value.uri : value.uriTemplate
      omitted.push({ index: next - 1, uri, reason: 'outputBudget' })
      if (!this.fits(response())) omitted[0] = { index: next - 1, reason: 'outputBudget' }
    }
    const result = response()
    if (!this.fits(result))
      throw new TrueNorthResourceError(
        'RESOURCE_OUTPUT_TOO_LARGE',
        'The resource discovery response exceeds the configured budget.',
      )
    return result
  }

  /**
   * Stop admission, abort all domain generations and await their accepted database reads.
   * @returns settlement before the caller releases MCP registration or domain dependencies.
   */
  async close(): Promise<void> {
    this.lifetime.abort(
      new TrueNorthResourceError(
        'RESOURCE_PROVIDER_UNAVAILABLE',
        'The resource server is stopping. Restore its plugin and retry.',
      ),
    )
    const entries = [...this.entries.values()]
    this.entries.clear()
    for (const entry of entries) entry.lifetime.abort(this.lifetime.signal.reason)
    await Promise.allSettled(entries.flatMap(entry => [...entry.active]))
  }

  private fits(value: JsonValue): boolean {
    return (
      Buffer.byteLength(`MCP server: ${RESOURCE_SERVER}\n${JSON.stringify(value)}`, 'utf8') <=
      this.config.maxOutputBytes
    )
  }
  private offset(request: Exclude<McpResourceRequest, { method: 'resources/read' }>): number {
    if (request.cursor === undefined) return 0
    if (request.cursor.length > this.config.maxOutputBytes || !/^[\w-]+$/u.test(request.cursor))
      throw new ToolArgsError(['The resource continuation cursor is invalid. Restart discovery.'])
    let decoded: unknown
    try {
      decoded = JSON.parse(Buffer.from(request.cursor, 'base64url').toString('utf8'))
    } catch (error) {
      const failure = new ToolArgsError(['The resource continuation cursor is invalid. Restart discovery.'])
      failure.cause = error
      throw failure
    }
    const parsed = cursorSchema.safeParse(decoded)
    if (!parsed.success || parsed.data.method !== request.method)
      throw new ToolArgsError([
        'The resource continuation cursor belongs to another discovery operation. Restart discovery.',
      ])
    return parsed.data.offset
  }
  private async read(lease: DomainLease, signal: AbortSignal) {
    const combined = AbortSignal.any([signal, lease.lifetime.signal])
    combined.throwIfAborted()
    const operation = Promise.resolve().then(() => {
      combined.throwIfAborted()
      return lease.adapter.read(combined)
    })
    lease.active.add(operation)
    try {
      const result = await operation
      combined.throwIfAborted()
      return result
    } catch (error) {
      if (combined.aborted || error instanceof HarnessError) throw error
      throw new TrueNorthResourceError(
        'RESOURCE_READ_FAILED',
        'The domain resource read failed. Restore the domain before continuing.',
        { cause: error },
      )
    } finally {
      lease.active.delete(operation)
    }
  }
}
