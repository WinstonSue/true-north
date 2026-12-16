/** A native shell overlay keeps the focus timer available while organizer pages change. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Button, DesignSelect, InlineNotice, Modal, Textarea } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type { createGrowthUiStore } from './store.ts'
import type { GrowthUiActions } from './types.ts'
import css from './Growth.module.css'

type Props = PropsRuntime<'shell.overlay'> &
  PropsStore<ReturnType<typeof createGrowthUiStore>> &
  PropsLocale<'trueNorthGrowth'> &
  InjectFace<GrowthUiActions>

/**
 * Render elapsed focus, association review and exact retry of an uncertain recording.
 * @param props - Root-owned timer store, native domain resource and command dispatcher.
 * @returns compact overlay and optional full review; no domain action completes a todo implicitly.
 */
export function GrowthTimerOverlay(props: Props) {
  const { t, actions } = props,
    timer = props.useStore(state => state.timer),
    [now, setNow] = useState(Date.now()),
    [discard, setDiscard] = useState(false),
    completionAttempt = useRef<G.GrowthCommandId>()
  const data = props.useResource<'true-north-growth'>('dsh-resource://true-north-growth/snapshot').value
  useEffect(() => {
    if (!timer || timer.resumedAt === null) return
    setNow(Date.now())
    const interval = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(interval)
    }
  }, [timer?.resumedAt])
  const elapsed = timer
    ? Math.min(
      timer.durationSeconds,
      Math.max(0, Math.floor((timer.elapsedMs + (timer.resumedAt === null ? 0 : now - timer.resumedAt)) / 1000)),
    )
    : 0
  const finish = useCallback(
    (finishedAt: number) => {
      if (!timer) return
      const durationSeconds = Math.min(
        timer.durationSeconds,
        Math.max(
          0,
          Math.floor((timer.elapsedMs + (timer.resumedAt === null ? 0 : finishedAt - timer.resumedAt)) / 1000),
        ),
      )
      const request = timer.request ?? {
        id: timer.id,
        command: {
          kind: 'recordTime',
          input: {
            startAt: new Date(finishedAt - durationSeconds * 1000).toISOString(),
            endAt: new Date(finishedAt).toISOString(),
            durationSeconds,
            source: timer.source,
            notes: timer.notes,
          },
        } as const,
      }
      void props.dispatch(request, 'timer', finishedAt)
    },
    [timer, props.dispatch],
  )
  useEffect(() => {
    if (
      timer &&
      timer.resumedAt !== null &&
      !timer.request &&
      !timer.busy &&
      elapsed >= timer.durationSeconds &&
      completionAttempt.current !== timer.id
    ) {
      completionAttempt.current = timer.id
      finish(timer.resumedAt + timer.durationSeconds * 1000 - timer.elapsedMs)
    }
  }, [timer, elapsed, finish])
  if (!timer || !timer.visible) return null
  const remaining = Math.max(0, timer.durationSeconds - elapsed)
  const clock = [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60]
    .map(value => String(value).padStart(2, '0'))
    .join(':')
  const source = timer.source,
    linked =
      source.kind === 'task'
        ? data?.tasks.find(row => row.id === source.id)
        : source.kind === 'todo'
          ? data?.todos.find(row => row.id === source.id)
          : undefined
  return (
    <>
      {!timer.expanded && (
        <aside className={css.timerMini} aria-label={t('timer')}>
          <span>{t(timer.resumedAt === null ? 'timerPaused' : 'timerRunning')}</span>
          <strong className={css.timerClock} data-running={timer.resumedAt !== null || undefined}>{clock}</strong>
          <Button
            size="sm"
            variant="outline"
            disabled={timer.busy || timer.request !== null}
            onClick={() => {
              if (timer.resumedAt === null) actions.resumeTimer(Date.now())
              else actions.pauseTimer(Date.now())
            }}
          >
            {t(timer.resumedAt === null ? (elapsed === 0 ? 'startTimer' : 'resume') : 'pause')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              actions.expandTimer(true)
            }}
          >
            {t('fullscreen')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={timer.busy || timer.request !== null}
            onClick={() => {
              actions.closeTimer()
            }}
          >
            {t('close')}
          </Button>
        </aside>
      )}
      <Modal
        open={timer.expanded}
        title={t('timer')}
        closeLabel={t(timer.resumedAt === null ? 'close' : 'minimize')}
        onClose={() => {
          actions.closeTimer()
        }}
      >
        <div className={css.form}>
          <p className={css.timerClock} data-running={timer.resumedAt !== null || undefined} role="timer">
            {clock}
          </p>
          <p className={css.help}>{t('timerHelp')}</p>
          {timer.locked ? (
            <p>
              {t('source')}: {linked?.name ?? t(source.kind === 'none' ? 'none' : 'missing')}
            </p>
          ) : (
            <label>
              {t('source')}
              <DesignSelect
                aria-label={t('source')}
                showSearch
                value={source.kind === 'none' ? '' : `${source.kind}/${source.id}`}
                disabled={timer.request !== null || timer.busy}
                options={[
                  { value: '', label: t('none') },
                  ...(data?.tasks.map(row => ({ value: `task/${row.id}`, label: `${t('task')}: ${row.name}` })) ?? []),
                  ...(data?.todos
                    .filter(row => row.status === 'todo' && row.planStartTime !== row.planEndTime)
                    .map(row => ({ value: `todo/${row.id}`, label: `${t('todo')}: ${row.name}` })) ?? []),
                ]}
                onChange={(value) => {
                  const [kind, id] = value.split('/'),
                    row =
                      kind === 'task'
                        ? data?.tasks.find(row => row.id === id)
                        : data?.todos.find(row => row.id === id)
                  actions.timerSource(
                    row && (kind === 'task' || kind === 'todo') ? { kind, id: row.id } : { kind: 'none' },
                  )
                }}
              />
            </label>
          )}
          <label>
            {t('notes')}
            <Textarea
              value={timer.notes}
              disabled={timer.busy || timer.request !== null}
              onChange={(event) => {
                actions.timerNotes(event.target.value)
              }}
            />
          </label>
          {timer.error && <InlineNotice tone="danger">{t(timer.error)}</InlineNotice>}
          <div className={css.formActions}>
            <Button
              variant="outline"
              tone="danger"
              disabled={timer.busy || timer.request !== null}
              onClick={() => {
                setDiscard(true)
              }}
            >
              {t('resetTimer')}
            </Button>
            <Button
              variant="outline"
              disabled={timer.busy || timer.request !== null}
              onClick={() => {
                if (timer.resumedAt === null) actions.resumeTimer(Date.now())
                else actions.pauseTimer(Date.now())
              }}
            >
              {t(timer.resumedAt === null ? (elapsed === 0 ? 'startTimer' : 'resume') : 'pause')}
            </Button>
            <Button
              variant="primary"
              disabled={timer.busy || (elapsed === 0 && timer.request === null)}
              onClick={() => {
                finish(Date.now())
              }}
            >
              {t(timer.request ? 'retry' : 'finishTimer')}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={discard}
        tone="warning"
        title={t('resetTimer')}
        closeLabel={t('close')}
        onClose={() => {
          setDiscard(false)
        }}
      >
        <div className={css.form}>
          <p>{t('discardTimerDescription')}</p>
          <div className={css.formActions}>
            <Button
              variant="outline"
              onClick={() => {
                setDiscard(false)
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              tone="danger"
              onClick={() => {
                actions.resetTimer(Date.now(), brandString<G.GrowthCommandId>(randomUUID()))
                setDiscard(false)
              }}
            >
              {t('resetTimer')}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
