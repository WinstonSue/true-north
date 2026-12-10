/** Read-only records supplied by the five original business resource owners. */

/** Domain names remain business-owned rather than part of the generic MCP runtime. */
export type ResourceDomain = 'growth' | 'expense' | 'inventory' | 'library' | 'travel'

/** One complete JSON resource with its discovery label. */
export interface ResourceRecord {
  uri: string
  name: string
  text: string
}

/** A discoverable original resource collection. */
export interface ResourceTemplate {
  uriTemplate: string
  name: string
  mimeType: 'application/json'
}

/** A current domain snapshot; its owner retains the database and cancellation lifetime. */
export interface ResourceAdapter {
  templates: readonly ResourceTemplate[]
  read: (signal: AbortSignal) => Promise<ResourceRecord[]>
}
