/** Private Host-to-Electron notification envelopes contain summaries and native entity targets only. */
import { z } from 'zod'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'

/** Correlation identity for one admitted native notification request. */
export type DesktopNotificationId = Branded<'DesktopBusinessNotificationId'>
/** Summary supplied by the durable notification provider. */
export interface DesktopNotificationRequest {
  type: 'business-notification'
  id: DesktopNotificationId
  title: string
  body: string
  target: string | null
}
/** Stop an unconfirmed native request while retaining its unknown durable outcome. */
export interface DesktopNotificationCancel { type: 'business-notification-cancel'; id: DesktopNotificationId }
/** A native show event confirms delivery; transport loss remains unknown. */
export type DesktopNotificationResult = { type: 'business-notification-result'; id: DesktopNotificationId } & (
  | { status: 'sent'; messageId: string }
  | { status: 'failed' | 'unknown'; reason: string }
)
/** Origin-scoped preload navigation; it grants no business write capability. */
export interface DesktopNotificationNavigation {
  /**
   * Read the latest click before admitting native view navigation.
   * @returns and consumes the latest user-clicked native entity target.
   */
  takeTarget(): Promise<string | null>
  /**
   * Observe native clicks without granting business write authority.
   * @param listener - Wake-up notification; read the retained target separately.
   * @returns listener removal.
   */
  subscribe(listener: () => void): () => void
}

const idSchema = z.uuid().transform(brandString<DesktopNotificationId>)
const cancelSchema = z.object({ type: z.literal('business-notification-cancel'), id: idSchema }).strict()
const targetSchema = z.string().max(4096).refine((value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'tn:' && !url.username && !url.password && !url.port && !url.search && !url.hash
      && /^\/[a-z][a-z0-9-]*\/[^/]+$/u.test(url.pathname)
  } catch (_error) { return false }
}).nullable()
const requestSchema = z.object({ type: z.literal('business-notification'), id: idSchema, title: z.string().min(1).max(4096), body: z.string().max(65536), target: targetSchema }).strict()
const resultSchema = z.discriminatedUnion('status', [
  z.object({ type: z.literal('business-notification-result'), id: idSchema, status: z.literal('sent'), messageId: z.string().min(1) }).strict(),
  z.object({ type: z.literal('business-notification-result'), id: idSchema, status: z.enum(['failed', 'unknown']), reason: z.string().min(1).max(1024) }).strict(),
])

/**
 * Validate a child-process notification before Electron creates a native object.
 * @param value - Untrusted IPC input.
 * @returns a bounded request or absence for an invalid envelope.
 */
export function parseDesktopNotificationRequest(value: unknown): DesktopNotificationRequest | undefined {
  const parsed = requestSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
/**
 * Validate the main-process outcome before settling a durable send.
 * @param value - Untrusted IPC response.
 * @returns a correlated outcome or absence for an invalid envelope.
 */
export function parseDesktopNotificationResult(value: unknown): DesktopNotificationResult | undefined {
  const parsed = resultSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
/**
 * Validate provider cancellation before closing a main-process notification.
 * @param value - Untrusted IPC cancellation.
 * @returns a correlated cancellation or absence.
 */
export function parseDesktopNotificationCancel(value: unknown): DesktopNotificationCancel | undefined {
  const parsed = cancelSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
