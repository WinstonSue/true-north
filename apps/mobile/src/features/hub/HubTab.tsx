/** Mobile Modules tab: 2-column entry grid aligned 1:1 with True North desktop modules, accents, icons, and Home pinning. */
import { useMobileApp } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import { TopBar } from '../../ui/Components.tsx'
import { IconStar } from '../../ui/Icons.tsx'
import { renderModuleIcon } from '../home/HomeTab.tsx'
import { MOBILE_MODULES, usePinnedModules, type MobileModuleId } from './modules.ts'

export function HubTab() {
  const { t } = useMobileApp()
  const { openDetail, stack } = useMobileNavigation()
  const selected = stack.at(-1)
  const { isPinned, togglePin } = usePinnedModules()

  const openModule = (id: MobileModuleId): void => {
    switch (id) {
      case 'growth': openDetail({ kind: 'growth' }); break
      case 'expense': openDetail({ kind: 'expense' }); break
      case 'inventory': openDetail({ kind: 'inventory' }); break
      case 'library': openDetail({ kind: 'library' }); break
      case 'travel': openDetail({ kind: 'travel' }); break
      case 'accounts': openDetail({ kind: 'accounts' }); break
      case 'automation': openDetail({ kind: 'automation' }); break
    }
  }

  return (
    <div className="tnm-page">
      <TopBar title={t('hubTitle')} subtitle={t('hubSubtitle')} />
      <div className="tnm-scroll tnm-scroll-tab">
        <div className="tnm-hub-grid">
          {MOBILE_MODULES.map((mod) => {
            const pinned = isPinned(mod.id)
            const title = t(mod.titleKey)
            return (
              <div key={mod.id} className="tnm-hub-card-wrap" data-dsw-accent={mod.accent}>
                <button
                  type="button"
                  className="tnm-hub-card"
                  aria-current={selected?.kind === mod.id ? 'true' : undefined}
                  onClick={() => { openModule(mod.id) }}
                >
                  <div className="tnm-hub-icon">{renderModuleIcon(mod.id)}</div>
                  <div className="tnm-stack" style={{ gap: 3 }}>
                    <span className="tnm-title-md">{title}</span>
                    <span className="tnm-meta">{t(mod.descKey)}</span>
                  </div>
                </button>
                <button
                  type="button"
                  className="tnm-hub-star-btn"
                  data-pinned={pinned ? 'true' : undefined}
                  aria-pressed={pinned}
                  aria-label={`${t(pinned ? 'homeUnpinModule' : 'homePinModule')} · ${title}`}
                  onClick={() => { togglePin(mod.id) }}
                >
                  <IconStar size={15} filled={pinned} />
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
