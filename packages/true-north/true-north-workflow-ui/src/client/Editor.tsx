/** Native step authoring, typed bindings and explicit revision-checked publication. */
import { useEffect, useId, useRef, useState } from 'react'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import {
  Button,
  DesignSelect,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineMedium,
  InlineNotice,
  Input,
  Modal,
  Pill,
  Tag,
  Textarea,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRenderFactories, PropsRenderSlots, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import type { WorkflowLocaleKey } from './locales.ts'
import type { DefinitionDraft, WorkflowStoreProps } from './store.ts'
import {
  connect,
  confirmationFor,
  insertionTargets,
  insertStep,
  orderedSteps,
  readField,
  removeBinding,
  removeConditions,
  removeStep,
  replaceCommand,
  replaceStart,
  restoreConfirmationInput,
  selectableCommand,
  setInput,
} from './editor-model.ts'
import { ValueField } from './Fields.tsx'
import { definitionText } from './definition-text.ts'
import { Canvas } from './Canvas.tsx'
import { addCatalogNode, type CatalogNodeInput } from './catalog-drag.ts'
import { Catalog } from './Catalog.tsx'
import { SchemaFields } from './SchemaFields.tsx'
import css from './Workflow.module.css'

type Props = PropsRenderFactories & PropsRenderSlots<'trueNorth.workflow.header'> & InjectFace<WorkflowActions> &
  PropsLocale<'trueNorthWorkflow'> &
  WorkflowStoreProps & { snapshot: W.WorkflowSnapshot }
type FieldProps = {
  graph: W.WorkflowDefinitionGraph
  node: W.WorkflowDefinitionNode
  path: string
  schema: W.JsonSchemaObject
  required: boolean
  t: WorkflowText
  label: WorkflowActions['label']
  disabled: boolean
  sources: WorkflowActions['sources']
  change: (graph: W.WorkflowDefinitionGraph) => void
} & Pick<WorkflowStoreProps, 'useStore' | 'actions'>

function InputBinding(props: FieldProps) {
  const { node, graph, path, t } = props
  const target = `nodes.${node.key}.input.${path}`
  const binding = graph.bindings.find(value => value.to === target)
  const covering = graph.bindings.find(value => target.startsWith(`${value.to}.`))
  const fixed = readField(node.config ?? {}, path),
    rawKey = `${node.key}:${node.contributionId}:${path}`
  const raw = props.useStore(state => state.draft?.raw[rawKey])
  const [chosen, setChosen] = useState<'fixed' | 'source' | null>(null)
  const [options, setOptions] = useState<{ graph: W.WorkflowDefinitionGraph; paths: string[] } | null>(null)
  const [loading, setLoading] = useState(false),
    [failed, setFailed] = useState(false)
  const mode = binding ? 'source' : fixed !== undefined ? 'fixed' : (chosen ?? 'unset')
  const label = props.label(typeof props.schema.title === 'string' ? props.schema.title : undefined, path)
  if (covering)
    return (
      <div className={css.fieldCard}>
        <div className={css.fieldHeader}>
          <span>{label}</span>
          {props.required && <Tag tone="neutral">{t('required')}</Tag>}
        </div>
        <p className={css.help}>{covering.from}</p>
      </div>
    )
  const updateMode = (next: 'fixed' | 'source' | 'unset'): void => {
    props.change(setInput(graph, node.key, path, next))
    props.actions.raw(rawKey, null)
    setChosen(next === 'unset' ? null : next)
  }
  const paths = options?.graph === graph ? options.paths : []
  const loadSources = async (): Promise<void> => {
    setLoading(true)
    setFailed(false)
    try {
      const result = await props.sources(graph, node.key, path)
      if (result.ok) setOptions({ graph, paths: result.value })
      else setFailed(true)
    } catch (_error) {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className={css.fieldCard}>
      <div className={css.fieldHeader}>
        <span>{label}</span>
        {props.required && <Tag tone="neutral">{t('required')}</Tag>}
      </div>
      <div className={css.modeBar} aria-label={`${label} · ${t('inputMode')}`}>
        {(['unset', 'fixed', 'source'] as const).map(value => (
          <Pill
            key={value}
            className={css.modeOption}
            active={mode === value}
            aria-pressed={mode === value}
            disabled={props.disabled}
            onClick={() => {
              updateMode(value)
            }}
          >
            {t(value)}
          </Pill>
        ))}
      </div>
      {mode === 'fixed' && (
        <ValueField
          schema={props.schema}
          value={fixed}
          label={label}
          resolveLabel={props.label}
          t={t}
          disabled={props.disabled}
          draft={raw}
          onChange={(value) => {
            props.change(setInput(graph, node.key, path, 'fixed', value))
          }}
          stage={(draft) => {
            props.actions.raw(rawKey, draft)
          }}
        />
      )}
      {mode === 'source' && (
        <div className={css.sourceControls}>
          <Button
            size="sm"
            variant="outline"
            disabled={props.disabled || loading}
            onClick={() => {
              void loadSources()
            }}
          >
            {loading ? t('busy') : t('availableSources')}
          </Button>
          <DesignSelect
            aria-label={`${label} · ${t('chooseSource')}`}
            showSearch
            disabled={props.disabled}
            value={binding?.from ?? ''}
            options={[
              { value: '', label: t('chooseSource') },
              ...(binding && !paths.includes(binding.from) ? [{ value: binding.from, label: binding.from }] : []),
              ...paths.map(value => ({ value, label: value })),
            ]}
            onChange={(next) => {
              props.change(setInput(graph, node.key, path, 'source', next))
            }}
          />
          {options?.graph === graph && !paths.length && <p className={css.help}>{t('noSources')}</p>}
          {failed && (
            <p role="alert" className={css.help}>
              {t('failed')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function InputProperties(
  props: Omit<FieldProps, 'path' | 'schema' | 'required'> & {
    schema: W.JsonSchemaObject
    prefix?: string
    required?: boolean
  },
) {
  const declarations = props.schema.properties
  if (!declarations || typeof declarations !== 'object' || Array.isArray(declarations)) return null
  return (
    <>
      {Object.entries(declarations).map(([key, declaration]) => {
        if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) return null
        const path = props.prefix ? `${props.prefix}.${key}` : key
        const required =
          (props.required ?? true) && Array.isArray(props.schema.required) && props.schema.required.includes(key)
        if (declaration.type === 'object' && declaration.properties)
          return (
            <fieldset key={path}>
              <legend>{props.label(typeof declaration.title === 'string' ? declaration.title : undefined, key)}</legend>
              <InputProperties {...props} schema={declaration} prefix={path} required={required} />
            </fieldset>
          )
        return (
          <InputBinding
            key={`${props.node.contributionId}:${path}`}
            {...props}
            path={path}
            schema={declaration}
            required={required}
          />
        )
      })}
    </>
  )
}

/**
 * Edit the retained local draft and publish only the graph the user reviewed.
 * @param props - Native draft actions, current catalog and versioned service operations.
 * @returns the step and canvas editors with explicit validation and conflict recovery.
 */
export function Editor(props: Props) {
  const { t, label, snapshot, actions } = props
  const capabilityHelp = useId()
  const paletteId = useId()
  const palette = useRef<HTMLButtonElement>(null)
  const bindingDetails = useRef<HTMLDetailsElement>(null)
  const connections = useRef<HTMLDetailsElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const insertionOperation = useRef<AbortController | null>(null)
  const draft = props.useStore(state => state.draft),
    mode = props.useStore(state => state.mode),
    selected = props.useStore(state => state.selectedNode)
  const [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false)
  const [notice, setNotice] = useState<WorkflowLocaleKey | null>(null)
  const [issues, setIssues] = useState<{
    graph: W.WorkflowDefinitionGraph
    values: W.WorkflowDefinitionIssue[]
  } | null>(null)
  const [edgeFrom, setEdgeFrom] = useState('start'),
    [edgeTo, setEdgeTo] = useState('')
  const [paletteOpen, setPaletteOpen] = useState(true)
  const [insertion, setInsertion] = useState<{ from: string; edgeKey: string | null } | null>(null)
  const [insertionNotice, setInsertionNotice] = useState<WorkflowLocaleKey | null>(null)
  const latestGraph = useRef(draft?.graph)
  latestGraph.current = draft?.graph
  useEffect(() => () => { insertionOperation.current?.abort() }, [])
  if (!draft) return null
  const graph = draft.graph,
    catalog = snapshot.catalog
  const current = snapshot.definitions.find(row => row.id === (draft.id ?? draft.createId))
  const display = definitionText(
    { title: draft.title, description: draft.description, sourceTemplateKey: current?.sourceTemplateKey ?? null },
    catalog.templates,
    label,
  )
  const node = graph.nodes.find(row => row.key === selected)
  const spec =
    node?.kind === 'workspace'
      ? catalog.workspaces[node.contributionId]
      : node?.kind === 'external'
        ? catalog.externals?.[node.contributionId]
        : node
          ? catalog.commands[node.contributionId]
          : undefined
  const confirmation = node ? confirmationFor(graph, node.key, catalog) : undefined
  const paired = confirmation !== undefined
  const command = node?.kind === 'command' ? catalog.commands[node.contributionId] : undefined
  const workspaceCommand =
    node?.kind === 'workspace'
      ? catalog.commands[catalog.workspaces[node.contributionId]?.producesCommand ?? '']
      : undefined
  const removal = node ? removeStep(graph, node.key) : null
  const bindings = [
    ...new Map(graph.bindings.map(binding => [JSON.stringify([binding.from, binding.to]), binding])).values(),
  ]
  const invalidText = Object.values(draft.raw).some(value => value.error)
  const locked = busy || unknown
  const targets = insertion ? insertionTargets(graph, insertion.from, catalog) : []
  const branches = insertion ? graph.edges.filter(edge => edge.from === insertion.from) : []
  const change = (next: W.WorkflowDefinitionGraph, resetNodes: string[] = []): void => {
    const retained = next.nodes.filter(
      value =>
        !resetNodes.includes(value.key) &&
        graph.nodes.some(
          previous =>
            previous.key === value.key &&
            previous.kind === value.kind &&
            previous.contributionId === value.contributionId,
        ),
    )
    const raw = Object.fromEntries(
      Object.entries(draft.raw).filter(([field]) =>
        retained.some(value => field.startsWith(`${value.key}:${value.contributionId}:`)),
      ),
    )
    actions.draft({ ...draft, graph: next, raw })
    setNotice(null)
  }
  const check = async (): Promise<W.WorkflowDefinitionIssue[] | null> => {
    const result = await props.validate(graph)
    if (!result.ok) {
      setNotice('failed')
      return null
    }
    setIssues({ graph, values: result.value })
    return result.value
  }
  const save = async (publish: boolean): Promise<void> => {
    if (busy || invalidText) return
    setBusy(true)
    setNotice(null)
    try {
      if (publish) {
        const errors = await check()
        if (!errors || errors.length) return
      }
      const input = { title: draft.title, description: draft.description, graph }
      const result =
        draft.id && draft.revision !== null
          ? await props.save(draft.id, draft.revision, input)
          : await props.create({ ...input, id: draft.createId })
      if (!result.ok) {
        setUnknown(true)
        setNotice('unknown')
        return
      }
      const value = result.value
      if (value.status === 'conflict') {
        setNotice('conflict')
        return
      }
      if (value.status === 'notFound') {
        setNotice('notFound')
        return
      }
      if (value.status === 'rejected') {
        setIssues({ graph, values: value.issues })
        setNotice('validation')
        return
      }
      actions.replace(value.value)
      setUnknown(false)
      if (!publish) {
        setNotice('saved')
        return
      }
      const published = await props.publish(value.value.id, value.value.revision)
      if (!published.ok) {
        setUnknown(true)
        setNotice('unknown')
        return
      }
      if (published.value.status === 'updated') {
        actions.tab('definitions')
        return
      }
      if (published.value.status === 'rejected') {
        setIssues({ graph, values: published.value.issues })
        setNotice('validation')
      } else setNotice(published.value.status === 'conflict' ? 'conflict' : 'notFound')
    } catch (_error) {
      setUnknown(true)
      setNotice('unknown')
    } finally {
      setBusy(false)
    }
  }
  const addConnection = async (from: string, to: string): Promise<void> => {
    if (locked || !from || !to) return
    setBusy(true)
    setNotice(null)
    try {
      const result = await props.connection(graph, from, to)
      if (!result.ok) setNotice('failed')
      else if (result.value) setNotice(`issue.${result.value}`)
      else change(connect(graph, from, to))
    } catch (_error) {
      setNotice('failed')
    } finally {
      setBusy(false)
    }
  }
  const mutate = (input: Partial<DefinitionDraft>): void => {
    actions.draft({ ...draft, ...input })
    setNotice(null)
  }
  const inspect = async (): Promise<void> => {
    setBusy(true)
    try {
      await check()
    } catch (_error) {
      setNotice('failed')
    } finally {
      setBusy(false)
    }
  }
  const stepLabel = (key: string): string => {
    if (key === 'start') return t('start')
    const row = graph.nodes.find(value => value.key === key)
    const metadata =
      row?.kind === 'workspace'
        ? catalog.workspaces[row.contributionId]
        : row?.kind === 'external'
          ? catalog.externals?.[row.contributionId]
          : row
            ? catalog.commands[row.contributionId]
            : undefined
    return label(metadata?.nameKey, row?.contributionId ?? key)
  }
  const add = (input: CatalogNodeInput, position?: { x: number; y: number }): void => {
    if (locked) return
    const next = addCatalogNode(graph, input, catalog, position)
    change(next)
    actions.select(input.kind === 'event' ? 'start' : (next.nodes[graph.nodes.length]?.key ?? 'start'))
  }
  const openInsertion = (from: string): void => {
    if (locked) return
    const next = insertionTargets(graph, from, catalog)
    if (!next.length) return
    const multiple = graph.edges.filter(edge => edge.from === from).length > 1
    setInsertion({ from, edgeKey: multiple ? null : (next[0] ?? null) })
    setInsertionNotice(null)
  }
  const closeInsertion = (): void => {
    if (insertionOperation.current) {
      insertionOperation.current.abort()
      insertionOperation.current = null
      setBusy(false)
    }
    setInsertion(null)
  }
  const insert = async (input: CatalogNodeInput): Promise<void> => {
    if (!insertion || insertion.edgeKey === null || locked || insertionOperation.current || input.kind === 'event') return
    const candidate = insertStep(graph, insertion.from, insertion.edgeKey,
      { kind: input.kind, contributionId: input.contributionId }, catalog)
    if (!candidate) {
      setInsertionNotice('canvasChanged')
      return
    }
    const operation = new AbortController()
    insertionOperation.current = operation
    setBusy(true)
    setInsertionNotice(null)
    try {
      for (const edge of candidate.graph.edges) {
        const before = graph.edges.find(value => value.key === edge.key)
        if (before?.from === edge.from && before.to === edge.to) continue
        const result = await props.connection(
          { ...candidate.graph, edges: candidate.graph.edges.filter(value => value !== edge) },
          edge.from, edge.to,
        )
        if (operation.signal.aborted) return
        if (!result.ok || result.value) {
          setInsertionNotice(result.ok && result.value ? `issue.${result.value}` : 'failed')
          return
        }
      }
      if (latestGraph.current !== graph) {
        setInsertionNotice('canvasChanged')
        return
      }
      change(candidate.graph)
      actions.select(candidate.selected)
      setInsertion(null)
    } catch (_error) {
      if (!operation.signal.aborted) setInsertionNotice('failed')
    } finally {
      if (!operation.signal.aborted) {
        insertionOperation.current = null
        setBusy(false)
      }
    }
  }
  const revealIssue = (issue: W.WorkflowDefinitionIssue): void => {
    const binding = issue.bindingIndex === undefined ? undefined : graph.bindings[issue.bindingIndex]
    const bindingIssue = issue.bindingIndex !== undefined || issue.code === 'invalid-binding'
    const details = bindingIssue ? bindingDetails.current
      : issue.edgeKey || issue.code === 'cycle' ? connections.current : null
    if (details) {
      details.open = true
      const identity = binding ? JSON.stringify([binding.from, binding.to]) : issue.edgeKey
      const row = [...details.querySelectorAll<HTMLElement>('[data-workflow-reference]')]
        .find(value => value.dataset.workflowReference === identity)
      const target = row ?? details.querySelector('summary')
      target?.focus()
    } else if (issue.nodeKey) {
      actions.select(issue.nodeKey)
      requestAnimationFrame(() => { inspector.current?.focus() })
    } else if (issue.code === 'empty-graph') {
      setPaletteOpen(true)
      palette.current?.focus()
    }
  }
  return (
    <>
      {props.renderSlot('trueNorth.workflow.header', { active: 'workflows' })}
      <header className={css.sectionHeader}>
        <div className={css.sectionHeading}>
          <h1>{display.title || t('new')}</h1>
          <p>{t('checkHelp')}</p>
        </div>
        <div className={css.actions}>
          <Button
            size="sm"
            variant="outline"
            className={css.headerAction}
            icon={<IconChevronLeftOutlineMedium size={14} />}
            disabled={busy}
            onClick={() => {
              actions.tab('definitions')
            }}
          >
            {t('back')}
          </Button>
          <Pill
            active={mode === 'wizard'}
            aria-pressed={mode === 'wizard'}
            onClick={() => {
              actions.mode('wizard')
            }}
          >
            {t('wizard')}
          </Pill>
          <Pill
            active={mode === 'canvas'}
            aria-pressed={mode === 'canvas'}
            onClick={() => {
              actions.mode('canvas')
            }}
          >
            {t('canvas')}
          </Pill>
          <Button
            size="sm"
            variant="outline"
            className={css.headerAction}
            disabled={locked || invalidText}
            onClick={() => {
              void inspect()
            }}
          >
            {t('check')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={css.headerAction}
            disabled={busy || invalidText}
            onClick={() => {
              void save(false)
            }}
          >
            {t(unknown ? 'retry' : 'save')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            className={css.headerAction}
            disabled={locked || invalidText}
            onClick={() => {
              void save(true)
            }}
          >
            {t('publish')}
          </Button>
          {current?.currentVersion && current.graph.start.eventContributionId === 'schedule.due' ? (
            <Button
              size="sm"
              variant="outline"
              className={css.headerAction}
              disabled={locked}
              onClick={() => { if (current.currentVersion !== null) props.schedule(current.id, current.currentVersion) }}
            >
              {t('createSchedule')}
            </Button>
          ) : null}
        </div>
      </header>
      {notice && (
        <div className={css.bannerNotice}>
          <InlineNotice tone={notice === 'saved' || notice === 'published' ? 'success' : notice === 'unknown' || notice === 'conflict' ? 'warning' : 'danger'} role="status">
            {t(notice)}
          </InlineNotice>
        </div>
      )}
      {invalidText && (
        <div className={css.bannerNotice}>
          <InlineNotice tone="danger">{t('validation')}</InlineNotice>
        </div>
      )}
      {(unknown || notice === 'conflict') && current && (
        <div className={css.bannerNotice}>
          <InlineNotice
            tone="warning"
            role="status"
            action={(
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  actions.replace(current)
                  setUnknown(false)
                  setNotice(null)
                }}
              >
                {t('reload')}
              </Button>
            )}
          >
            {t('reloadHelp')}
          </InlineNotice>
        </div>
      )}
      <div className={css.content}>
        <div className={css.editor}>
          <aside className={css.palette} aria-label={t('palette')}>
            <Button ref={palette} aria-controls={paletteId} aria-expanded={paletteOpen} className={css.catalogToggle}
              icon={<IconChevronDownOutlineRegular size={12} />}
              onClick={() => { setPaletteOpen(open => !open) }}>{t('palette')}</Button>
            <div id={paletteId} className={css.catalog} hidden={!paletteOpen}>
              {mode === 'canvas' && <p className={css.help}>{t('paletteDragHelp')}</p>}
              <Catalog catalog={catalog} t={t} label={label} mode="palette" disabled={locked} onSelect={add} />
            </div>
          </aside>
          <div className={css.editing}>
            <section className={`${css.card} ${css.metaCard} ${css.form}`}>
              <div className={css.metaPair}>
                <label>
                  {t('name')}
                  <Input
                    value={display.title}
                    disabled={locked}
                    onChange={(event) => {
                      mutate({ title: event.target.value })
                    }}
                  />
                </label>
                <label>
                  {t('descriptionField')}
                  <Textarea
                    rows={1}
                    value={display.description}
                    disabled={locked}
                    onChange={(event) => {
                      mutate({ description: event.target.value })
                    }}
                  />
                </label>
              </div>
            </section>
            <div className={css.workbench}>
              {mode === 'canvas' ? (
                <Canvas
                  graph={graph}
                  catalog={catalog}
                  selected={selected}
                  select={actions.select}
                  change={change}
                  add={add}
                  disabled={locked}
                  t={t}
                  label={label}
                  checkConnection={props.connection}
                  {...(insertionTargets(graph, selected, catalog).length > 0
                    ? { insertion: { label: t('addAfter', { name: stepLabel(selected) }), open: () => { openInsertion(selected) } } }
                    : {})}
                />
              ) : (
                <section className={css.steps} aria-label={t('wizard')}>
                  {['start', ...orderedSteps(graph).map(row => row.key)].map(key => (
                    <div key={key} className={css.step} data-selected={selected === key || undefined}>
                      <Button aria-pressed={selected === key} onClick={() => { actions.select(key) }}>
                        {key === 'start' ? label(catalog.events[graph.start.eventContributionId]?.nameKey, t('start')) : stepLabel(key)}
                      </Button>
                      {insertionTargets(graph, key, catalog).length > 0 && (
                        <Button size="sm" disabled={locked} aria-label={t('addAfter', { name: stepLabel(key) })}
                          aria-haspopup="dialog" onClick={() => { openInsertion(key) }}>
                          {t('addStepHere')}
                        </Button>
                      )}
                    </div>
                  ))}
                  {!graph.nodes.length && <p className={css.help}>{t('emptyGraph')}</p>}
                </section>
              )}
              <section key={node?.key ?? 'start'} className={`${css.inspector} ${css.form}`} aria-label={t('configure')} ref={inspector} tabIndex={-1}>
                <header className={css.inspectorHeader}>
                  <div className={css.inspectorTitleRow}>
                    <h2>{node ? stepLabel(node.key) : t('start')}</h2>
                    <Tag tone={
                      !node
                        ? 'success'
                        : node.kind === 'workspace'
                          ? 'warning'
                          : node.kind === 'external'
                            ? 'info'
                            : 'neutral'
                    }>
                      {!node ? t('start') : t(node.kind === 'workspace' ? 'workspace' : node.kind === 'external' ? 'external' : 'command')}
                    </Tag>
                  </div>
                  {node && (
                    <>
                      <p className={css.technical}>{node.contributionId}</p>
                      {label(spec?.descriptionKey, '') && (
                        <p className={css.help}>{label(spec?.descriptionKey, '')}</p>
                      )}
                    </>
                  )}
                </header>
                {node && (
                  <>
                    {!['command', 'workspace', 'external'].includes(node.kind) && (
                      <p role="alert" className={css.help}>
                        {t('issue.unsupported-semantics')}
                      </p>
                    )}
                    {node.kind === 'external' && <p className={css.inspectorNote}>{t('externalHelp')}</p>}
                    {node.kind !== 'workspace' && node.kind !== 'external' && !paired && (
                      <div className={css.inspectorSection}>
                        <label>
                          {t('capability')}
                          <DesignSelect
                            aria-label={t('capability')}
                            showSearch
                            value={node.kind === 'command' ? node.contributionId : ''}
                            disabled={locked}
                            options={[
                              { value: '', label: t('chooseCapability') },
                              ...(node.kind === 'command' && !catalog.commands[node.contributionId]
                                ? [{ value: node.contributionId, label: t('unavailable') }]
                                : []),
                              ...Object.entries(catalog.commands).map(([id, value]) => ({
                                value: id,
                                label: label(value.nameKey, id),
                                disabled: !selectableCommand(id, catalog),
                              })),
                            ]}
                            onChange={(next) => {
                              change(
                                replaceCommand(graph, node.key, next as W.WorkflowContributionId, catalog),
                              )
                            }}
                          />
                          <span id={capabilityHelp} className={css.help}>
                            {t('replaceCapabilityHelp')}
                          </span>
                        </label>
                      </div>
                    )}

                    {paired ? (
                      <div className={css.inspectorSection}>
                        <p className={css.inspectorNote}>{t('pairHelp')}</p>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={locked}
                          onClick={() => {
                            change(restoreConfirmationInput(graph, node.key, catalog), [node.key])
                          }}
                        >
                          {t('restorePairBinding')}
                        </Button>
                      </div>
                    ) : (
                      spec && (
                        <div className={css.inspectorSection}>
                          <InputProperties
                            graph={graph}
                            node={node}
                            schema={spec.inputSchema}
                            t={t}
                            label={label}
                            disabled={locked}
                            sources={props.sources}
                            change={change}
                            useStore={props.useStore}
                            actions={actions}
                          />
                        </div>
                      )
                    )}
                    {node.kind === 'workspace' && (
                      <p className={css.inspectorNote}>
                        {t('confirmationOutput', {
                          name: label(
                            workspaceCommand?.nameKey,
                            catalog.workspaces[node.contributionId]?.producesCommand ?? t('unavailable'),
                          ),
                        })}
                      </p>
                    )}
                    <details className={`${css.disclosure} ${css.inspectorDisclosure}`}>
                      <summary>{t('outputs')}</summary>
                      <SchemaFields schema={node.kind === 'workspace' ? workspaceCommand?.inputSchema : node.kind === 'external' ? catalog.externals?.[node.contributionId]?.outputSchema : command?.outputSchema}
                        title={t('outputs')} t={t} label={label} hideHeading />
                    </details>
                    {command?.readOnly ? (
                      <p className={css.inspectorNote}>{t('readonly')}</p>
                    ) : (
                      node.kind === 'command' && (
                        <p className={css.inspectorNote}>
                          {command?.compensate &&
                          command.compensate !== node.contributionId &&
                          catalog.commands[command.compensate]
                            ? t('inverse', {
                              name: label(catalog.commands[command.compensate]?.nameKey, command.compensate),
                            })
                            : t('noCompensation')}
                        </p>
                      )
                    )}

                    <div className={css.inspectorFooter}>
                      <Button
                        size="sm"
                        variant="outline"
                        tone="danger"
                        disabled={locked}
                        onClick={() => {
                          if (removal) change(removal)
                          actions.select('start')
                        }}
                      >
                        {removal && removal.nodes.length < graph.nodes.length - 1 ? t('deletePair') : t('removeStep')}
                      </Button>
                    </div>
                  </>
                )}
                {!node && (
                  <>
                    <div className={css.inspectorSection}>
                      <label>
                        {t('start')}
                        <DesignSelect
                          aria-label={t('start')}
                          showSearch
                          value={graph.start.eventContributionId}
                          disabled={locked}
                          options={[
                            { value: '', label: t('chooseEvent') },
                            ...(graph.start.eventContributionId && !catalog.events[graph.start.eventContributionId]
                              ? [{ value: graph.start.eventContributionId, label: t('unavailable') }]
                              : []),
                            ...Object.entries(catalog.events).map(([id, value]) => ({
                              value: id,
                              label: label(value.nameKey, id),
                            })),
                          ]}
                          onChange={(next) => {
                            change(replaceStart(graph, next as W.WorkflowContributionId))
                          }}
                        />
                      </label>
                    </div>
                    {graph.start.filter !== undefined && (
                      <div className={`${css.inspectorSection} ${css.form}`}>
                        <p role="alert" className={css.help}>
                          {t('unsupportedFilter')}
                        </p>
                        <pre className={css.json}>{JSON.stringify(graph.start.filter, null, 2)}</pre>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={locked}
                          onClick={() => {
                            change({ ...graph, start: { eventContributionId: graph.start.eventContributionId } })
                          }}
                        >
                          {t('removeFilter')}
                        </Button>
                      </div>
                    )}
                    <details className={`${css.disclosure} ${css.inspectorDisclosure}`}>
                      <summary>{t('payloadFields')}</summary>
                      <SchemaFields schema={catalog.events[graph.start.eventContributionId]?.payloadSchema}
                        title={t('payloadFields')} t={t} label={label} hideHeading />
                    </details>
                  </>
                )}
              </section>
            </div>
            <details className={`${css.card} ${css.disclosure}`} ref={bindingDetails}>
              <summary data-count={bindings.length}>{t('bindings')}</summary>
              <section className={css.form} aria-label={t('bindings')}>
                {!bindings.length && <p className={css.help}>{t('noBindings')}</p>}
                {bindings.map(binding => (
                  <div key={JSON.stringify([binding.from, binding.to])} className={css.row}
                    data-workflow-reference={JSON.stringify([binding.from, binding.to])} tabIndex={-1}>
                    <span className={`${css.rowInfo} ${css.technical}`}>
                      {binding.from} → {binding.to}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      tone="danger"
                      disabled={locked}
                      onClick={() => {
                        change(removeBinding(graph, binding))
                      }}
                    >
                      {t('removeBinding')}
                    </Button>
                  </div>
                ))}
              </section>
            </details>
            <details className={`${css.card} ${css.disclosure}`} ref={connections}>
              <summary data-count={graph.edges.length}>{t('connections')}</summary>
              <section className={css.form} aria-label={t('connections')}>
                {graph.edges.some(edge => edge.condition !== undefined) && (
                  <div className={css.form}>
                    <p role="alert" className={css.help}>
                      {t('unsupportedConditions')}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() => {
                        change(removeConditions(graph))
                      }}
                    >
                      {t('removeConditions')}
                    </Button>
                  </div>
                )}
                <div className={css.connections}>
                  <DesignSelect
                    aria-label={t('from')}
                    value={edgeFrom}
                    disabled={locked}
                    options={['start', ...graph.nodes.map(value => value.key)].map(key => ({
                      value: key,
                      label: `${stepLabel(key)} · ${key}`,
                    }))}
                    onChange={setEdgeFrom}
                  />
                  <DesignSelect
                    aria-label={t('to')}
                    value={edgeTo}
                    disabled={locked}
                    options={[
                      { value: '', label: t('to') },
                      ...graph.nodes.map(value => ({
                        value: value.key,
                        label: `${stepLabel(value.key)} · ${value.key}`,
                      })),
                    ]}
                    onChange={setEdgeTo}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.headerAction}
                    disabled={locked || !edgeTo}
                    onClick={() => {
                      void addConnection(edgeFrom, edgeTo)
                    }}
                  >
                    {t('connect')}
                  </Button>
                </div>
                {graph.edges.map((edge) => {
                  const pair = confirmationFor(graph, edge.to, catalog)?.key === edge.from
                  return (
                    <div className={css.row} key={edge.key} data-workflow-reference={edge.key} tabIndex={-1}>
                      <div className={`${css.rowInfo} ${css.metadataName}`}>
                        <span>
                          {stepLabel(edge.from)} → {stepLabel(edge.to)}
                        </span>
                        <span className={css.technical}>
                          {edge.from} → {edge.to}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        tone="danger"
                        disabled={locked || pair}
                        onClick={() => {
                          change({ ...graph, edges: graph.edges.filter(value => value.key !== edge.key) })
                        }}
                      >
                        {t('remove')}
                      </Button>
                    </div>
                  )
                })}
              </section>
            </details>
            {issues && !invalidText && deepEqualJson(issues.graph, graph) && (
              <section className={`${css.card} ${css.form}`} role="status">
                {!issues.values.length ? (
                  <p>{t('valid')}</p>
                ) : (
                  issues.values.map(issue => (
                    <div key={JSON.stringify(issue)}>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { revealIssue(issue) }}
                      >
                        {[issue.nodeKey, issue.field, issue.edgeKey].filter(Boolean).join(' · ')}{' '}
                        {t(`issue.${issue.code}`)}
                      </Button>
                    </div>
                  ))
                )}
              </section>
            )}
          </div>
        </div>
      </div>
      {insertion && (
        <Modal open title={t('addAfter', { name: stepLabel(insertion.from) })} closeLabel={t('close')}
          onClose={closeInsertion} className={css.insertDialog ?? ''} contentClassName={css.dialogContent ?? ''}>
          <div className={css.form}>
            {branches.length > 1 && (
              <label>
                {t('chooseConnection')}
                <DesignSelect
                  aria-label={t('chooseConnection')}
                  value={insertion.edgeKey ?? ''}
                  disabled={locked}
                  options={[
                    { value: '', label: t('selectConnection') },
                    ...branches.map(edge => ({
                      value: edge.key,
                      label: `${stepLabel(edge.from)} → ${stepLabel(edge.to)} · ${edge.to}`,
                      disabled: !targets.includes(edge.key),
                    })),
                  ]}
                  onChange={(next) => {
                    setInsertion({ ...insertion, edgeKey: next || null })
                    setInsertionNotice(null)
                  }}
                />
              </label>
            )}
            {insertionNotice && <InlineNotice tone="danger">{t(insertionNotice)}</InlineNotice>}
            {busy && <p className={css.help} role="status">{t('busy')}</p>}
            <Catalog catalog={catalog} t={t} label={label} mode="insert"
              disabled={locked || insertion.edgeKey === null || !targets.includes(insertion.edgeKey)}
              onSelect={(input) => { void insert(input) }} />
          </div>
        </Modal>
      )}
    </>
  )
}
