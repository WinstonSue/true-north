/** Open the global Workbench from the frame's top-right chrome seat while collapsed. */
import { Button, IconPanelLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { createSidebarRightStore } from '../stores.ts'
import { WORKBENCH } from '../surface.ts'
import css from './ExpandButton.module.css'

type WorkbenchToggleProps = PropsStore<ReturnType<typeof createSidebarRightStore>> & PropsLocale<'sidebarRight'>
  & InjectFace<{ toggle: () => void; hooks: { shortcuts: HostObservable<readonly ShortcutCatalogEntry[]> } }>

/** @param props - Workbench presentation state and its toggle. @returns the top-right opener while collapsed, or null while expanded. */
export function WorkbenchToggle({ useStore, toggle, t, useShortcuts }: WorkbenchToggleProps) {
  const expanded = useStore(state => state.bySession[WORKBENCH]?.layout.expanded ?? false)
  const shortcut = useShortcuts(entries => entries.find(entry => entry.id === 'sidebar.right.toggle'))
  if (expanded) return null
  const label = t('workbench.open')
  return <Tooltip label={label} side="bottom" shortcutKeys={shortcut?.keys}>
    <Button size="sm" className={css.button} aria-label={label} aria-expanded={false}
      aria-controls="sidebar-workbench" aria-keyshortcuts={shortcut?.aria} data-sidebar-workbench-toggle onClick={toggle}>
      <IconPanelLeftOutlineRegular className={css.icon} />
    </Button>
  </Tooltip>
}
