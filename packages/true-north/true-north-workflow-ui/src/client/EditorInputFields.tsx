/** Recursive typed input binding controls for workflow step properties. */
import { useState } from 'react'
import { Button, DesignSelect, Pill, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import type { WorkflowStoreProps } from './store.ts'
import { readField, setInput } from './editor-model.ts'
import { ValueField } from './Fields.tsx'
import css from './Workflow.module.css'

/** Shared props for rendering and mutating one workflow step input field. */
export type FieldProps = {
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

/**
 * Render one workflow step input binding supporting unset, fixed literal, or upstream source modes.
 * @param props - Step graph, target field path, JSON schema, and store actions.
 * @returns Field binding card with mode selector and mode-specific editor.
 */
export function InputBinding(props: FieldProps) {
  const { node, graph, path, t } = props
  const target = `nodes.${node.key}.input.${path}`
  const binding = graph.bindings.find(value => value.to === target)
  const covering = graph.bindings.find(value => target.startsWith(`${value.to}.`))
  const fixed = readField(node.config ?? {}, path)
  const rawKey = `${node.key}:${node.contributionId}:${path}`
  const raw = props.useStore(state => state.draft?.raw[rawKey])
  const [chosen, setChosen] = useState<'fixed' | 'source' | null>(null)
  const [options, setOptions] = useState<{ graph: W.WorkflowDefinitionGraph; paths: string[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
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

/**
 * Recursively render every declared property of a step's JSON Schema input object.
 * @param props - Step context, schema object, optional dot-path prefix, and handlers.
 * @returns Fragment of nested fieldsets and {@link InputBinding} editors.
 */
export function InputProperties(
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
