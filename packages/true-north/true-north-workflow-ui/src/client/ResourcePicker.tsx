/** Native resource snapshots provide named choices; component state retains only query and selection intent. */
import { useId, useState } from 'react'
import clsx from 'clsx'
import { Button, DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import type {} from './resource.ts'
import css from './Workflow.module.css'

type ResourceProps = Pick<PropsRuntime<'main'>, 'useResource'> & { t: WorkflowText; label: WorkflowActions['label'] }

function sameOwner(left: W.WorkflowResourceOwner | null, right: W.WorkflowResourceOwner): boolean {
  return left?.namespace === right.namespace && left.kind === right.kind && left.id === right.id
}
function title(value: W.WorkflowResourceOption, props: ResourceProps): string {
  return props.label(value.titleKey, value.title || props.t('unnamedResource'))
}

/**
 * Render the current name of an exact association target, with visible missing/read-failure states.
 * @param props - Exact owner and an explicit refresh generation, plus native resource observation.
 * @returns named resource details; technical identity appears only when a name cannot be read.
 */
export function ResourceSummary(
  props: ResourceProps & { owner: W.WorkflowResourceOwner; generation: number; available: boolean },
) {
  const query = new URLSearchParams({ ...props.owner, revision: String(props.generation) })
  const resource = props.useResource<'true-north-workflow-resource'>(
    props.available ? `dsh-resource://true-north-workflow-resource/name?${query}` : '',
  )
  const value = props.available ? resource.value : undefined
  return (
    <span className={css.resourceSummary}>
      <strong>
        {value
          ? title(value, props)
          : props.t(
            resource.failure || !props.available
              ? 'unavailable'
              : value === null
                ? 'resourceMissing'
                : 'loadingResources',
          )}
      </strong>
      {value?.detail && <span className={css.help}>{value.detail}</span>}
      {(resource.failure || !props.available) && (
        <span role="alert" className={css.help}>
          {props.t('resourceReadFailed')}
        </span>
      )}
      {(resource.failure || !props.available || value === null) && (
        <span className={css.technical}>
          {props.owner.namespace} · {props.owner.kind} · {props.owner.id}
        </span>
      )}
    </span>
  )
}

/**
 * Search domain-owned resources and retain the user's explicit target across pages and failed reads.
 * @param props - Registered kinds, selected owner and native query resources; locked targets remain inspectable.
 * @returns localized resource-kind/search controls, paged radio choices and the selected target.
 */
export function ResourcePicker(
  props: ResourceProps & {
    kinds: W.WorkflowCatalogSnapshot['resources']
    owner: W.WorkflowResourceOwner | null
    choose: (owner: W.WorkflowResourceOwner | null) => void
    locked: boolean
    disabled: boolean
  },
) {
  const [kind, setKind] = useState(props.owner ? `${props.owner.namespace}.${props.owner.kind}` : '')
  const [text, setText] = useState(''),
    [query, setQuery] = useState({ text: '', offset: 0, generation: 0 })
  const [history, setHistory] = useState<number[]>([])
  const group = useId()
  const available = Object.hasOwn(props.kinds, kind)
  const parameters = new URLSearchParams({
    kind,
    q: query.text,
    offset: String(query.offset),
    revision: String(query.generation),
  })
  const resource = props.useResource<'true-north-workflow-resources'>(
    kind && available && !props.locked ? `dsh-resource://true-north-workflow-resources/search?${parameters}` : '',
  )
  const data = available ? resource.value : undefined
  const search = (): void => {
    setHistory([])
    setQuery({ text, offset: 0, generation: query.generation + 1 })
  }
  return (
    <div className={css.form}>
      {!props.locked && (
        <>
          <label>
            {props.t('resourceKind')}
            <DesignSelect
              aria-label={props.t('resourceKind')}
              value={kind}
              disabled={props.disabled}
              options={[
                { value: '', label: props.t('chooseResourceKind') },
                ...(kind && !available ? [{ value: kind, label: props.t('unavailable') }] : []),
                ...Object.entries(props.kinds).map(([id, metadata]) => ({
                  value: id,
                  label: props.label(metadata.nameKey, props.t('unavailable')),
                })),
              ]}
              onChange={(next) => {
                setKind(next)
                setHistory([])
                setText('')
                setQuery({ text: '', offset: 0, generation: query.generation + 1 })
                props.choose(null)
              }}
            />
          </label>
          {kind && (
            <>
              <div className={css.form}>
                <span>{props.t('searchResources')}</span>
                <div className={css.resourceSearch}>
                  <Input
                    className={clsx(css.resourceSearchField)}
                    aria-label={props.t('searchResources')}
                    value={text}
                    disabled={props.disabled}
                    onChange={(event) => {
                      setText(event.target.value)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        search()
                      }
                    }}
                  />
                  <Button disabled={props.disabled} onClick={search}>
                    {props.t('search')}
                  </Button>
                </div>
              </div>
              {(resource.failure || !available) && (
                <p role="alert" className={css.help}>
                  {props.t('resourceReadFailed')}
                </p>
              )}
              {!data && !resource.failure && available && (
                <p role="status" className={css.help}>
                  {props.t('loadingResources')}
                </p>
              )}
              {data && (
                <>
                  {!data.items.length && <p className={css.help}>{props.t('noResources')}</p>}
                  <fieldset className={css.resourceResults} aria-label={props.t('resourceResults')}>
                    {data.items.map(value => (
                      <label
                        key={value.owner.id}
                        className={css.resourceChoice}
                        data-selected={sameOwner(props.owner, value.owner) || undefined}
                      >
                        <input
                          type="radio"
                          name={group}
                          checked={sameOwner(props.owner, value.owner)}
                          disabled={props.disabled}
                          onChange={() => {
                            props.choose(value.owner)
                          }}
                        />
                        <span>
                          <strong>{title(value, props)}</strong>
                          {value.detail && <span className={css.help}>{value.detail}</span>}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <div className={css.actions}>
                    <Button
                      disabled={props.disabled || !history.length}
                      onClick={() => {
                        const offset = history.at(-1)
                        if (offset !== undefined) {
                          setHistory(history.slice(0, -1))
                          setQuery({ ...query, offset })
                        }
                      }}
                    >
                      {props.t('previousResources')}
                    </Button>
                    <Button
                      disabled={props.disabled || data.nextOffset === null}
                      onClick={() => {
                        if (data.nextOffset !== null) {
                          setHistory([...history, query.offset])
                          setQuery({ ...query, offset: data.nextOffset })
                        }
                      }}
                    >
                      {props.t('nextResources')}
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      {props.owner && (
        <div className={css.form}>
          <span className={css.help}>{props.t('selectedResource')}</span>
          <ResourceSummary
            {...props}
            owner={props.owner}
            generation={query.generation}
            available={Object.hasOwn(props.kinds, `${props.owner.namespace}.${props.owner.kind}`)}
          />
          {props.locked && (
            <Button
              disabled={props.disabled}
              onClick={() => {
                setQuery({ ...query, generation: query.generation + 1 })
              }}
            >
              {props.t('refreshResource')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
