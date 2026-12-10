/** Validate foreign native capture results before retaining any review state. */
import { z } from 'zod'
import type { LibraryBrowserCapture, LibraryCaptureLimits } from '../types.ts'
const documentSchema = z.object({
  schemaVersion: z.literal('1.0'), url: z.url(), ruleId: z.enum(['zhihu-question', 'zhihu-daily', 'generic']),
  title: z.string().nullable(), author: z.string().nullable(), publishedTime: z.string().nullable(),
  contentMarkdown: z.string().nullable(), images: z.array(z.url()),
  status: z.enum(['ok', 'blocked', 'empty', 'partial']), reasonCode: z.enum(['login_required', 'risk_blocked']).nullable(),
}).strict()
const schema: z.ZodType<LibraryBrowserCapture> = z.object({
  document: documentSchema,
  assets: z.array(z.object({ url: z.url(), mimeType: z.string(), base64: z.string() }).strict()),
  failures: z.array(z.object({ url: z.string(), reason: z.enum([
    'unsupported-url', 'cross-origin', 'redirect', 'http', 'mime', 'invalid-image', 'byte-limit', 'count-limit', 'network',
  ]) }).strict()), totalBytes: z.number().int().nonnegative(),
}).strict()
/**
 * Decode a complete bounded native reply; an invalid reply never becomes a save request.
 * @param value - JSON returned by the fixed Library reader.
 * @param limits - Current authoritative Library limits.
 * @returns the validated detached capture, or null for invalid or oversized data.
 */
export function decodeCapture(value: unknown, limits: LibraryCaptureLimits): LibraryBrowserCapture | null {
  const parsed = schema.safeParse(value)
  if (!parsed.success || parsed.data.assets.length > limits.maxCaptureAssets || parsed.data.totalBytes > limits.maxCaptureBytes) return null
  if (parsed.data.assets.some(asset => !parsed.data.document.images.includes(asset.url))) return null
  return parsed.data
}
