/** Workflow step/start inspector and graph bindings/connections disclosure panels. */
import type { RefObject } from 'react'
import { Button, DesignSelect, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import type { WorkflowStoreProps } from './store.ts'
import {
  confirmationFor,
  removeBinding,
  removeConditions,
  removeStep,
  replaceCommand,
  replaceStart,
  restoreConfirmationInput,
  selectableCommand,
} from './editor-model.ts'
import { InputProperties } from './EditorInputFields.tsx'
import { SchemaFields } from './SchemaFields.tsx'
import css from './Workflow.module.css'

/**
 * Render the active step or start-trigger inspector sidebar in the workflow editor.
 * @param props - Active graph, selected node (if any), catalog, refs, and mutation callbacks.
 * @returns Focusable inspector section for configuring the selected step or start event.
 */
export function EditorInspector({
  graph,
  node,
  catalog,
  locked,
  capabilityHelp,
  inspectorRef,
  stepLabel,
  change,
  sources,
  useStore,
  actions,
  t,
  label,
}: {
  graph: W.WorkflowDefinitionGraph
  node: W.WorkflowDefinitionNode | undefined
  catalog: W.WorkflowCatalogSnapshot
  locked: boolean
  capabilityHelp: string
  inspectorRef: RefObject<HTMLElement>
  stepLabel: (key: string) => string
  change: (next: W.WorkflowDefinitionGraph, resetNodes?: string[]) => void
  sources: WorkflowActions['sources']
  useStore: WorkflowStoreProps['useStore']
  actions: WorkflowStoreProps['actions']
  t: WorkflowText
  label: WorkflowActions['label']
}) {
  const spec =
    node?.kind === 'workspace'
      ? catalog.workspaces[node.contributionId]
      : node?.kind === 'external'
        ? catalog.externals?.[node.contributionId]
        : node
          ? catalog.commands[node.contributionId]
          : undefined
  const paired = node ? confirmationFor(graph, node.key, catalog) !== undefined : false
  const command = node?.kind === 'command' ? catalog.commands[node.contributionId] : undefined
  const workspaceCommand =
    node?.kind === 'workspace'
      ? catalog.commands[catalog.workspaces[node.contributionId]?.producesCommand ?? '']
      : undefined
  const removal = node ? removeStep(graph, node.key) : null
  const outputSchema =
    node?.kind === 'workspace'
      ? workspaceCommand?.inputSchema
      : node?.kind === 'external'
        ? catalog.externals?.[node.contributionId]?.outputSchema
        : command?.outputSchema

  return (
    <section
      key={node?.key ?? 'start'}
      className={`${css.inspector} ${css.form}`}
      aria-label={t('configure')}
      ref={inspectorRef}
      tabIndex={-1}
    >
      <header className={css.inspectorHeader}>
        <div className={css.inspectorTitleRow}>
          <h2>{node ? stepLabel(node.key) : t('start')}</h2>
          <Tag
            tone={
              !node
                ? 'success'
                : node.kind === 'workspace'
                  ? 'warning'
                  : node.kind === 'external'
                    ? 'info'
                    : 'neutral'
            }
          >
            {!node ? t('start') : t(node.kind === 'workspace' ? 'workspace' : node.kind === 'external' ? 'external' : 'command')}
          </Tag>
        </div>
        {node && (
          <>
            <p className={css.technical}>{node.contributionId}</p>
            {label(spec?.descriptionKey, '') && <p className={css.help}>{label(spec?.descriptionKey, '')}</p>}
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
                    change(replaceCommand(graph, node.key, next as W.WorkflowContributionId, catalog))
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
                  sources={sources}
                  change={change}
                  useStore={useStore}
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
            <SchemaFields schema={outputSchema} title={t('outputs')} t={t} label={label} hideHeading />
          </details>
          {command?.readOnly ? (
            <p className={css.inspectorNote}>{t('readonly')}</p>
          ) : (
            node.kind === 'command' && (
              <p className={css.inspectorNote}>
                {command?.compensate && command.compensate !== node.contributionId && catalog.commands[command.compensate]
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
            <SchemaFields
              schema={catalog.events[graph.start.eventContributionId]?.payloadSchema}
              title={t('payloadFields')}
              t={t}
              label={label}
              hideHeading
            />
          </details>
        </>
      )}
    </section>
  )
}

/**
 * Render the collapsible data-bindings and edge-connections panels below the workflow canvas.
 * @param props - Active graph, catalog, edge creation state, refs, and mutation callbacks.
 * @returns Disclosure sections for bindings and step connections.
 */
export function EditorGraphDetails({
  graph,
  catalog,
  locked,
  edgeFrom,
  edgeTo,
  setEdgeFrom,
  setEdgeTo,
  addConnection,
  stepLabel,
  change,
  bindingDetailsRef,
  connectionsRef,
  t,
}: {
  graph: W.WorkflowDefinitionGraph
  catalog: W.WorkflowCatalogSnapshot
  locked: boolean
  edgeFrom: string
  edgeTo: string
  setEdgeFrom: (value: string) => void
  setEdgeTo: (value: string) => void
  addConnection: (from: string, to: string) => Promise<void>
  stepLabel: (key: string) => string
  change: (next: W.WorkflowDefinitionGraph, resetNodes?: string[]) => void
  bindingDetailsRef: RefObject<HTMLDetailsElement>
  connectionsRef: RefObject<HTMLDetailsElement>
  t: WorkflowText
}) {
  const bindings = [
    ...new Map(graph.bindings.map(binding => [JSON.stringify([binding.from, binding.to]), binding])).values(),
  ]
  return (
    <>
      <details className={`${css.card} ${css.disclosure}`} ref={bindingDetailsRef}>
        <summary data-count={bindings.length}>{t('bindings')}</summary>
        <section className={css.form} aria-label={t('bindings')}>
          {!bindings.length && <p className={css.help}>{t('noBindings')}</p>}
          {bindings.map(binding => (
            <div
              key={JSON.stringify([binding.from, binding.to])}
              className={css.row}
              data-workflow-reference={JSON.stringify([binding.from, binding.to])}
              tabIndex={-1}
            >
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
      <details className={`${css.card} ${css.disclosure}`} ref={connectionsRef}>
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
    </>
  )
}
