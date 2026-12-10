import { StateDot, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import logo from './assets/logo.svg'
import styles from './Brand.module.css'

/** Render the existing compass artwork at the size requested by the sidebar.
 * @param props - Sidebar mark presentation.
 * @returns the decorative product mark.
 */
export function TrueNorthBrandMark({ size }: PropsRuntime<'sidebar.brand.mark'>) {
  return <img src={logo} alt="" width={size} height={size} />
}

/** Render the localized product name.
 * @param props - Locale share supplied by the slot renderer.
 * @returns the product wordmark.
 */
export function TrueNorthBrandName({ t }: PropsLocale<'trueNorth'>) {
  return <span className={styles.name}>{t('name')}</span>
}

/** Render the True North compass artwork at the size requested by the blank-session hero.
 * @param props - Hero brand-mark presentation.
 * @returns the decorative hero mark.
 */
export function TrueNorthHeroBrandMark({ size }: PropsRuntime<'conversation.hero.brand.mark'>) {
  return <img src={logo} alt="" width={size} height={size} className={styles.heroMark} />
}

/** Render the localized product title in the blank-session hero without a preview badge.
 * @param props - Locale share supplied by the slot renderer.
 * @returns the hero title.
 */
export function TrueNorthHeroBrandTitle({ t }: PropsLocale<'trueNorth'>) {
  return <span>{t('name')}</span>
}

/** Render the True North running-turn indicator in place of the default whale status.
 * @param props - Running turn timing, holding state, and locale translator.
 * @returns the accessible status and shimmer indicator.
 */
export function TrueNorthRunningIndicator({
  durationText, holding, t,
}: PropsRuntime<'conversation.chat.running.indicator'> & PropsLocale<'trueNorth'>) {
  const label = durationText === undefined
    ? t('chat.thinking')
    : t('chat.thinkingFor', { duration: durationText })
  return (
    <>
      {holding ? null : (
        <span className={styles.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">
          {t('chat.thinking')}
        </span>
      )}
      <span className={styles.runningContent}>
        <StateDot state="ongoing" />
        <TextShimmer active={!holding} className={styles.runningText}>{label}</TextShimmer>
      </span>
    </>
  )
}
