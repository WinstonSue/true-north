/** Recorded expense-tool progress with localized process labels. */
import { useState } from 'react'
import { DisclosureRow, IconFlatListOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './ExpensePage.module.css'

/**
 * Display a native expense tool settlement and expandable diagnostic.
 * @param props - Native settlement and ledger-owned labels.
 * @returns an accessible tool process row.
 */
export function ExpenseToolRow(props: ToolCallViewProps & PropsLocale<'trueNorthExpense'>) {
  const [expanded, setExpanded] = useState(false)
  const error = props.phase === 'result' && props.block.isError ? props.block.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') : ''
  const running = props.phase === 'preparing' || props.phase === 'start'
  const read = props.block.name === 'read_expenses'
  return <DisclosureRow title={props.t(read ? 'toolRead' : 'toolSuggest')} icon={<IconFlatListOutlineRegular size={14} />} running={running}
    open={expanded && !!error} expandable={!!error} onToggle={() => { setExpanded(value => !value) }} expandOnRowClick
    collapsedContent={<span className={css.toolSummary}>{props.t(running ? 'toolRunning' : error ? 'toolFailed' : read ? 'toolReadDone' : 'toolProposed')}</span>}>
    <pre className={css.toolFailure}>{error}</pre>
  </DisclosureRow>
}
