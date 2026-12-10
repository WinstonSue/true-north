/** Localized native tool rows; suggestion values are reviewed in their independent Chat cards. */
import { useState } from 'react'
import { DisclosureRow, IconArchiveOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './InventoryPage.module.css'

/**
 * Display recorded tool progress with expandable failures.
 * @param props - Native tool settlement and inventory-owned copy.
 * @returns one accessible process row.
 */
export function InventoryToolRow(props: ToolCallViewProps & PropsLocale<'trueNorthInventory'>) {
  const [expanded, setExpanded] = useState(false)
  const error = props.phase === 'result' && props.block.isError
    ? props.block.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') : ''
  const running = props.phase === 'preparing' || props.phase === 'start'
  const tool = props.block.name
  return <DisclosureRow title={props.t(tool === 'read_inventory' ? 'toolRead' : tool === 'suggest_item' ? 'toolItem' : 'toolMovement')}
    icon={<IconArchiveOutlineRegular size={14} />} running={running} open={expanded && !!error} expandable={!!error}
    onToggle={() => { setExpanded(value => !value) }} expandOnRowClick
    collapsedContent={<span className={css.toolSummary}>{props.t(running ? 'toolRunning' : error ? 'toolFailed' : tool === 'read_inventory' ? 'toolReadDone' : 'toolProposed')}</span>}>
    <pre className={css.toolFailure}>{error}</pre>
  </DisclosureRow>
}
