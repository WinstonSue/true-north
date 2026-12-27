/** Multi-host switcher and management bottom sheet. */
import { useState } from 'react'
import { useMobileApp } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import { Badge, BottomSheet, Button } from '../../ui/Components.tsx'
import { IconPlus, IconServer } from '../../ui/Icons.tsx'

export function HostSwitcherSheet({
  open,
  onClose,
}: {
  readonly open: boolean
  readonly onClose: () => void
}) {
  const { hosts, activeHost, selectHost, renameHost, removeHost, t, pushToast } = useMobileApp()
  const { openAddHost } = useMobileNavigation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const handleRename = async (hostId: string): Promise<void> => {
    const trimmed = draftName.trim()
    if (!trimmed) return
    setBusyId(hostId)
    try {
      await renameHost(hostId, trimmed)
      setEditingId(null)
      pushToast(t('settingsSavedToast'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyId(null)
    }
  }

  const handleRemove = async (hostId: string): Promise<void> => {
    setBusyId(hostId)
    try {
      await removeHost(hostId)
      pushToast(t('settingsDeletedToast'), 'success')
      if (hosts.length <= 1) onClose()
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <BottomSheet
      open={open}
      title={t('hostsTitle')}
      onClose={onClose}
      footer={
        <Button
          block
          variant="primary"
          onClick={() => {
            onClose()
            openAddHost(true)
          }}
        >
          <IconPlus size={16} />
          {t('hostsAddNew')}
        </Button>
      }
    >
      <div className="tnm-stack">
        {hosts.length === 0 ? (
          <p className="tnm-subtitle">{t('hostsEmpty')}</p>
        ) : (
          hosts.map((host) => {
            const isActive = host.id === activeHost?.id
            const isEditing = editingId === host.id
            return (
              <div key={host.id} className="tnm-card tnm-stack">
                <div className="tnm-row-between">
                  <div className="tnm-row" style={{ minWidth: 0 }}>
                    <IconServer size={18} />
                    <div style={{ minWidth: 0 }}>
                      <div className="tnm-title-md">{host.name}</div>
                      <div className="tnm-meta tnm-mono">{host.origin}</div>
                    </div>
                  </div>
                  {isActive ? <Badge tone="accent">{t('hostsActiveBadge')}</Badge> : null}
                </div>

                <div className="tnm-row-wrap">
                  <Badge tone={host.caFingerprint256 ? 'info' : 'success'}>
                    {host.caFingerprint256 ? t('hostsPinnedLan') : t('hostsSystemTls')}
                  </Badge>
                </div>

                {isEditing ? (
                  <div className="tnm-row">
                    <input
                      type="text"
                      className="tnm-input"
                      value={draftName}
                      onChange={(event) => { setDraftName(event.target.value) }}
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busyId === host.id}
                      onClick={() => { void handleRename(host.id) }}
                    >
                      {t('save')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setEditingId(null) }}>
                      {t('cancel')}
                    </Button>
                  </div>
                ) : (
                  <div className="tnm-row-wrap">
                    {!isActive ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyId === host.id}
                        onClick={() => {
                          setBusyId(host.id)
                          void selectHost(host.id).finally(() => {
                            setBusyId(null)
                            onClose()
                          })
                        }}
                      >
                        {t('hostsSwitchAction')}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setEditingId(host.id)
                        setDraftName(host.name)
                      }}
                    >
                      {t('hostsRename')}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busyId === host.id}
                      onClick={() => { void handleRemove(host.id) }}
                    >
                      {t('hostsRemove')}
                    </Button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </BottomSheet>
  )
}
