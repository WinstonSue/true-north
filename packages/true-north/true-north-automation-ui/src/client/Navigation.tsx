/** Common navigation contributes through each owning panel's declared header slot. */
import { PanelHeader } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { AutomationTab } from './store.ts'
import css from './Automation.module.css'

/**
 * Select an automation panel without replacing its retained draft state.
 * @param props - Current section and native view navigation.
 * @returns the shared automation top chrome header and five section tabs.
 */
export function AutomationNavigation({ active, open, t }: PropsLocale<'trueNorthAutomation'> & { active: AutomationTab; open: (tab: AutomationTab) => void }) {
  const items: readonly { id: AutomationTab; label: string }[] = [
    { id: 'tasks', label: t('tasks') },
    { id: 'workflows', label: t('workflows') },
    { id: 'rules', label: t('rules') },
    { id: 'operations', label: t('operations') },
    { id: 'connections', label: t('connections') },
  ]
  return (
    <PanelHeader
      title={t('title')}
      subtitle={t('description')}
      tabs={(
        <nav className={css.shellNav} aria-label={t('title')}>
          {items.map(item => (
            <button
              key={item.id}
              type="button"
              className={active === item.id ? `${css.shellTab} ${css.shellTabActive}` : css.shellTab}
              aria-current={active === item.id ? 'page' : undefined}
              onClick={() => { open(item.id) }}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}
    />
  )
}

