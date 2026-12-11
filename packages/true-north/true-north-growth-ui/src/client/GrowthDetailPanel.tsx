/** Selected-record detail inspector, linked items, and workflow summary for Growth views. */
import type { ReactNode, RefObject } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { createGrowthUiStore } from './store.ts'
import type { GrowthPageActions } from './types.ts'
import { editGrowth, localInput } from './model.ts'
import { RecordFacts } from './RecordFacts.tsx'
import { TaskTree } from './TaskTree.tsx'
import { WorkflowAssociationSummary } from './WorkflowFields.tsx'
import { growthAssociation, pendingTodoWorkspaces } from './workflow.ts'
import { related, type GrowthRecord } from './page-helpers.ts'
import css from './Growth.module.css'

type StoreActions = PropsStore<ReturnType<typeof createGrowthUiStore>>['actions']
type Text = PropsLocale<'trueNorthGrowth'>['t']

/**
 * Render the detail panel for the currently selected Growth record, including hierarchy and links.
 * @param props - Active snapshot, selected record, view mode, refs, and row action renderers.
 * @returns Detail inspector section with facts, quick actions, related links, and workflow status.
 */
export function GrowthDetailPanel({
  data,
  collection,
  view,
  selectedRecord,
  selectedTask,
  timeZone,
  workflowData,
  workflow,
  taskHeading,
  actions,
  open,
  addChild,
  renderDecomposition,
  renderTransitions,
  renderTimer,
  renderDelete,
  t,
}: {
  data: G.GrowthSnapshot
  collection: G.GrowthCollection
  view: 'list' | 'board' | 'mindMap' | 'overview'
  selectedRecord: GrowthRecord
  selectedTask: G.GrowthTask | undefined
  timeZone: string
  workflowData: W.WorkflowSnapshot | undefined
  workflow: GrowthPageActions['workflow']
  taskHeading: RefObject<HTMLHeadingElement>
  actions: StoreActions
  open: (row: GrowthRecord) => void
  addChild: (goal: G.GrowthGoal) => void
  renderDecomposition: (row: GrowthRecord) => ReactNode
  renderTransitions: (row: GrowthRecord) => ReactNode
  renderTimer: (row: GrowthRecord) => ReactNode
  renderDelete: (row: GrowthRecord) => ReactNode
  t: Text
}) {
  return (
    <section className={selectedTask ? `${css.detail} ${css.taskDetail}` : css.detail} aria-label={t('source')}>
      {selectedTask && (
        <TaskTree
          tasks={data.tasks}
          selected={selectedTask}
          select={(id) => {
            actions.selectRecord('tasks', id)
          }}
          t={t}
        />
      )}
      <div className={css.detailBody}>
        {!(collection === 'goals' && view === 'overview') && (
          <>
            <h2 ref={selectedTask ? taskHeading : undefined} tabIndex={selectedTask ? -1 : undefined}>
              {'name' in selectedRecord ? selectedRecord.name : t('focusRecord')}
            </h2>
            <p className={css.help}>
              {'description' in selectedRecord ? selectedRecord.description : selectedRecord.notes}
            </p>
            <RecordFacts record={selectedRecord} timeZone={timeZone} t={t} />
            <div className={css.actions}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  open(selectedRecord)
                }}
              >
                {t('edit')}
              </Button>
              {collection === 'goals' && 'type' in selectedRecord && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      addChild(selectedRecord)
                    }}
                  >
                    {t('addChild')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      actions.edit({
                        ...editGrowth('tasks'),
                        parent: `goal/${selectedRecord.id}`,
                        startAt: localInput(selectedRecord.startAt),
                        endAt: localInput(selectedRecord.endAt),
                        importance: String(selectedRecord.importance),
                        difficulty: String(selectedRecord.difficulty),
                      })
                    }}
                  >
                    {t('addItem', { item: t('task') })}
                  </Button>
                </>
              )}
              {collection === 'tasks' && 'goalId' in selectedRecord && (
                <>
                  {renderDecomposition(selectedRecord)}
                  {renderTransitions(selectedRecord)}
                  {renderTimer(selectedRecord)}
                  {renderDelete(selectedRecord)}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      actions.edit({
                        ...editGrowth('todos'),
                        source: `task/${selectedRecord.id}`,
                        importance: String(selectedRecord.importance),
                      })
                    }}
                  >
                    {t('addItem', { item: t('todo') })}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      actions.edit({
                        ...editGrowth('tasks'),
                        parent: `task/${selectedRecord.id}`,
                        startAt: localInput(selectedRecord.startAt),
                        endAt: localInput(selectedRecord.endAt),
                        importance: String(selectedRecord.importance),
                        difficulty: String(selectedRecord.difficulty),
                      })
                    }}
                  >
                    {t('addChildTask')}
                  </Button>
                </>
              )}
            </div>
          </>
        )}
        <div className={css.links}>
          {related(data, collection, selectedRecord)
            .filter(link => !selectedTask || link.collection !== 'tasks')
            .map(({ collection: linkCollection, record }) => (
              <button
                key={`${linkCollection}/${record.id}`}
                type="button"
                onClick={() => {
                  actions.openTarget(linkCollection, record.id)
                }}
              >
                {t(linkCollection)} · {'name' in record ? record.name : record.notes || t('focusRecord')}
              </button>
            ))}
        </div>
        {(collection === 'todos' || collection === 'repeats') && (
          <WorkflowAssociationSummary
            label={workflow.label}
            data={workflowData}
            association={workflowData ? growthAssociation(workflowData, collection, selectedRecord.id) : undefined}
            t={t}
            open={(id) => {
              void workflow.openAssociation(id).then(
                (opened) => {
                  if (!opened) actions.invalid('workflowUnavailable')
                },
                () => {
                  actions.invalid('workflowReadFailed')
                },
              )
            }}
          />
        )}
        {workflowData &&
          collection === 'todos' &&
          pendingTodoWorkspaces(workflowData, [selectedRecord.id]).length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (!workflow.openPending()) actions.invalid('workflowUnavailable')
            }}
          >
            {t('workflowPending')}
          </Button>
        )}
      </div>
    </section>
  )
}
