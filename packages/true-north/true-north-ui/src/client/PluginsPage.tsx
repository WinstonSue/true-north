/** Native directory and return controls keep business pages in their original main slots. */
import { useEffect, useRef } from 'react'
import {
  Button,
  IconChevronLeftOutlineMedium,
  IconChevronRightOutlineRegular,
  IconPluginPinwheelOutlineRegular,
  PanelHeader,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { FactoryComponentPropsOf, HostObservable, InjectFace, PropsLocale, PropsRenderSlots,
  PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { BuiltinPluginEntry, createPluginDirectoryStore } from './plugins.ts'
import css from './PluginsPage.module.css'

/** Directory actions and its live registration projection. */
export interface PluginsPageActions {
  open: (panelId: MainPanelId) => void
  hooks: { entries: HostObservable<readonly BuiltinPluginEntry[]> }
}

type Props = PropsRuntime<'main'> & PropsLocale<'trueNorth'> & PropsRenderSlots<'trueNorth.plugins.icon'>
  & PropsStore<ReturnType<typeof createPluginDirectoryStore>> & InjectFace<PluginsPageActions>

/** @param props - Framework-owned directory state and rendering. @returns Native plugin directory rows. */
export function PluginsPage({ t, useEntries, useStore, open, renderSlot }: Props) {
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
            <h2 className={css.groupTitle}>{t('plugins.builtinGroup')}</h2>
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
                        <Tag tone="neutral" className={css.builtinTag}>{t('plugins.builtin')}</Tag>
                      </span>
                      <span className={css.rowDescription}>{entry.description}</span>
                    </span>
                    <span className={css.chevron} aria-hidden="true">
                      <IconChevronRightOutlineRegular size={16} />
                    </span>
                  </button>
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
