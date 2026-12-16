/** Native directory and return controls keep business pages in their original main slots. */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineMedium,
  IconChevronRightOutlineRegular,
  IconPluginPinwheelOutlineRegular,
  PanelHeader,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { FactoryComponentPropsOf, HostObservable, InjectFace, PropsLocale, PropsRenderSlots,
  PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { BuiltinPluginEntry, createPluginDirectoryStore } from './plugins.ts'
import css from './PluginsPage.module.css'

/** Directory actions and its live registration projection. */
export interface PluginsPageActions {
  favorites?: ReturnType<typeof createFavorites>
  open: (panelId: MainPanelId) => void
  hooks: { entries: HostObservable<readonly BuiltinPluginEntry[]> }
}

type Props = PropsRuntime<'main'> & PropsLocale<'trueNorth'> & PropsRenderSlots<'trueNorth.plugins.icon'>
  & PropsStore<ReturnType<typeof createPluginDirectoryStore>> & InjectFace<PluginsPageActions>

/** @param props - Framework-owned directory state and rendering. @returns Native plugin directory rows. */
export function PluginsPage({ t, useEntries, useStore, open, renderSlot, favorites }: Props) {
  const prefs = useFavorites(favorites)
  const entries = useEntries(value => value)
  const focusPanelId = useStore(state => state.focusPanelId)
  const focusTarget = useRef<HTMLButtonElement>(null)
  useEffect(() => { focusTarget.current?.focus() }, [focusPanelId])
  return (
    <section className={css.page} aria-label={t('plugins.title')}>
      <PanelHeader title={t('plugins.title')} subtitle={t('plugins.description')} />
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <div className={css.group}>

            <ul className={css.list}>
              {entries.map(entry => (
                <li key={entry.panelId} className={css.item}>
                  <button
                    type="button"
                    className={css.row}
                    ref={entry.panelId === focusPanelId ? focusTarget : undefined}
                    aria-label={entry.title}
                    onClick={() => { open(entry.panelId) }}
                  >
                    <span className={css.iconTile} data-plugin={entry.panelId} aria-hidden="true">
                      {renderSlot('trueNorth.plugins.icon', { size: 22, active: false }, { entryKey: entry.panelId })}
                    </span>
                    <span className={css.rowBody}>
                      <span className={css.rowTitleLine}>
                        <span className={css.rowTitle}>{entry.title}</span>

                      </span>
                      <span className={css.rowDescription}>{entry.description}</span>
                    </span>
                    <span className={css.chevron} aria-hidden="true">
                      <IconChevronRightOutlineRegular size={16} />
                    </span>
                  </button>
                  {favorites && <button type="button" className={css.star}
                    aria-label={t(prefs.ids.includes(entry.panelId) ? 'plugins.remove' : 'plugins.add') + ' · ' + entry.title}
                    aria-pressed={prefs.ids.includes(entry.panelId)}
                    onClick={() => { favorites.toggle(entry.panelId) }}>
                    {prefs.ids.includes(entry.panelId) ? '★' : '☆'}
                  </button>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}

/** @param props - Native sidebar icon dimensions. @returns Existing plugin glyph. */
export function PluginsIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconPluginPinwheelOutlineRegular size={size} />
}

/** @param props - Domain-owned return action and shared locale. @returns A directory return control. */
export function BackToPlugins({ onBack, t }: FactoryComponentPropsOf<'trueNorth.plugins.back'> & PropsLocale<'trueNorth'>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={css.backButton}
      aria-label={t('plugins.back')}
      icon={<IconChevronLeftOutlineMedium size={14} />}
      onClick={onBack}
    >
      {t('plugins.title')}
    </Button>
  )
}

type Preferences = { ids: string[]; folded: boolean }
const initial: Preferences = { ids: ['true-north-growth', 'true-north-expense'], folded: false }
const key = 'trueNorth.favorites.v1'

/** Create one shared, device-local navigation preference source.
 * @returns Observable favorites and ordering actions.
 */
export function createFavorites() {
  let state = initial
  const listeners = new Set<() => void>()
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (value && typeof value === 'object' && 'ids' in value && Array.isArray(value.ids)
      && value.ids.every((id: unknown) => typeof id === 'string'))
      state = { ids: [...new Set<string>(value.ids)], folded: 'folded' in value && value.folded === true }
  } catch (error) { console.warn('Could not read favorites', error) }
  function save(next: Preferences) {
    state = next
    try { localStorage.setItem(key, JSON.stringify(state)) }
    catch (error) { console.warn('Could not persist favorites', error) }
    listeners.forEach((fn) => { fn() })
  }
  return {
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    read: () => state,
    fold: () => { save({ ...state, folded: !state.folded }) },
    toggle: (id: string) => {
      save({ ...state, ids: state.ids.includes(id) ? state.ids.filter(item => item !== id) : [...state.ids, id] })
    },
    move: (from: string, to: string) => {
      const ids = [...state.ids], i = ids.indexOf(from), j = ids.indexOf(to)
      if (i < 0 || j < 0 || i === j) return
      ids.splice(i, 1)
      ids.splice(j, 0, from)
      save({ ...state, ids })
    },
  }
}

function useFavorites(source: PluginsPageActions['favorites']) {
  return useSyncExternalStore(source?.subscribe ?? (() => () => {}), source?.read ?? (() => initial))
}

/** Render the personal navigation group.
 * @param props - Directory entries and shared navigation preferences.
 * @returns The group header and selected shortcuts.
 */
export function Favorites({ wide, favorites, all, open, useEntries, usePanelInfo, renderSlot, t }:
  PropsRuntime<'sidebar.directory'> & PropsLocale<'trueNorth'> & PropsRenderSlots<'trueNorth.favorites.icon'>
  & InjectFace<PluginsPageActions> & { favorites: ReturnType<typeof createFavorites>; all: () => void }) {
  const prefs = useFavorites(favorites)
  const entries = useEntries(value => value)
  const current = usePanelInfo(value => value.activePanelId)
  const directoryActive = current === 'plugins' || entries.some(entry => entry.panelId === current && (prefs.folded || !prefs.ids.includes(entry.panelId)))
  const rows = prefs.ids.flatMap(id => entries.filter(entry => entry.panelId === id))
  return <div className={wide ? css.favorites : css.favoritesRail}>
    {wide ? <div className={css.groupBar}>
      <button type="button" className={css.groupToggle} aria-expanded={!prefs.folded} onClick={favorites.fold}>
        {t('plugins.favorites')} <IconChevronDownOutlineRegular size={12} />
      </button>
      <button type="button" className={css.groupAll} aria-label={t('plugins.title')} aria-current={directoryActive ? 'page' : undefined} onClick={all}>{t('plugins.all')} <IconChevronRightOutlineRegular size={12} /></button>
    </div> : <Tooltip label={t('plugins.title')}><button type="button" className={css.railButton} aria-label={t('plugins.title')} aria-current={directoryActive ? 'page' : undefined} onClick={all}>
      <IconPluginPinwheelOutlineRegular size={18} />
    </button></Tooltip>}
    {(!wide || !prefs.folded) && rows.map((entry, i) => <Tooltip key={entry.panelId} label={entry.title} disabled={wide}>
      <button type="button" className={wide ? css.favoriteRow : css.railButton} aria-label={entry.title} aria-current={current === entry.panelId ? 'page' : undefined}
        draggable={wide} onDragStart={(event) => { event.dataTransfer.setData('application/x-favorite', entry.panelId) }}
        onDragOver={(event) => { event.preventDefault() }}
        onDrop={(event) => { event.preventDefault(); favorites.move(event.dataTransfer.getData('application/x-favorite'), entry.panelId) }}
        onKeyDown={(event) => {
          const next = rows[i + (event.key === 'ArrowUp' ? -1 : 1)]
          if (event.altKey && next && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault()
            favorites.move(entry.panelId, next.panelId)
          }
        }}
        onClick={() => { open(entry.panelId) }}>
        <span className={css.favoriteIcon}>{renderSlot('trueNorth.favorites.icon', { size: wide ? 16 : 18, active: current === entry.panelId }, { entryKey: entry.panelId })}</span>
        {wide && <span className={css.favoriteLabel}>{entry.title}</span>}
      </button>
    </Tooltip>)}
  </div>
}
