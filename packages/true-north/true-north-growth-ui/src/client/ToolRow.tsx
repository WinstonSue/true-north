/** Localized native process rows remain separate from independently confirmed suggestion cards. */
import { useState } from 'react'
import { DisclosureRow, IconGoalOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './Growth.module.css'

/**
 * Present logged Growth tool progress and expandable failures without owning suggestion state.
 * @param props - Recorded native call settlement and typed domain copy.
 * @returns accessible disclosure row.
 */
export function GrowthToolRow(props: ToolCallViewProps & PropsLocale<'trueNorthGrowth'>) {
  const [expanded, setExpanded] = useState(false),
    name = props.block.name
  const running = props.phase === 'preparing' || props.phase === 'start'
  const error =
    props.phase === 'result' && props.block.isError
      ? props.block.content.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('\n')
      : ''
  const read =
    name === 'get_growth_goal' || name === 'get_growth_task' || name === 'search_goals' || name === 'search_tasks'
  return (
    <DisclosureRow
      title={props.t(
        name.startsWith('search_')
          ? 'toolSearch'
          : name.startsWith('get_')
            ? 'toolRead'
            : name === 'suggest_growth_task'
              ? 'toolTask'
              : name === 'suggest_repeat_todo'
                ? 'toolRepeat'
                : name === 'suggest_growth_goal'
                  ? 'toolGoal'
                  : name === 'suggest_habit'
                    ? 'toolHabit'
                    : name === 'suggest_todo'
                      ? 'toolTodo'
                      : 'toolDecompose',
      )}
      icon={<IconGoalOutlineRegular size={14} />}
      running={running}
      open={expanded && Boolean(error)}
      expandable={Boolean(error)}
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
