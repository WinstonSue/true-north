/** Business references persist with the user message and reopen the exact recorded address. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerCandidate, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type { WorkflowResourceKindId } from '@deepseek-ai/dsh-true-north-workflow/types'
import { parseTrueNorthEntity } from './navigation.ts'
import css from './BusinessReferences.module.css'

const SOURCE = 'true-north-business'
const LIMIT = 12
const DELAY_MS = 120
const kinds = [
  { namespace: 'growth', kind: 'goal', collection: 'goals', label: 'reference.goals' },
  { namespace: 'growth', kind: 'task', collection: 'tasks', label: 'reference.tasks' },
  { namespace: 'travel', kind: 'trip', collection: 'trips', label: 'reference.trips' },
] as const

interface BusinessReference {
  readonly label: string
  readonly uri: string
}

function waitForQuery(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, DELAY_MS)
    signal.addEventListener('abort', finish, { once: true })
  })
}

function limitCandidates(groups: readonly InputTriggerCandidate[][]): InputTriggerCandidate[] {
  const quota = groups.map(() => 0)
  let remaining = LIMIT
  for (let rank = 0; remaining > 0 && groups.some(group => rank < group.length); rank++) {
    for (const [index, group] of groups.entries()) {
      if (remaining === 0) break
      if (rank < group.length) {
        quota[index] = rank + 1
        remaining--
      }
    }
  }
  return groups.flatMap((group, index) => group.slice(0, quota[index]))
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    'true-north-business': BusinessReference
  }
}

function encodeId(id: string): string {
  return encodeURIComponent(id).replace(/[!'()*]/gu, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
}

function makeReference(label: string, uri: string): string {
  const escaped = label.replace(/[\x00-\x1f\x7f]+/gu, ' ').replace(/[\\[\]]/gu, '\\$&')
  return `@[${escaped}](${uri})`
}

/** Recognize authored business references without depending on the live catalog.
 * The explicit spelling takes precedence over generic file and Session references.
 */
export const businessReferenceRule: UserTextRule<typeof SOURCE> = {
  id: SOURCE,
  order: 9,
  match(text, from) {
    const token = /@\[((?:\\[\\[\]]|[^\\\[\]\n\r])+)\]\((tn:\/\/[a-z-]+\/[a-z-]+\/[A-Za-z\d%_.~-]+)\)/gu
    token.lastIndex = from
    for (let match = token.exec(text); match !== null; match = token.exec(text)) {
      const [, escaped, uri] = match
      const target = uri && parseTrueNorthEntity(uri)
      if (!escaped || !uri || !target ||
        !kinds.some(kind => kind.namespace === target.namespace && kind.collection === target.collection)) continue
      if (uri !== `tn://${target.namespace}/${target.collection}/${encodeId(target.id)}`) continue
      return {
        id: SOURCE,
        start: match.index,
        end: token.lastIndex,
        data: { label: escaped.replace(/\\([\\[\]])/gu, '$1'), uri },
      }
    }
    return undefined
  },
}

function decodeReference(ref: string): BusinessReference | undefined {
  const match = businessReferenceRule.match(ref, 0, { read: () => undefined })
  return match?.id === SOURCE && match.start === 0 && match.end === ref.length ? match.data : undefined
}

interface RendererActions {
  readonly open: (uri: string) => void
}

function BusinessReferenceChip({ node, raw, interactive, open }: UserTextNodeProps<typeof SOURCE> & InjectFace<RendererActions>) {
  const label = '@' + node.data.label
  return interactive
    ? <button type="button" className={css.reference} title={raw} onClick={(event) => {
      if (event.detail > 1 || (event.detail !== 0 && event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false)) return
      open(node.data.uri)
    }}>{label}</button>
    : <span className={css.reference} title={raw}>{label}</span>
}

/** Register the native composer source and the corresponding durable user-text renderer.
 * @param ctx - Product client scope with input, conversation and business resource search.
 * @param open - User-activated workbench navigation for the recorded URI.
 */
export function registerBusinessReferences(ctx: Context, open: RendererActions['open']): void {
  const t = ctx.locale.bind('trueNorth')
  const lifetime = new AbortController()
  const source: InputTriggerSource = {
    trigger: '@',
    name: SOURCE,
    showGroupTitle: false,
    async candidates(_session, { query, drilled, quoted, signal }) {
      if (drilled || quoted) return []
      const request = AbortSignal.any([signal, lifetime.signal])
      request.throwIfAborted()
      if (query) await waitForQuery(request)
      request.throwIfAborted()
      const groups = await Promise.all(kinds.map(async (kind): Promise<InputTriggerCandidate[]> => {
        try {
          const result = await ctx.remote.trueNorthWorkflow.searchResources(
            brandString<WorkflowResourceKindId>(`${kind.namespace}.${kind.kind}`), query, 0,
          )
          request.throwIfAborted()
          if (!result.ok) {
            ctx.logger.warn('True North reference search failed', result.error)
            return []
          }
          return result.value.items.flatMap((record) => {
            const uri = `tn://${kind.namespace}/${kind.collection}/${encodeId(record.owner.id)}`
            const label = record.title.trim()
            if (!label || !parseTrueNorthEntity(uri)) return []
            return [{ name: label, section: t(kind.label), value: makeReference(label, uri) }]
          })
        } catch (error) {
          request.throwIfAborted()
          ctx.logger.warn('True North reference search failed', error)
          return []
        }
      }))
      return limitCandidates(groups)
    },
    onPick({ candidate }) {
      const ref = candidate.value
      const record = ref && decodeReference(ref)
      if (!ref || !record) return undefined
      return { insert: { source: SOURCE, ref, label: record.label, clipboardText: ref } }
    },
    openReference(_session, { ref }) {
      const record = decodeReference(ref)
      if (!record) return false
      open(record.uri)
      return true
    },
    codec: {
      clipboardText: ref => ref,
      serialize(ref, signal) {
        if (signal.aborted) return Promise.reject(new DOMException('Business reference serialization aborted', 'AbortError'))
        if (!decodeReference(ref)) return Promise.reject(new Error('Invalid True North reference'))
        return Promise.resolve(ref)
      },
    },
  }
  ctx.effect(function* () {
    yield ctx.inputTriggers.registerSource(source)
    yield ctx.uiConversation.userText.register(businessReferenceRule)
    yield () => { lifetime.abort() }
  }, 'true-north: business references')
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node', key: SOURCE, priority: 100,
    inject: (): RendererActions => ({ open }),
  }, BusinessReferenceChip))
}
