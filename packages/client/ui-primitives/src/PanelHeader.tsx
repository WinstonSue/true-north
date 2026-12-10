/** Shared top chrome header for global panels and workspace pages. */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import css from './PanelHeader.module.css'

/** Props for the shared top panel chrome bar. */
export interface PanelHeaderProps {
  /** Primary page heading rendered in the top chrome row. */
  readonly title: ReactNode
  /** Optional concise secondary description shown beside the title when width allows. */
  readonly subtitle?: ReactNode | undefined
  /** Optional leading back navigation control (such as a parent-page link). */
  readonly back?: ReactNode | undefined
  /** Optional right-aligned page actions aligned to the top chrome row. */
  readonly actions?: ReactNode | undefined
  /** Optional section navigation tabs rendered on the lower row of the chrome header. */
  readonly tabs?: ReactNode | undefined
  /** Optional extra class name on the outer header element. */
  readonly className?: string | undefined
}

/**
 * Render the fixed top chrome header shared by global panels and workspace pages.
 * @param props - Title, optional back link, subtitle, actions, and lower tab strip.
 * @returns The panel header landmark with window-drag and frame-clearance alignment.
 */
export function PanelHeader({
  title, subtitle, back, actions, tabs, className,
}: PanelHeaderProps): ReactNode {
  return (
    <header
      className={clsx(css.header, tabs !== undefined && css.withTabs, className)}
      data-panel-header
      data-window-drag
    >
      <div className={css.topRow}>
        <div className={css.leading}>
          {back !== undefined ? (
            <>
              <span className={css.back}>{back}</span>
              <span className={css.crumbSep} aria-hidden="true">/</span>
            </>
          ) : null}
          <h1 className={css.title}>{title}</h1>
          {subtitle !== undefined ? <p className={css.subtitle}>{subtitle}</p> : null}
        </div>
        {actions !== undefined ? <div className={css.actions}>{actions}</div> : null}
      </div>
      {tabs !== undefined ? <div className={css.tabsRow}>{tabs}</div> : null}
    </header>
  )
}
