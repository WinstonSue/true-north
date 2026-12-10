/** Native scalar and JSON controls for domain-declared workflow fields. */
import { Checkbox, DesignSelect, Input, Textarea } from '@deepseek-ai/dsh-client-ui-primitives'
import { isJsonValue, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import { readField, writeField } from './editor-model.ts'
import css from './Workflow.module.css'

/** Unsubmitted raw text is separate from its last valid JSON value. */
export interface FieldDraft {
  canonical: string | undefined
  raw: string
  error: boolean
}
type FieldProps = {
  schema: W.JsonSchemaObject
  value: JsonValue | undefined
  label: string
  resolveLabel: WorkflowActions['label']
  disabled: boolean
  t: WorkflowText
  onChange: (value: JsonValue | undefined) => void
  draft: FieldDraft | undefined
  stage: (draft: FieldDraft) => void
}
function textValue(schema: W.JsonSchemaObject, value: JsonValue | undefined): string {
  if (value === undefined) return ''
  return schema.type === 'string' && typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

/**
 * Preserve partial text until it forms a valid scalar or JSON value.
 * @param props - Domain field metadata, reviewed value and local edit callbacks.
 * @returns a native input with localized validation feedback.
 */
export function ValueField(props: FieldProps) {
  const { schema, value, onChange, label, t } = props
  const canonical = value === undefined ? undefined : JSON.stringify(value)
  const current =
    props.draft && props.draft.canonical === canonical
      ? props.draft
      : { canonical, raw: textValue(schema, value), error: false }
  const optionLabel = (entry: JsonValue): string => {
    const fallback = typeof entry === 'string' ? entry : JSON.stringify(entry)
    const labels = schema['x-enum-labels']
    const key = labels && typeof labels === 'object' && !Array.isArray(labels) ? labels[fallback] : undefined
    return props.resolveLabel(typeof key === 'string' ? key : undefined, fallback)
  }
  if (Array.isArray(schema.enum))
    return (
      <DesignSelect
        aria-label={label}
        disabled={props.disabled}
        value={canonical ?? ''}
        options={[
          {
            value: '',
            label:
              schema.default === undefined ? t('unset') : t('defaultValue', { value: optionLabel(schema.default) }),
          },
          ...schema.enum.map(entry => ({
            value: JSON.stringify(entry),
            label: optionLabel(entry),
          })),
        ]}
        onChange={(next) => {
          onChange(next ? (JSON.parse(next) as JsonValue) : undefined)
          props.stage({ canonical: undefined, raw: '', error: false })
        }}
      />
    )
  if (schema.type === 'boolean')
    return (
      <Checkbox
        className={css.checkOption}
        label={label}
        checked={value === true}
        disabled={props.disabled}
        onChange={(checked) => {
          onChange(checked)
          props.stage({ canonical: undefined, raw: '', error: false })
        }}
      />
    )
  const update = (raw: string): void => {
    try {
      let parsed: JsonValue | undefined
      if (!raw) parsed = undefined
      else if (schema.type === 'string') parsed = raw
      else if (schema.type === 'number' || schema.type === 'integer') {
        parsed = Number(raw)
        if (!Number.isFinite(parsed)) throw new Error('Invalid numeric field')
      } else {
        const candidate: unknown = JSON.parse(raw)
        if (!isJsonValue(candidate)) throw new Error('Invalid JSON field')
        parsed = candidate as JsonValue
      }
      onChange(parsed)
      props.stage({ canonical: JSON.stringify(parsed), raw, error: false })
    } catch (_error) {
      props.stage({ canonical, raw, error: true })
    }
  }
  const scalar = ['string', 'number', 'integer'].includes(typeof schema.type === 'string' ? schema.type : '')
  return (
    <>
      {scalar ? (
        <Input
          aria-label={label}
          disabled={props.disabled}
          value={current.raw}
          inputMode={schema.type === 'number' || schema.type === 'integer' ? 'decimal' : 'text'}
          onChange={(event) => {
            update(event.target.value)
          }}
        />
      ) : (
        <Textarea
          aria-label={`${label} · ${t('jsonValue')}`}
          disabled={props.disabled}
          value={current.raw}
          rows={3}
          onChange={(event) => {
            update(event.target.value)
          }}
        />
      )}
      {current.error && (
        <span role="alert" className={css.help}>
          {t(scalar ? 'validation' : 'invalidJson')}
        </span>
      )}
    </>
  )
}

type InputsProps = {
  schema: W.JsonSchemaObject
  fields: W.WorkflowFields
  t: WorkflowText
  label: WorkflowActions['label']
  disabled: boolean
  change: (fields: W.WorkflowFields) => void
  raw: Record<string, FieldDraft>
  stage: (path: string, draft: FieldDraft) => void
  prefix?: string
}
/**
 * Render a domain's declared input properties without inventing business defaults.
 * @param props - Reviewed fields and localized schema metadata; absent prefix starts at the root.
 * @returns nested native fields, including lossless JSON controls for composite values.
 */
export function Inputs(props: InputsProps) {
  const properties = props.schema.properties
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return null
  return (
    <>
      {Object.entries(properties).map(([name, declaration]) => {
        if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) return null
        const path = props.prefix ? `${props.prefix}.${name}` : name
        const label = props.label(typeof declaration.title === 'string' ? declaration.title : undefined, name)
        if (declaration.type === 'object' && declaration.properties)
          return (
            <fieldset key={path}>
              <legend>{label}</legend>
              <Inputs {...props} schema={declaration} prefix={path} />
            </fieldset>
          )
        return (
          <div key={path} className={css.form}>
            <span>
              {declaration.type === 'boolean' ? '' : label}
              {Array.isArray(props.schema.required) && props.schema.required.includes(name)
                ? ` · ${props.t('required')}`
                : ''}
            </span>
            <ValueField
              schema={declaration}
              value={readField(props.fields, path)}
              label={label}
              resolveLabel={props.label}
              t={props.t}
              disabled={props.disabled}
              onChange={(value) => {
                props.change(writeField(props.fields, path, value))
              }}
              draft={props.raw[path]}
              stage={(draft) => {
                props.stage(path, draft)
              }}
            />
          </div>
        )
      })}
    </>
  )
}
