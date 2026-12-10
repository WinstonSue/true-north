/** Localized native travel-tool progress and persisted diagnostic details. */
import { useState } from 'react'
import { DisclosureRow, IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './Travel.module.css'
/**
 * Present persisted travel tool calls and settlement through native controls.
 * @param props - Native tool settlement and locale-owned labels.
 * @returns an accessible read or proposal row without mutation controls.
 */
export function TravelToolRow(props: ToolCallViewProps & PropsLocale<'trueNorthTravel'>) {
  const [expanded, setExpanded] = useState(false), read = props.block.name === 'read_travel', running = props.phase === 'preparing'
        || props.phase === 'start'
  const error = props.phase === 'result'
        && props.block.isError
    ? props.block.content.flatMap(block => block.type === 'text'
      ? [
        block.text,
      ]
      : []).join('\n')
    : ''
  return <DisclosureRow title={props.t(read
    ? 'toolRead'
    : 'toolSuggest')} icon={<IconGlobeOutlineRegular size={14}/>} running={running} open={expanded
            && !!error} expandable={!!error} onToggle={() => {
    setExpanded(value => !value)
  }} expandOnRowClick collapsedContent={<span className={css.help}>{props.t(running
    ? 'toolRunning'
    : error
      ? 'toolFailed'
      : read
        ? 'toolReadDone'
        : 'toolProposed')}</span>}><pre className={css.toolFailure}>{error}</pre></DisclosureRow>
}
