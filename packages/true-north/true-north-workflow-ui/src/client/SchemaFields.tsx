/** Read-only field declarations for event payloads and step outputs. */
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { WorkflowActions, WorkflowText } from './types.ts'
import css from './Workflow.module.css'

type Field = { path: string; schema: W.JsonSchemaObject; required: boolean }
function fields(schema: W.JsonSchemaObject, prefix = '', required = true): Field[] {
  const properties = schema.properties
  if (!properties || typeof properties !== 'object' || Array.isArray(properties))
    return [{ path: prefix, schema, required }]
  return Object.entries(properties).flatMap(([name, declaration]) => {
    if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) return []
    const path = prefix ? `${prefix}.${name}` : name
    const childRequired = required && Array.isArray(schema.required) && schema.required.includes(name)
    return [
      { path, schema: declaration, required: childRequired },
      ...(declaration.type === 'object' && declaration.properties ? fields(declaration, path, childRequired) : []),
    ]
  })
}
function typeLabel(value: JsonValue | undefined, t: WorkflowText): string {
  if (Array.isArray(value)) return value.map(entry => typeLabel(entry, t)).join(' / ')
  switch (value) {
    case 'string':
      return t('typeString')
    case 'number':
      return t('typeNumber')
    case 'integer':
      return t('typeInteger')
    case 'boolean':
      return t('typeBoolean')
    case 'object':
      return t('typeObject')
    case 'array':
      return t('typeArray')
    case 'null':
      return t('typeNull')
    default:
      return t('jsonValue')
  }
}

/**
 * Show localized names, paths, types and requiredness without editing declared values.
 * @param props - Current provider schema and locale-owned presentation.
 * @returns readable field metadata; missing declarations remain explicit.
 */
export function SchemaFields(props: {
  schema: W.JsonSchemaObject | undefined
  title: string
  t: WorkflowText
  label: WorkflowActions['label']
  hideHeading?: boolean
}) {
  const rows = props.schema ? fields(props.schema) : []
  return (
    <section className={css.form} aria-label={props.title}>
      {!props.hideHeading && <h3 className={css.metadataTitle}>{props.title}</h3>}
      {!rows.length && <p className={css.help}>{props.t('noDeclaredFields')}</p>}
      <ul className={css.metadataList}>
        {rows.map(field => (
          <li key={field.path} className={css.metadataItem}>
            <div className={css.metadataName}>
              <span>
                {props.label(
                  typeof field.schema.title === 'string' ? field.schema.title : undefined,
                  field.path || props.t('completeValue'),
                )}
              </span>
              {field.path && <span className={css.technical}>{field.path}</span>}
            </div>
            <div className={css.meta}>
              <Tag>{typeLabel(field.schema.type, props.t)}</Tag>
              {field.required && <span>{props.t('required')}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
