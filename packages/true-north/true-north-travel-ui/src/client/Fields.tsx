/** Cordis-free localized travel fields shared by native forms and suggestion review. */
import { useState } from 'react'
import {
  Button,
  DesignDateTimePicker,
  DesignSelect,
  Input,
  Menu,
  MenuItemButton,
  Textarea,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { TravelEditor } from './store.ts'
import type { TravelLocaleKey } from './locales.ts'
import { text } from './commands.ts'
import css from './Travel.module.css'
type Text = PropsLocale<'trueNorthTravel'>['t']
interface Field {
  key: string
  labelKey: TravelLocaleKey
  type?: 'datetime-local' | 'number' | 'textarea' | 'links'
  options?: readonly string[]
  choices?: {
    value: string
    label: string
  }[]
}
const tripFields: readonly Field[] = [
  {
    key: 'title',
    labelKey: 'titleField',
  },
  {
    key: 'status',
    labelKey: 'status',
    options: [
      'planning',
      'upcoming',
      'in_progress',
      'completed',
      'cancelled',
    ],
  },
  {
    key: 'notes',
    labelKey: 'notes',
    type: 'textarea',
  },
]
const legFields: readonly Field[] = [
  {
    key: 'origin',
    labelKey: 'origin',
  },
  {
    key: 'destination',
    labelKey: 'destination',
  },
  {
    key: 'mode',
    labelKey: 'mode',
    options: [
      'flight',
      'train',
      'car',
      'ferry',
      'walk',
      'other',
    ],
  },
  {
    key: 'departAt',
    labelKey: 'departAt',
    type: 'datetime-local',
  },
  {
    key: 'arriveAt',
    labelKey: 'arriveAt',
    type: 'datetime-local',
  },
  {
    key: 'status',
    labelKey: 'status',
    options: [
      'planned',
      'done',
      'cancelled',
    ],
  },
]
const activityFields: readonly Field[] = [
  {
    key: 'title',
    labelKey: 'titleField',
  },
  {
    key: 'kind',
    labelKey: 'kind',
    options: [
      'stay',
      'attraction',
      'meal',
      'activity',
      'free',
    ],
  },
  {
    key: 'startAt',
    labelKey: 'startAt',
    type: 'datetime-local',
  },
  {
    key: 'endAt',
    labelKey: 'endAt',
    type: 'datetime-local',
  },
  {
    key: 'location',
    labelKey: 'location',
  },
  {
    key: 'description',
    labelKey: 'descriptionField',
    type: 'textarea',
  },
  {
    key: 'links',
    labelKey: 'links',
    type: 'links',
  },
  {
    key: 'status',
    labelKey: 'status',
    options: [
      'planned',
      'done',
      'skipped',
      'cancelled',
    ],
  },
]
const purchaseFields: readonly Field[] = [
  {
    key: 'title',
    labelKey: 'titleField',
  },
  {
    key: 'kind',
    labelKey: 'kind',
    options: [
      'flight',
      'train',
      'hotel',
      'ticket',
      'car',
      'other',
    ],
  },
  {
    key: 'provider',
    labelKey: 'provider',
  },
  {
    key: 'confirmationNo',
    labelKey: 'confirmationNo',
  },
  {
    key: 'orderBy',
    labelKey: 'orderBy',
    type: 'datetime-local',
  },
  {
    key: 'amount',
    labelKey: 'amount',
    type: 'number',
  },
  {
    key: 'occurredAt',
    labelKey: 'occurredAt',
    type: 'datetime-local',
  },
  {
    key: 'procurementStatus',
    labelKey: 'procurementStatus',
    options: [
      'planned',
      'ordering',
      'secured',
      'cancelled',
    ],
  },
  {
    key: 'paymentStatus',
    labelKey: 'paymentStatus',
    options: [
      'estimated',
      'paid',
      'refunded',
    ],
  },
  {
    key: 'notes',
    labelKey: 'notes',
    type: 'textarea',
  },
]
const actionFields: readonly Field[] = [
  {
    key: 'title',
    labelKey: 'titleField',
  },
  {
    key: 'description',
    labelKey: 'descriptionField',
    type: 'textarea',
  },
  {
    key: 'scheduleMode',
    labelKey: 'scheduleMode',
    options: [
      'absolute',
      'relative',
    ],
  },
  {
    key: 'absoluteDueAt',
    labelKey: 'absoluteDueAt',
    type: 'datetime-local',
  },
  {
    key: 'anchorType',
    labelKey: 'anchorType',
    options: [
      'trip',
      'leg',
      'activity',
      'purchase',
    ],
  },
  {
    key: 'anchorPoint',
    labelKey: 'anchorPoint',
    options: [
      'start',
      'end',
    ],
  },
  {
    key: 'offsetMinutes',
    labelKey: 'offsetMinutes',
    type: 'number',
  },
  {
    key: 'completionEffect',
    labelKey: 'completionEffect',
    options: [
      'action_only',
      'complete_activity',
      'complete_leg',
      'mark_purchase_secured',
    ],
  },
]
function visible(field: Field, fields: BusinessFields): boolean {
  if (field.key === 'absoluteDueAt')
    return fields.scheduleMode !== 'relative'
  if (['anchorType', 'anchorPoint', 'anchorId', 'anchorKey', 'offsetMinutes'].includes(field.key))
    return fields.scheduleMode === 'relative'
  return true
}
/**
 * Edit localized primitive travel values without creating domain records.
 * @param props - Plain JSON values, localized definitions and a user-owned change callback.
 * @returns accessible native inputs without subscriptions.
 */
export function Fields(props: {
  fields: BusinessFields
  definitions: readonly Field[]
  t: Text
  change: (fields: BusinessFields) => void
}) {
  const { fields, t } = props

  return <div
    className={css.fields}
  >{props.definitions.filter(field => visible(
      field,
      fields,
    )).map(field => <label
      key={field.key}
    >{t(field.labelKey)}
      {field.options || field.choices ? (
        <DesignSelect
          aria-label={t(field.labelKey)}
          value={text(fields, field.key)}
          options={[
            ...(field.choices ? [{ value: '', label: t('none') }, ...field.choices] : []),
            ...(field.options?.map(option => ({ value: option, label: t(option as TravelLocaleKey) })) ?? []),
          ]}
          onChange={(next) => {
            props.change({
              ...fields,
              [field.key]: next,
            })
          }}
        />
      ) : field.type === 'datetime-local' ? (
        <DesignDateTimePicker
          aria-label={t(field.labelKey)}
          value={text(fields, field.key)}
          onChange={(next) => {
            props.change({
              ...fields,
              [field.key]: next,
            })
          }}
        />
      ) : field.type === 'textarea' || field.type === 'links' ? (          <Textarea value={field.type === 'links'
                            && Array.isArray(fields[field.key])
            ? (fields[field.key] as JsonValue[]).filter(item => typeof item === 'string').join('\n')
            : text(fields, field.key)} onChange={(event) => {
            props.change({
              ...fields,
              [field.key]: field.type === 'links'
                ? event.target.value.split('\n').map(value => value.trim()).filter(Boolean)
                : event.target.value,
            })
          }}/>
      ) : (
        <Input type={field.type
                            ?? 'text'} step={field.type === 'number'
            ? 'any'
            : undefined} value={text(fields, field.key)} onChange={(event) => {
            const next = {
              ...fields,
            }
            if (field.type === 'number') {
              if (!event.target.value) {
                props.change(Object.fromEntries(Object.entries(next).filter(([key]) => key !== field.key)))
                return
              }
              else {
                const value = Number(event.target.value)
                next[field.key] = Number.isFinite(value)
                  ? value
                  : event.target.value
              }
            }
            else
              next[field.key] = event.target.value
            props.change(next)
          }}/>
      )}
    </label>)}</div>
}
/**
 * Edit a reviewed travel record and its same-itinerary relationships.
 * @param props - Retained editor and its reviewed relationship options.
 * @returns complete manual child-resource fields.
 */
export function EditorFields(props: {
  editor: TravelEditor
  t: Text
  disabled: boolean
  change: (fields: BusinessFields) => void
}) {
  const { editor, t } = props
  if (editor.kind === 'newTrip')
    return <TripDraftFields input={editor.fields} t={t} disabled={props.disabled} onChange={props.change}/>
  const trip = editor.trip, links: Field[] = []
  if (trip
        && [
          'activity',
          'purchase',
          'action',
        ].includes(editor.kind))
    links.push({
      key: 'legId',
      labelKey: 'legLink',
      choices: trip.legs.map(row => ({
        value: row.id,
        label: `${row.origin} → ${row.destination}`,
      })),
    })
  if (trip
        && [
          'purchase',
          'action',
        ].includes(editor.kind))
    links.push({
      key: 'activityId',
      labelKey: 'activityLink',
      choices: trip.activities.map(row => ({
        value: row.id,
        label: row.title,
      })),
    })
  if (trip && editor.kind === 'action') {
    links.push({ key: 'purchaseId', labelKey: 'purchaseLink', choices: trip.purchases.map(row => ({ value: row.id, label: row.title })) })
    const anchor = editor.fields.anchorType
    links.push({
      key: 'anchorId',
      labelKey: 'anchorId',
      choices: anchor === 'leg'
        ? trip.legs.map(row => ({
          value: row.id,
          label: `${row.origin} → ${row.destination}`,
        }))
        : anchor === 'activity'
          ? trip.activities.map(row => ({
            value: row.id,
            label: row.title,
          }))
          : anchor === 'purchase'
            ? trip.purchases.map(row => ({
              value: row.id,
              label: row.title,
            }))
            : [
              {
                value: trip.id,
                label: trip.title,
              },
            ],
    })
  }
  const definitions = editor.kind === 'trip'
    ? tripFields
    : editor.kind === 'leg'
      ? legFields
      : editor.kind === 'activity'
        ? activityFields
        : editor.kind === 'purchase'
          ? purchaseFields
          : editor.kind === 'action'
            ? actionFields
            : []
  return <Fields fields={editor.fields} definitions={[...definitions, ...links]} t={t} change={props.change}/>
}
function objects(value: JsonValue | undefined): BusinessFields[] {
  return Array.isArray(value)
    ? value.filter((row): row is BusinessFields => row !== null
            && typeof row === 'object'
            && !Array.isArray(row))
    : []
}
type DraftRows = 'legs' | 'activities' | 'purchases' | 'actions'
type LinkableRows = Exclude<DraftRows, 'actions'>

const draftFields = {
  legs: legFields.filter(field => field.key !== 'status'),
  activities: activityFields.filter(field => field.key !== 'status'),
  purchases: purchaseFields.filter(field => !['paymentStatus', 'procurementStatus', 'occurredAt'].includes(field.key)),
  actions: actionFields,
}
const draftDefaults: Record<DraftRows, BusinessFields> = {
  legs: { origin: '', destination: '', mode: 'other', departAt: '', arriveAt: '' },
  activities: { title: '', kind: 'activity', links: [] },
  purchases: { title: '', kind: 'other' },
  actions: {
    title: '',
    scheduleMode: 'absolute',
    absoluteDueAt: '',
    anchorType: 'trip',
    anchorPoint: 'start',
    offsetMinutes: 0,
    completionEffect: 'action_only',
  },
}
const linkPrefix: Record<LinkableRows, string> = { legs: 'leg', activities: 'activity', purchases: 'purchase' }

/**
 * Edit a complete itinerary, including purchase records and scheduled actions in one preparation section.
 * @param props - Manual or suggested draft, edit availability, and localized user-change callbacks.
 * @returns an itinerary form that retains each record's existing draft fields and references.
 */
export function TripDraftFields(props: {
  input: BusinessFields
  t: Text
  disabled: boolean
  onChange: (value: BusinessFields) => void
}) {
  const { input, t, disabled, onChange } = props
  const [preparationOpen, setPreparationOpen] = useState(false)
  const related = (key: LinkableRows): NonNullable<Field['choices']> =>
    objects(input[key]).map((row, index) => ({
      value: text(row, 'key').trim() || linkPrefix[key] + '-' + String(index + 1),
      label: text(row, 'title') || (key === 'legs' ? [text(row, 'origin'), text(row, 'destination')].join(' → ') : String(index + 1)),
    }))

  const add = (key: DraftRows): void => {
    if (disabled) return
    onChange({ ...input, [key]: [...objects(input[key]), { key: randomUUID(), ...draftDefaults[key] }] })
  }
  const rows = (key: DraftRows, kind?: TravelLocaleKey) => {
    const values = objects(input[key])
    return values.map((row, index) => {
      const links: Field[] = []
      if (key !== 'legs') links.push({ key: 'legKey', labelKey: 'legLink', choices: related('legs') })
      if (key === 'purchases' || key === 'actions')
        links.push({ key: 'activityKey', labelKey: 'activityLink', choices: related('activities') })
      if (key === 'actions') {
        links.push({ key: 'purchaseKey', labelKey: 'purchaseLink', choices: related('purchases') })
        const anchor = row.anchorType
        links.push({
          key: 'anchorKey',
          labelKey: 'anchorId',
          choices: anchor === 'leg' ? related('legs')
            : anchor === 'activity' ? related('activities')
              : anchor === 'purchase' ? related('purchases') : [],
        })
      }
      return (
        <div className={css.draftRow} key={text(row, 'key') || index} role={kind ? 'group' : undefined}
          aria-label={kind ? t(kind) : undefined}>
          {kind && <h4 className={css.draftKind}>{t(kind)}</h4>}
          <Fields fields={row} definitions={[...draftFields[key], ...links]} t={t} change={(value) => {
            onChange({ ...input, [key]: values.map((current, position) => position === index ? value : current) })
          }}/>
          <Button size="sm" variant="outline" tone="danger" onClick={() => {
            onChange({ ...input, [key]: values.filter((_current, position) => position !== index) })
          }}>{t('remove')}</Button>
        </div>
      )
    })
  }
  const preparation = (key: 'actions' | 'purchases'): void => {
    setPreparationOpen(false)
    add(key)
  }

  return (
    <div className={css.form}>
      <p className={css.help}>{t('localTime')}</p>
      <Fields fields={input} definitions={tripFields.filter(field => field.key !== 'status')} t={t} change={onChange}/>
      <section className={css.draftSection} aria-label={t('sectionLegs')}>
        <h3>{t('sectionLegs')}</h3>
        {rows('legs')}
        <Button size="sm" variant="outline" onClick={() => { add('legs') }}>{t('addLeg')}</Button>
      </section>
      <section className={css.draftSection} aria-label={t('sectionActivities')}>
        <h3>{t('sectionActivities')}</h3>
        {rows('activities')}
        <Button size="sm" variant="outline" onClick={() => { add('activities') }}>{t('addActivity')}</Button>
      </section>
      <section className={css.draftSection} aria-label={t('sectionActions')}>
        <header className={css.draftHeading}>
          <h3>{t('sectionActions')}</h3>
          <Menu open={preparationOpen && !disabled} portal autoFocus align="end" onClose={() => { setPreparationOpen(false) }}
            anchor={<Button size="sm" variant="outline" disabled={disabled} aria-haspopup="menu" aria-expanded={preparationOpen && !disabled}
              onClick={() => { setPreparationOpen(open => !open) }}>{t('addAction')}</Button>}>
            <MenuItemButton onSelect={() => { preparation('actions') }}>{t('preparationAction')}</MenuItemButton>
            <MenuItemButton onSelect={() => { preparation('purchases') }}>{t('preparationPurchase')}</MenuItemButton>
          </Menu>
        </header>
        {rows('actions', 'preparationAction')}
        {rows('purchases', 'preparationPurchase')}
      </section>
    </div>
  )
}
