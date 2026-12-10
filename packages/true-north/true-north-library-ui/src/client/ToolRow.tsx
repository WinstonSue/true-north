/** Localized process labels over ordinary persisted Library tool settlements. */
import { useState } from 'react'
import { DisclosureRow, IconFolderOpenOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './LibraryPage.module.css'
/** @param props - Native tool call or settlement and locale. @returns an expandable failure row without another outcome cache. */
export function LibraryToolRow(props: ToolCallViewProps & PropsLocale<'trueNorthLibrary'>) {
  const [expanded, setExpanded] = useState(false)
  const error =
    props.phase === 'result' && props.block.isError
      ? props.block.content.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('\n')
      : ''
  const running = props.phase === 'preparing' || props.phase === 'start',
    read = props.block.name === 'read_library'
  return (
    <DisclosureRow
      title={props.t(read ? 'toolRead' : 'toolSuggest')}
      icon={<IconFolderOpenOutlineRegular size={14} />}
      running={running}
      open={expanded && !!error}
      expandable={!!error}
      onToggle={() => {
        setExpanded(value => !value)
      }}
      expandOnRowClick
      collapsedContent={
        <span className={css.toolSummary}>
          {props.t(running ? 'toolRunning' : error ? 'toolFailed' : read ? 'toolReadDone' : 'toolProposed')}
        </span>
      }
    >
      <pre className={css.toolFailure}>{error}</pre>
    </DisclosureRow>
  )
}
