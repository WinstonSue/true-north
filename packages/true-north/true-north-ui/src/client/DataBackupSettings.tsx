/** Local storage backup and history-retention controls inside True North Settings. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { Button, IconArchiveCheckOutlineMedium, InlineNotice, ListSkeleton, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import css from './DataBackupSettings.module.css'

type MaintenanceRemote = Context['remote']['trueNorthBusiness']
type OverviewResult = Awaited<ReturnType<MaintenanceRemote['maintenanceOverview']>>
type BackupResult = Awaited<ReturnType<MaintenanceRemote['createLocalBackup']>>
type PruneResult = Awaited<ReturnType<MaintenanceRemote['pruneStorage']>>
type MaintenanceOverview = Extract<OverviewResult, { ok: true }>['value']

/** Host-bridged maintenance actions injected by the True North client plugin. */
export interface DataBackupSettingsInjected {
  readonly loadOverview: () => Promise<OverviewResult>
  readonly createBackup: () => Promise<BackupResult>
  readonly pruneStorage: () => Promise<PruneResult>
}

type Props = PropsLocale<'trueNorth'> & InjectFace<DataBackupSettingsInjected>

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

/**
 * Render the settings navigation icon for Data and backup.
 * @param props - Slot-supplied icon dimensions.
 * @returns Verified archive glyph matching settings rail stroke weight.
 */
export function DataBackupSectionIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <IconArchiveCheckOutlineMedium size={size} />
}

/**
 * Render local backup creation, recent backup summaries, and bounded history cleanup actions.
 * @param props - Settings section runtime props, localized translator, and host maintenance actions.
 * @returns Data and backup settings section.
 */
export function DataBackupSettings({ t, loadOverview, createBackup, pruneStorage }: Props) {
  const [overview, setOverview] = useState<MaintenanceOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<'backup' | 'prune' | null>(null)
  const [backupFeedback, setBackupFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const [pruneFeedback, setPruneFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const mounted = useRef(true)

  const refresh = useCallback(async (): Promise<void> => {
    setLoadFailed(false)
    try {
      const result = await loadOverview()
      if (!mounted.current) return
      if (!result.ok) {
        setLoadFailed(true)
        return
      }
      setOverview(result.value)
    } catch (_error) {
      if (mounted.current) setLoadFailed(true)
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [loadOverview])

  useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
    }
  }, [refresh])

  const handleBackup = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('backup')
    setBackupFeedback(null)
    try {
      const result = await createBackup()
      if (!mounted.current) return
      if (!result.ok || result.value.status !== 'ok') {
        setBackupFeedback({
          tone: 'danger',
          text: t(result.ok && result.value.status === 'unavailable' ? 'maintenance.unavailable' : 'maintenance.failed'),
        })
        return
      }
      const backup = result.value.backup
      setBackupFeedback({
        tone: 'success',
        text: t('maintenance.backupCreated', {
          name: backup.name,
          files: backup.fileCount,
          size: formatBytes(backup.totalBytes),
        }),
      })
      await refresh()
    } catch (_error) {
      if (mounted.current) setBackupFeedback({ tone: 'danger', text: t('maintenance.failed') })
    } finally {
      if (mounted.current) setBusy(null)
    }
  }

  const handlePrune = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('prune')
    setPruneFeedback(null)
    try {
      const result = await pruneStorage()
      if (!mounted.current) return
      if (!result.ok || result.value.status !== 'ok') {
        setPruneFeedback({
          tone: 'danger',
          text: t(result.ok && result.value.status === 'unavailable' ? 'maintenance.unavailable' : 'maintenance.failed'),
        })
        return
      }
      setPruneFeedback({
        tone: 'success',
        text: t('maintenance.cleanupDone', { count: result.value.totalDeleted }),
      })
      await refresh()
    } catch (_error) {
      if (mounted.current) setPruneFeedback({ tone: 'danger', text: t('maintenance.failed') })
    } finally {
      if (mounted.current) setBusy(null)
    }
  }

  if (loading) {
    return (
      <div className={css.page}>
        <ListSkeleton label={t('settings.dataBackup')} />
      </div>
    )
  }

  if (loadFailed) {
    return (
      <div className={css.page}>
        <InlineNotice
          tone="danger"
          action={(
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setLoading(true)
                void refresh()
              }}
            >
              {t('maintenance.refresh')}
            </Button>
          )}
        >
          {t('maintenance.failed')}
        </InlineNotice>
      </div>
    )
  }

  if (!overview?.available) {
    return (
      <div className={css.page}>
        <InlineNotice tone="info">{t('maintenance.unavailable')}</InlineNotice>
      </div>
    )
  }

  return (
    <div className={css.page}>
      <section className={css.card} aria-labelledby="true-north-backup-heading">
        <div className={css.cardHeader}>
          <div className={css.headingGroup}>
            <h2 className={css.title} id="true-north-backup-heading">{t('maintenance.backupTitle')}</h2>
            <p className={css.description}>{t('maintenance.backupDescription')}</p>
          </div>
          <Button
            size="sm"
            variant="primary"
            disabled={busy !== null}
            onClick={() => { void handleBackup() }}
          >
            {t(busy === 'backup' ? 'maintenance.creatingBackup' : 'maintenance.createBackup')}
          </Button>
        </div>
        {backupFeedback && (
          <InlineNotice tone={backupFeedback.tone} role="status">{backupFeedback.text}</InlineNotice>
        )}
        {overview.backups.length === 0 ? (
          <p className={css.description}>{t('maintenance.backupEmpty')}</p>
        ) : (
          <ul className={css.backupList}>
            {overview.backups.map(backup => (
              <li key={backup.name} className={css.backupRow}>
                <span className={css.backupName}>{backup.name}</span>
                <span className={css.backupMeta}>
                  {formatTimestamp(backup.createdAt)} ·{' '}
                  {t('maintenance.backupMeta', {
                    databases: backup.databases.length,
                    files: backup.fileCount,
                    size: formatBytes(backup.totalBytes),
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={css.card} aria-labelledby="true-north-retention-heading">
        <div className={css.cardHeader}>
          <div className={css.headingGroup}>
            <h2 className={css.title} id="true-north-retention-heading">{t('maintenance.retentionTitle')}</h2>
            <p className={css.description}>{t('maintenance.retentionDescription')}</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => { void handlePrune() }}
          >
            {t(busy === 'prune' ? 'maintenance.runningCleanup' : 'maintenance.runCleanup')}
          </Button>
        </div>
        <div className={css.metaRow}>
          <span>
            {overview.lastRunAt
              ? t('maintenance.lastRun', { time: formatTimestamp(overview.lastRunAt) })
              : t('maintenance.lastRunNever')}
          </span>
          {overview.lastDeleted !== null && (
            <Tag tone="neutral">{t('maintenance.lastDeleted', { count: overview.lastDeleted })}</Tag>
          )}
        </div>
        {overview.lastError && <InlineNotice tone="warning">{overview.lastError}</InlineNotice>}
        {pruneFeedback && (
          <InlineNotice tone={pruneFeedback.tone} role="status">{pruneFeedback.text}</InlineNotice>
        )}
      </section>
    </div>
  )
}
