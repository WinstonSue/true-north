/** Authenticated event admission and question-scoped business answers on the existing Web server. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Config, TrueNorthAutomation } from './index.ts'
import type * as T from './types.ts'
import { AutomationError } from './error.ts'

const jsonFields = z.record(z.string(), z.json())
const ingestSchema = z.object({ id: z.string().min(1), type: z.string().min(1),
  matterKey: z.string().min(1), payload: jsonFields }).strict()
function equals(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
function signature(secret: string, id: string, revision: number, expires: number): string {
  return createHmac('sha256', secret).update(JSON.stringify([id, revision, expires])).digest('base64url')
}
async function body(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request) {
    let buffer: Uint8Array
    if (Buffer.isBuffer(chunk)) buffer = Uint8Array.from(chunk)
    else if (typeof chunk === 'string') buffer = Buffer.from(chunk)
    else throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The request body contains unsupported data.')
    size += buffer.byteLength
    if (size > maxBytes) throw new AutomationError('AUTOMATION_INVALID_INPUT', 'The request body exceeds the configured limit.')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}
function respond(response: ServerResponse, status: number, value: object): void {
  if (response.destroyed || response.writableEnded) return
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(value))
}
function html(value: string): string { return value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char) }

/**
 * Register authenticated admission and expiring, question-scoped answer forms.
 * @param ctx - Host credentials and existing WebServer owner.
 * @param automation - Persistent admission and answers.
 * @param config - Opt-in route configuration.
 */
export function registerAutomationHttp(ctx: Context, automation: TrueNorthAutomation, config: Config): void {
  if (!config.ingressPath && !config.publicUrl) return
  if (!config.ingressSecretRef || (config.ingressPath && (!config.ingressPath.startsWith('/') || config.ingressPath === '/' || /[?#]/u.test(config.ingressPath))))
    throw new AutomationError('AUTOMATION_CONFIGURATION', 'Configure an exact ingress path and a credential reference before enabling HTTP automation.')
  const publicUrl = config.publicUrl ? new URL(config.publicUrl) : null
  if (publicUrl && (publicUrl.protocol !== 'https:' && !(publicUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname))))
    throw new AutomationError('AUTOMATION_CONFIGURATION', 'Business answer links require HTTPS or a loopback test URL.')
  ctx.inject(['webServer', 'credentials'], (scope) => {
    const lifetime = new AbortController()
    const requests = new Set<IncomingMessage>(), active = new Set<Promise<void>>()
    const owned = (handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>) => (
      request: IncomingMessage, response: ServerResponse,
    ): Promise<void> => {
      if (lifetime.signal.aborted) { respond(response, 503, { error: 'automation_stopping' }); return Promise.resolve() }
      requests.add(request)
      const task = handler(request, response)
      active.add(task)
      const release = (): void => { requests.delete(request); active.delete(task) }
      void task.then(release, release)
      return task
    }
    scope.effect(() => async () => {
      lifetime.abort()
      for (const request of requests) request.destroy()
      await Promise.allSettled([...active])
    }, 'automation: stop and drain admitted HTTP requests')
    const secret = async (): Promise<string> => {
      const value = await scope.credentials.resolve(credentialRef(config.ingressSecretRef))
      if (!value) throw new AutomationError('AUTOMATION_CONFIGURATION', 'The HTTP automation credential is unavailable.')
      return value.value
    }
    if (config.ingressPath) scope.effect(() => scope.webServer.register({ kind: 'exact', path: config.ingressPath,
      handler: owned(async (request, response) => {
        try {
          if (request.method !== 'POST') { respond(response, 405, { error: 'method_not_allowed' }); return }
          if (!equals(request.headers.authorization ?? '', `Bearer ${await secret()}`)) { respond(response, 401, { error: 'unauthorized' }); return }
          const input = ingestSchema.parse(JSON.parse(await body(request, config.maxInputBytes)))
          lifetime.signal.throwIfAborted()
          const accepted = await automation.ingest({ ...input, source: config.ingressSource })
          respond(response, 202, { eventId: accepted.event.eventId, operations: accepted.operations.map(value => ({ id: value.id, reference: `tn://automation/operations/${value.id}` })) })
        } catch (error) {
          const unavailable = error instanceof AutomationError && ['AUTOMATION_STORAGE', 'AUTOMATION_RESULT_UNKNOWN'].includes(error.code)
          respond(response, unavailable ? 503 : 400, { error: error instanceof AutomationError ? error.code : 'invalid_request' })
        }
      }),
    }), 'automation: authenticated durable event ingress')
    if (!publicUrl) return
    const path = `${publicUrl.pathname.replace(/\/$/u, '')}/automation/answer`
    scope.effect(() => automation.registerReplyLink(async (question) => {
      const expires = Date.parse(question.createdAt) + config.replyLifetimeMs
      const link = new URL(path, publicUrl)
      link.searchParams.set('question', question.id)
      link.searchParams.set('revision', String(question.revision))
      link.searchParams.set('expires', String(expires))
      link.searchParams.set('token', signature(await secret(), question.id, question.revision, expires))
      return link.href
    }), 'automation: question-scoped expiring answer links')
    scope.effect(() => scope.webServer.register({ kind: 'exact', path, handler: owned(async (request, response) => {
      try {
        const url = new URL(request.url ?? '', publicUrl)
        const id = url.searchParams.get('question') ?? ''
        const revision = Number(url.searchParams.get('revision')), expires = Number(url.searchParams.get('expires'))
        if (!id || !Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(expires) || expires < Date.now()
          || !equals(url.searchParams.get('token') ?? '', signature(await secret(), id, revision, expires))) {
          respond(response, 403, { error: 'answer_link_expired_or_invalid' }); return
        }
        const question = await automation.question(brandString<T.AutomationQuestionId>(id))
        if (!question) { respond(response, 409, { error: 'question_closed_or_replaced' }); return }
        if (request.method === 'GET') {
          if (question.status !== 'open' || question.revision !== revision) { respond(response, 409, { error: 'question_closed_or_replaced' }); return }
          const zh = request.headers['accept-language']?.startsWith('zh') ?? false
          const label = zh ? '提交业务答复' : 'Submit business answer'
          response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" })
          response.end(`<!doctype html><html lang="${zh ? 'zh' : 'en'}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${html(label)}</title><h1>${html(question.prompt)}</h1><form method="post">${question.choices.length
            ? question.choices.map(choice => `<p><label><input type="radio" name="answer" value="${html(choice)}" required>${html(choice)}</label></p>`).join('')
            : '<textarea name="answer" required></textarea>'}<button type="submit">${html(label)}</button></form></html>`)
          return
        }
        if (request.method !== 'POST') { respond(response, 405, { error: 'method_not_allowed' }); return }
        const form = new URLSearchParams(await body(request, config.maxInputBytes))
        lifetime.signal.throwIfAborted()
        const answer = form.get('answer') ?? ''
        const result = await automation.answer({ requestId: brandString<T.AutomationRequestId>(`link:${id}:${revision}`), questionId: question.id, revision, answer })
        respond(response, 200, { operationId: result.id, status: result.status })
      } catch (error) { respond(response, error instanceof AutomationError && error.code === 'AUTOMATION_REQUEST_CONFLICT' ? 409
        : error instanceof AutomationError && ['AUTOMATION_STORAGE', 'AUTOMATION_RESULT_UNKNOWN', 'AUTOMATION_CLOSED'].includes(error.code) ? 503 : 400,
      { error: error instanceof AutomationError ? error.code : 'invalid_request' }) }
    }) }), 'automation: scoped business answer form')
  })
}
