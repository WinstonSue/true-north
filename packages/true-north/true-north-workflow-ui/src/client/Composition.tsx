/** Human review of one-off queues; saving intent and authorizing execution are separate actions. */
import { useState } from 'react'
import clsx from 'clsx'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { Button, Checkbox, Input, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions } from './types.ts'
import type { WorkflowStoreProps } from './store.ts'
import type { WorkflowLocaleKey } from './locales.ts'
import { Inputs } from './Fields.tsx'
import css from './Workflow.module.css'

type Props = Pick<PropsRuntime<'main'>, 'useResource'> &
  PropsLocale<'trueNorthWorkflow'> &
  InjectFace<WorkflowActions> &
  WorkflowStoreProps

function Source(props: Pick<Props, 'useResource' | 't'> & { node: W.WorkflowCompositionNode; generation: string }) {
  const [retry, setRetry] = useState(0)
  const query = new URLSearchParams({ ...props.node.workspace, generation: props.generation, retry: String(retry) })
  const result = props.useResource<'true-north-workflow-source'>(
    `dsh-resource://true-north-workflow-source/value?${query}`,
  )
  const value = result.value
  return (
    <article className={css.card}>
      <h2>{value?.title ?? props.node.key}</h2>
      <p className={css.technical}>{props.node.key}</p>
      {value && <Tag>{props.t(`sourcePhase.${value.phase}`)}</Tag>}
      {result.failure ? (
        <p role="alert" className={css.notice}>
          {props.t('source.unavailable')}
        </p>
      ) : value === null ? (
        <p role="alert" className={css.notice}>
          {props.t('source.missing')}
        </p>
      ) : value === undefined ? (
        <p role="status">{props.t('loading')}</p>
      ) : null}
      {value && (
        <details>
          <summary>{props.t('inputs')}</summary>
          <pre className={css.json}>{JSON.stringify(value.input, null, 2)}</pre>
        </details>
      )}
      {value?.receipt && (
        <details>
          <summary>{props.t('outputs')}</summary>
          <pre className={css.json}>{JSON.stringify(value.receipt, null, 2)}</pre>
        </details>
      )}
      <Button
        onClick={() => {
          setRetry(value => value + 1)
        }}
      >
        {props.t('refresh')}
      </Button>
    </article>
  )
}

/**
 * Review saved source references, command order, fixed input and binding recipes before activation.
 * @param props - Current committed draft, retained local review and explicit versioned actions.
 * @returns a native dialog; uncertain submissions remain frozen and retry unchanged after remount.
 */
export function CompositionReview(
  props: Props & {
    value: W.WorkflowCompositionDraft
    activated: (plan: W.WorkflowPlan) => void
    close: () => void
  },
) {
  const { value, t, actions } = props
  const draft = props.useStore(state => state.compositionDrafts[value.id])
  const [busy, setBusy] = useState(false),
    [consent, setConsent] = useState(false)
  const [notice, setNotice] = useState<WorkflowLocaleKey | null>(null)
  const [issues, setIssues] = useState<W.WorkflowDefinitionIssue[]>([])
  if (!draft) return null
  const current = { title: value.title, nodes: value.nodes, edges: value.edges }
  const dirty = !deepEqualJson(draft.input, current)
  const stale = value.revision > draft.revision
  const awaitingVersion = value.revision < draft.revision
  const pending = draft.submission
  const invalid = !draft.input.title.trim() || Object.values(draft.raw).some(value => value.error)
  const refreshPins = issues.some(issue => issue.code === 'unknown-contribution')
  const waiting = busy || awaitingVersion
  const locked = waiting || pending !== null
  const edit = (input: W.WorkflowCompositionInput): void => {
    actions.editComposition(value.id, input)
    setConsent(false)
    setNotice(null)
    setIssues([])
  }
  const changeEdge = (key: string, edge: W.WorkflowCompositionEdge): void => {
    edit({ ...draft.input, edges: draft.input.edges.map(value => (value.key === key ? edge : value)) })
  }
  const changeCommand = (edge: W.WorkflowCompositionEdge, cursor: number, command: W.WorkflowQueuedCommand): void => {
    changeEdge(edge.key, {
      ...edge,
      commands: edge.commands.map((value, index) => (index === cursor ? command : value)),
    })
  }
  const submit = async (kind: 'save' | 'activate'): Promise<void> => {
    const submission =
      pending ??
      (kind === 'save'
        ? ({ kind, revision: draft.revision, input: structuredClone(draft.input) } as const)
        : ({ kind, revision: draft.revision } as const))
    actions.submitComposition(value.id, submission)
    setBusy(true)
    setNotice(null)
    setIssues([])
    try {
      if (submission.kind === 'save') {
        const result = await props.saveComposition(value.id, submission.revision, submission.input)
        if (!result.ok) {
          setNotice('unknown')
          return
        }
        actions.settleComposition(value.id)
        if (result.value.status === 'updated') {
          actions.reloadComposition(result.value.value)
          setConsent(false)
          setNotice('saved')
        } else {
          setNotice(result.value.status === 'rejected' ? 'validation' : result.value.status)
          if (result.value.status === 'rejected') setIssues(result.value.issues)
        }
      } else {
        const result = await props.activateComposition(value.id, submission.revision)
        if (!result.ok) {
          setNotice('unknown')
          return
        }
        actions.settleComposition(value.id)
        if (result.value.status === 'updated') props.activated(result.value.value)
        else {
          setNotice(result.value.status === 'rejected' ? 'validation' : result.value.status)
          if (result.value.status === 'rejected') setIssues(result.value.issues)
        }
      }
    } catch (_error) {
      setNotice('unknown')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={t('compositionReview')}
      closeLabel={t('close')}
      onClose={props.close}
      className={clsx(css.wideDialog)}
      contentClassName={clsx(css.dialogContent)}
    >
      <div className={css.form} data-composition-review={value.id}>
        <p className={css.help}>{t('compositionHelp')}</p>
        <p>{t('version', { version: draft.revision })}</p>
        {stale && !locked && (
          <p role="alert" className={css.notice}>
            {t('conflict')}
          </p>
        )}
        {awaitingVersion && (
          <p role="status" className={css.notice}>
            {t('compositionSyncing')}
          </p>
        )}
        {notice && (
          <p role="alert" className={css.notice}>
            {t(notice)}
          </p>
        )}
        {issues.length > 0 && (
          <ul className={css.metadataList}>
            {issues.map(issue => (
              <li key={JSON.stringify(issue)}>
                {t(`issue.${issue.code}`)} {issue.nodeKey ?? ''} {issue.field ?? ''}
              </li>
            ))}
          </ul>
        )}
        <label>
          {t('name')}
          <Input
            value={draft.input.title}
            disabled={locked}
            onChange={(event) => {
              edit({ ...draft.input, title: event.target.value })
            }}
          />
        </label>
        <section className={css.form} aria-label={t('compositionSources')}>
          <h2 className={css.metadataTitle}>{t('compositionSources')}</h2>
          {draft.input.nodes.map(node => (
            <Source key={node.key} {...props} node={node} generation={JSON.stringify([value.id, draft.revision])} />
          ))}
        </section>
        {draft.input.edges.map(edge => (
          <section key={edge.key} className={css.form} aria-label={t('queueBetween', { from: edge.from, to: edge.to })}>
            <h2 className={css.metadataTitle}>{t('queueBetween', { from: edge.from, to: edge.to })}</h2>
            <p className={css.help}>{t('queueOrder')}</p>
            {edge.interactionId && (
              <p>
                {t('workspace')}: {props.label(value.pins.workspaces[edge.interactionId]?.nameKey, edge.interactionId)}
              </p>
            )}
            {edge.commands.map((command, cursor) => {
              const spec = value.pins.commands[command.commandId]
              const fieldPrefix = `${edge.key}/command${cursor}`
              // The compiled queue cursor identifies this slot; this review cannot reorder or insert commands.
              return (
                <article key={fieldPrefix} className={css.card}>
                  <h2>{t('queueStep', { step: cursor + 1, name: props.label(spec?.nameKey, command.commandId) })}</h2>
                  {spec?.compensate && (
                    <p className={css.help}>
                      {t('inverse', {
                        name: props.label(value.pins.commands[spec.compensate]?.nameKey, spec.compensate),
                      })}
                    </p>
                  )}
                  {spec && (
                    <Inputs
                      schema={spec.inputSchema}
                      fields={command.input}
                      t={t}
                      label={props.label}
                      disabled={locked}
                      raw={Object.fromEntries(
                        Object.entries(draft.raw)
                          .filter(([key]) => key.startsWith(`${fieldPrefix}/`))
                          .map(([key, value]) => [key.slice(fieldPrefix.length + 1), value]),
                      )}
                      stage={(path, field) => {
                        actions.compositionRaw(value.id, `${fieldPrefix}/${path}`, field)
                      }}
                      change={(input) => {
                        changeCommand(edge, cursor, { ...command, input })
                      }}
                    />
                  )}
                  {!!command.bindings.length && (
                    <div className={css.form}>
                      <h3 className={css.metadataTitle}>{t('bindings')}</h3>
                      <p className={css.help}>{t('bindingOverrides')}</p>
                      {command.bindings.map((binding, bindingCursor) => (
                        <div className={css.pair} key={`${fieldPrefix}/binding${bindingCursor}`}>
                          <label>
                            {t('bindingSource')}
                            <Input
                              disabled={locked}
                              value={binding.from}
                              onChange={(event) => {
                                changeCommand(edge, cursor, {
                                  ...command,
                                  bindings: command.bindings.map((value, index) =>
                                    index === bindingCursor ? { ...value, from: event.target.value } : value,
                                  ),
                                })
                              }}
                            />
                          </label>
                          <label>
                            {t('bindingTarget')}
                            <Input
                              disabled={locked}
                              value={binding.to}
                              onChange={(event) => {
                                changeCommand(edge, cursor, {
                                  ...command,
                                  bindings: command.bindings.map((value, index) =>
                                    index === bindingCursor ? { ...value, to: event.target.value } : value,
                                  ),
                                })
                              }}
                            />
                          </label>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              )
            })}
          </section>
        ))}
        {!draft.input.edges.length && <p className={css.help}>{t('compositionObserveOnly')}</p>}
        <Checkbox
          className={css.checkOption}
          label={t('compositionConsent')}
          checked={consent}
          disabled={locked || dirty || stale || invalid}
          onChange={setConsent}
        />
        <div className={css.actions}>
          <Button
            disabled={locked}
            onClick={() => {
              actions.reloadComposition(value)
              setConsent(false)
              setNotice(null)
              setIssues([])
            }}
          >
            {t('reload')}
          </Button>
          <Button
            disabled={waiting || (pending ? pending.kind !== 'save' : (!dirty && !refreshPins) || stale || invalid)}
            onClick={() => {
              void submit('save')
            }}
          >
            {t(pending?.kind === 'save' ? 'retrySubmission' : 'save')}
          </Button>
          <Button
            variant="primary"
            disabled={waiting || (pending ? pending.kind !== 'activate' : !consent || dirty || stale || invalid)}
            onClick={() => {
              void submit('activate')
            }}
          >
            {t(pending?.kind === 'activate' ? 'retrySubmission' : 'activateComposition')}
          </Button>
          <Button onClick={props.close}>{t('close')}</Button>
        </div>
      </div>
    </Modal>
  )
}
