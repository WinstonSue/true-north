/** Existing Shell and Subagent forms hosted by the product Settings page. */
import { IconSlidersTwoOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import css from './AgentToolsSettings.module.css'

/** One available settings contribution with its locale-owned title. */
export interface AgentToolSettingsEntry {
  readonly id: string
  readonly label: string
}

/** Product-owned subscriptions; each original form retains its own state and writes. */
export interface AgentToolsSettingsInjected {
  readonly hooks: { readonly items: HostObservable<readonly AgentToolSettingsEntry[]> }
}

type Props = PropsRuntime<'settings.section'> & PropsRenderSlots<'plugins.item'> & InjectFace<AgentToolsSettingsInjected>

/**
 * Render the settings navigation icon for Agent tools.
 * @param props - Slot-supplied icon dimensions.
 * @returns Sliders glyph matching settings rail stroke weight.
 */
export function AgentToolsSectionIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <IconSlidersTwoOutlineMedium size={size} />
}

/**
 * Render the existing forms without plugin installation or management controls.
 * @param props - Available contributions and the slot renderer.
 * @returns Settings sections with independent save controls.
 */
export function AgentToolsSettings({ useItems, renderSlot }: Props) {
  const items = useItems(value => value)
  return <div className={css.page}>
    {items.map(item => <section key={item.id} className={css.section} aria-labelledby={`agent-tools-${item.id}`}>
      <h2 className={css.title} id={`agent-tools-${item.id}`}>{item.label}</h2>
      {renderSlot('plugins.item', { view: 'page' }, { only: item.id })}
    </section>)}
  </div>
}
