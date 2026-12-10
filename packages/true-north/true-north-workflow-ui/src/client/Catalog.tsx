/** Grouped node search for the workflow editor and the insertion dialog. */
import { useId, useState, type DragEvent } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconDragHandleOutlineRegular,
  IconLinkOutlineRegular,
  IconPlayOutlineRegular,
  IconShieldOutlineRegular,
  IconSlidersTwoOutlineRegular,
  Input,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { brandString } from '@deepseek-ai/dsh-brand'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { CatalogNodeInput } from './catalog-drag.ts'
import { CATALOG_NODE_MIME } from './catalog-drag.ts'
import { selectableCommand } from './editor-model.ts'
import type { WorkflowActions, WorkflowText } from './types.ts'
import css from './Workflow.module.css'

type Kind = CatalogNodeInput['kind']

function KindIcon({ kind }: { kind: Kind }) {
  switch (kind) {
    case 'event':
      return <IconPlayOutlineRegular size={13} />
    case 'workspace':
      return <IconShieldOutlineRegular size={13} />
    case 'external':
      return <IconLinkOutlineRegular size={13} />
    case 'command':
      return <IconSlidersTwoOutlineRegular size={13} />
  }
}

/**
 * Filter and select current catalog entries without changing the workflow directly.
 * @param props - Live catalog, localized labels, available gestures, and a selection callback.
 * @returns grouped entries with expansion state independent of any active search.
 */
export function Catalog(props: {
  catalog: W.WorkflowCatalogSnapshot
  t: WorkflowText
  label: WorkflowActions['label']
  mode: 'palette' | 'insert'
  disabled: boolean
  onSelect: (input: CatalogNodeInput) => void
}) {
  const { catalog, t, label, mode, disabled, onSelect } = props
  const id = useId()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Partial<Record<Kind, boolean>>>({})
  const term = query.trim().toLocaleLowerCase()
  const groups = [
    { kind: 'event', title: t('catalogEvents'), entries: Object.entries(catalog.events) },
    { kind: 'workspace', title: t('catalogReviews'), entries: Object.entries(catalog.workspaces) },
    { kind: 'command', title: t('catalogActions'), entries: Object.entries(catalog.commands) },
    { kind: 'external', title: t('catalogExternal'), entries: Object.entries(catalog.externals ?? {}) },
  ] as const
  const visible = groups.filter(group => mode === 'palette' || group.kind !== 'event').map(group => ({
    ...group,
    entries: group.entries.filter(([key, value]) =>
      key.toLocaleLowerCase().includes(term) || label(value.nameKey, key).toLocaleLowerCase().includes(term)),
  })).filter(group => group.entries.length > 0)

  const drag = (event: DragEvent<HTMLDivElement>, input: CatalogNodeInput): void => {
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(CATALOG_NODE_MIME, JSON.stringify(input))
  }

  return (
    <div className={css.catalog}>
      <Input type="search" value={query} placeholder={t('catalogSearch')} aria-label={t('catalogSearch')}
        onChange={(event) => { setQuery(event.target.value) }} />
      {!visible.length && <p role="status" className={css.help}>{t(term ? 'catalogNoMatches' : 'emptyCatalog')}</p>}
      {visible.map(({ kind, entries, title }) => {
        const groupId = id + '-' + kind
        const open = Boolean(term || expanded[kind])
        return (
          <section key={kind} aria-label={title} className={css.catalogGroup} data-kind={kind}>
            {term ? <h3 className={css.catalogHeading} data-kind={kind} data-count={entries.length}>{title}</h3> :
              <Button size="sm" aria-controls={groupId} aria-expanded={open} className={css.catalogToggle}
                data-kind={kind} data-count={entries.length}
                icon={<IconChevronDownOutlineRegular size={12} />}
                onClick={() => { setExpanded(previous => ({ ...previous, [kind]: !previous[kind] })) }}>
                {title}
              </Button>}
            <div id={groupId} className={css.catalogEntries} hidden={!open}>
              {entries.map(([key, value]) => {
                const commandId = kind === 'workspace' ? catalog.workspaces[key]?.producesCommand : key
                const available = kind === 'event' || kind === 'external' || !!commandId && selectableCommand(commandId, catalog)
                const draggable = mode === 'palette' && !disabled && available
                const input = { kind, contributionId: brandString<W.WorkflowContributionId>(key) }
                return (
                  <div
                    key={key}
                    className={css.catalogItem}
                    data-kind={kind}
                    data-draggable={draggable || undefined}
                    data-unavailable={!available || undefined}
                    draggable={draggable}
                    onDragStart={draggable ? (event) => { drag(event, input) } : undefined}
                  >
                    <div className={css.catalogItemRow}>
                      <Button
                        size="sm"
                        className={css.catalogItemButton}
                        icon={<span className={css.catalogItemBadge} data-kind={kind}><KindIcon kind={kind} /></span>}
                        disabled={disabled || !available}
                        onClick={() => { onSelect(input) }}
                      >
                        {label(value.nameKey, key)}
                      </Button>
                      {draggable && (
                        <span className={css.catalogDragHint} aria-hidden="true">
                          <IconDragHandleOutlineRegular size={12} />
                        </span>
                      )}
                    </div>
                    {!available && <p className={css.help}>
                      {t(commandId && catalog.commands[commandId] ? 'noCompensation' : 'unavailable')}
                    </p>}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}
