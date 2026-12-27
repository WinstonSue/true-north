import { useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { ScheduleEntry, ScheduleTiming } from '@deepseek-ai/dsh-schedule/client'
import type {
  WorkflowDefinition,
  WorkflowDefinitionGraph,
  WorkflowDefinitionId,
  WorkflowPlan,
  WorkflowSnapshot,
} from '@deepseek-ai/dsh-true-north-workflow/types'
import { en, zh } from '@deepseek-ai/dsh-true-north-client-core/workflow'
import { en as autoEn, zh as autoZh } from '@deepseek-ai/dsh-true-north-client-core/automation'
import { en as growthEn, zh as growthZh } from '@deepseek-ai/dsh-true-north-client-core/growth'
import { useDomainTranslator, useMobileApp, useMobileRuntime } from '../../runtime/app-controller.tsx'
import { BottomSheet, Button } from '../../ui/Components.tsx'

/** Edit timing separately from delivery settings, preserving times for untouched schedule kinds. */
export function ScheduleManager({ entries, refresh }: { entries: readonly ScheduleEntry[]; refresh: () => void }) {
  const runtime = useMobileRuntime()
  const { t, pushToast } = useMobileApp()
  const tw = useDomainTranslator(en, zh)
  const ta = useDomainTranslator(autoEn, autoZh)
  const tg = useDomainTranslator(growthEn, growthZh)
  const [draft, setDraft] = useState<{
    row?: ScheduleEntry
    title: string
    prompt: string
    time: string
    zone: string
    retime: boolean
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  function open(row?: ScheduleEntry) {
    setDeleting(false)
    setDraft({
      ...(row ? { row } : {}),
      title: row?.title ?? '',
      prompt: row && 'prompt' in row ? row.prompt : '',
      time: row?.kind === 'daily' ? row.time.slice(0, 8) : '09:00:00',
      zone: row && 'timeZone' in row ? row.timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone,
      retime: !row,
    })
  }
  async function submit(action: 'toggle' | 'save' | 'delete') {
    if (!runtime || !draft) return
    const { row, title, prompt, time, zone, retime } = draft
    const timing: ScheduleTiming = {
      kind: 'daily',
      daily: { time: time.length === 5 ? time + ':00' : time, time_zone: zone },
    }
    setBusy(true)
    try {
      const service = runtime.ctx.remote.schedule
      const result = row
        ? await service.edit(
          action === 'delete'
            ? { action: 'delete', id: row.id, expectedUpdatedAt: row.updatedAt ?? null }
            : {
              action: 'update',
              id: row.id,
              expectedUpdatedAt: row.updatedAt ?? null,
              patch:
                    action === 'toggle'
                      ? { active: row.status !== 'active' }
                      : { title, ...('prompt' in row ? { prompt } : {}), ...(retime ? { timing } : {}) },
            },
        )
        : await service.create({ title, prompt, timing })
      if (!result.ok) throw new Error(result.error.message)
      if ('code' in result.value) throw new Error(t('recordConflict'))
      setDraft(null)
      refresh()
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : tw('scheduleFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button onClick={() => open()}>{tw('createSchedule')}</Button>
      {entries.length > 0 && (
        <select
          className="tnm-input"
          value=""
          onChange={(e) => {
            const row = entries.find(entry => entry.id === e.target.value)
            if (row) open(row)
          }}
        >
          <option value="">{t('edit')}</option>
          {entries.map(row => (
            <option key={row.id} value={row.id}>
              {row.title}
            </option>
          ))}
        </select>
      )}
      <BottomSheet open={!!draft} title={tw('scheduledTasks')} onClose={() => setDraft(null)}>
        {draft && (
          <div className="tnm-stack">
            <label>
              {tw('scheduleName')}
              <input
                className="tnm-input"
                value={draft.title}
                onChange={e => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            {(!draft.row || 'prompt' in draft.row) && (
              <label>
                {ta('instructions')}
                <textarea
                  className="tnm-textarea"
                  value={draft.prompt}
                  onChange={e => setDraft({ ...draft, prompt: e.target.value })}
                />
              </label>
            )}
            {draft.row && (
              <div className="tnm-meta">
                {draft.row.kind} · {new Date(draft.row.scheduledAt).toLocaleString()}
              </div>
            )}
            {draft.row && (
              <label>
                <input
                  type="checkbox"
                  checked={draft.retime}
                  onChange={e => setDraft({ ...draft, retime: e.target.checked })}
                />
                {t('edit')} · {tg('daily')}
              </label>
            )}
            {draft.retime && (
              <label>
                {tg('daily')} · {draft.zone}
                <input
                  className="tnm-input"
                  type="time"
                  step={1}
                  value={draft.time}
                  onChange={e => setDraft({ ...draft, time: e.target.value })}
                />
              </label>
            )}
            {draft.row && (
              <div className="tnm-row-wrap">
                <Button
                  disabled={busy}
                  onClick={() => {
                    void submit('toggle')
                  }}
                >
                  {ta(draft.row.status === 'active' ? 'pause' : 'resume')}
                </Button>
                <Button disabled={busy} variant="secondary" onClick={() => setDeleting(!deleting)}>
                  {deleting ? t('cancel') : t('delete')}
                </Button>
              </div>
            )}
            <Button
              disabled={busy}
              variant={deleting ? 'danger' : 'primary'}
              onClick={() => {
                void submit(deleting ? 'delete' : 'save')
              }}
            >
              {deleting ? t('confirmDelete') : t('save')}
            </Button>
          </div>
        )}
      </BottomSheet>
    </>
  )
}

interface DefinitionDraft {
  id: WorkflowDefinitionId
  revision: number | null
  title: string
  description: string
  graph: WorkflowDefinitionGraph
}

/** Draft updates, publication and rollback each require their own reviewed revision. */
export function WorkflowManager({ data }: { data: WorkflowSnapshot }) {
  const { t, pushToast } = useMobileApp()
  const tw = useDomainTranslator(en, zh)
  const runtime = useMobileRuntime()
  const [draft, setDraft] = useState<DefinitionDraft | null>(null)
  const [publish, setPublish] = useState<WorkflowDefinition | null>(null)
  const [rollback, setRollback] = useState<WorkflowPlan | null>(null)
  const [busy, setBusy] = useState(false)
  function close() {
    setDraft(null)
    setRollback(null)
    setPublish(null)
  }
  async function submit() {
    if (!runtime) return
    const service = runtime.ctx.remote.trueNorthWorkflow
    setBusy(true)
    try {
      const result = rollback
        ? await service.rollback(rollback.id, rollback.revision, true)
        : publish
          ? await service.publishDefinition(publish.id, publish.revision)
          : draft
            ? await (draft.revision === null
              ? service.createDefinition({
                id: draft.id,
                title: draft.title,
                description: draft.description,
                graph: draft.graph,
              })
              : service.saveDefinition(draft.id, draft.revision, {
                title: draft.title,
                description: draft.description,
                graph: draft.graph,
              }))
            : null
      if (!result) return
      if (!result.ok) throw new Error(result.error.message)
      if (!['updated', 'applied', 'noop'].includes(result.value.status))
        throw new Error(result.value.status === 'conflict' ? t('recordConflict') : tw('validation'))
      close()
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {Object.keys(data.catalog.templates).length > 0 && (
        <select
          value=""
          className="tnm-input"
          onChange={(e) => {
            const template = data.catalog.templates[e.target.value]
            if (template)
              setDraft({
                id: brandString<WorkflowDefinitionId>(randomUUID()),
                revision: null,
                title: e.target.value,
                description: '',
                graph: template.graph,
              })
          }}
        >
          <option value="">{tw('new')}</option>
          {Object.keys(data.catalog.templates).map(key => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </select>
      )}
      {data.definitions.map(row => (
        <div key={row.id} className="tnm-card tnm-stack">
          <strong>{row.title}</strong>
          <div className="tnm-meta">{row.description}</div>
          <div className="tnm-row-wrap">
            <Button size="sm" onClick={() => setDraft(row)}>
              {t('edit')}
            </Button>
            <Button size="sm" onClick={() => setPublish(row)}>
              {tw('publish')}
            </Button>
          </div>
        </div>
      ))}
      {data.deliveryProblems.map(problem => (
        <div className="tnm-card" key={problem.eventId}>
          {problem.message}
          <Button
            disabled={busy}
            onClick={async () => {
              if (!runtime) return
              setBusy(true)
              try {
                const result = await runtime.ctx.remote.trueNorthWorkflow.retryDelivery(problem.eventId)
                if (!result.ok || !result.value) pushToast(t('settingsOperationFailed'), 'danger')
              } catch (_error) {
                pushToast(t('settingsOperationFailed'), 'danger')
              } finally {
                setBusy(false)
              }
            }}
          >
            {tw('retryDelivery')}
          </Button>
        </div>
      ))}
      {data.plans.map(row => (
        <div key={row.id} className="tnm-card tnm-stack">
          <strong>
            {new Date(row.startedAt).toLocaleString()} · {row.status}
          </strong>
          {data.nodes
            .filter(node => node.planId === row.id)
            .map(node => (
              <div className="tnm-meta" key={node.nodeKey}>
                {node.nodeKey} · {node.status}
              </div>
            ))}
          {(row.status === 'completed' || row.status === 'partial') && (
            <Button variant="secondary" onClick={() => setRollback(row)}>
              {tw('rollback')}
            </Button>
          )}
        </div>
      ))}
      <BottomSheet
        open={!!(draft || publish || rollback)}
        title={tw(rollback ? 'rollbackTitle' : publish ? 'publish' : 'workflow')}
        onClose={close}
      >
        <div className="tnm-stack">
          {rollback && (
            <>
              <strong>{new Date(rollback.startedAt).toLocaleString()}</strong>
              <p>{tw('rollbackHelp')}</p>
              {data.nodes
                .filter(node => node.planId === rollback.id)
                .map(node => (
                  <div key={node.nodeKey}>
                    {node.nodeKey} · {node.status}
                  </div>
                ))}
            </>
          )}
          {publish && (
            <strong>
              {publish.title} · {publish.revision}
            </strong>
          )}
          {draft && (
            <>
              <label>
                {tw('name')}
                <input
                  className="tnm-input"
                  value={draft.title}
                  onChange={e => setDraft({ ...draft, title: e.target.value })}
                />
              </label>
              <label>
                {tw('descriptionField')}
                <textarea
                  className="tnm-textarea"
                  value={draft.description}
                  onChange={e => setDraft({ ...draft, description: e.target.value })}
                />
              </label>
            </>
          )}
          {(draft ?? publish)?.graph.nodes.map(node => (
            <div className="tnm-card tnm-stack" key={node.key}>
              <strong>
                {node.key} · {node.kind}
              </strong>
              <div className="tnm-meta">{node.contributionId}</div>
              {Object.entries(node.config ?? {}).map(([key, value]) =>
                typeof value === 'string' && draft ? (
                  <label key={key}>
                    {key}
                    <input
                      className="tnm-input"
                      value={value}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          graph: {
                            ...draft.graph,
                            nodes: draft.graph.nodes.map(row =>
                              row === node ? { ...row, config: { ...row.config, [key]: e.target.value } } : row,
                            ),
                          },
                        })
                      }
                    />
                  </label>
                ) : (
                  <div key={key} className="tnm-meta">
                    {key} · {JSON.stringify(value)}
                  </div>
                ),
              )}
            </div>
          ))}
          <Button
            disabled={busy}
            variant={rollback ? 'danger' : 'primary'}
            onClick={() => {
              void submit()
            }}
          >
            {tw(rollback ? 'rollbackConfirm' : publish ? 'publish' : 'save')}
          </Button>
        </div>
      </BottomSheet>
    </>
  )
}
