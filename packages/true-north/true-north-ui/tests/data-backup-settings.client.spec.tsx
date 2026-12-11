// @vitest-environment jsdom
/** Data and backup Settings section renders maintenance status, runs verified backups, and triggers cleanup. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { DataBackupSettings, type DataBackupSettingsInjected } from '../src/client/DataBackupSettings.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

type Props = Parameters<typeof DataBackupSettings>[0]

function renderSection(overrides: Partial<DataBackupSettingsInjected> = {}) {
  const actions: DataBackupSettingsInjected = {
    loadOverview: vi.fn<DataBackupSettingsInjected['loadOverview']>().mockResolvedValue({
      ok: true,
      value: {
        available: true,
        lastRunAt: '2026-12-11T04:00:00.000Z',
        lastError: null,
        lastDeleted: 12,
        backups: [
          {
            name: 'backup-20261211-030000-abcd',
            createdAt: '2026-12-11T03:00:00.000Z',
            databases: ['true-north.sqlite', 'accounts.sqlite'],
            fileCount: 3,
            totalBytes: 4096,
          },
        ],
      },
    }),
    createBackup: vi.fn<DataBackupSettingsInjected['createBackup']>().mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        backup: {
          name: 'backup-20261211-043000-ef12',
          createdAt: '2026-12-11T04:30:00.000Z',
          databases: ['true-north.sqlite', 'accounts.sqlite'],
          fileCount: 3,
          totalBytes: 8192,
        },
      },
    }),
    pruneStorage: vi.fn<DataBackupSettingsInjected['pruneStorage']>().mockResolvedValue({
      ok: true,
      value: {
        status: 'ok',
        totalDeleted: 7,
        scannedDatabases: ['true-north.sqlite'],
        deletedByTable: { expense_receipt: 7 },
      },
    }),
    ...overrides,
  }
  const props: Props = {
    ...actions,
    t: makeTranslate(en),
  }
  return { ...render(<DataBackupSettings {...props} />), actions }
}

it('loads backup history and runs verified backup and cleanup actions', async () => {
  const { actions } = renderSection()
  await screen.findByText('backup-20261211-030000-abcd')

  fireEvent.click(screen.getByRole('button', { name: en['maintenance.createBackup'] }))
  await screen.findByText(/backup-20261211-043000-ef12/u)
  expect(actions.createBackup).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByRole('button', { name: en['maintenance.runCleanup'] }))
  await screen.findByText('Cleanup complete: 7 historical rows removed.')
  expect(actions.pruneStorage).toHaveBeenCalledOnce()
  await waitFor(() => { expect(actions.loadOverview).toHaveBeenCalledTimes(3) })
})

it('shows unavailable and retryable error states cleanly', async () => {
  const unavailable = renderSection({
    loadOverview: vi.fn<DataBackupSettingsInjected['loadOverview']>().mockResolvedValue({
      ok: true,
      value: { available: false, lastRunAt: null, lastError: null, lastDeleted: null, backups: [] },
    }),
  })
  await screen.findByText(en['maintenance.unavailable'])
  unavailable.unmount()

  const loadOverview = vi
    .fn<DataBackupSettingsInjected['loadOverview']>()
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('business/persistence', 'Offline', {}) })
    .mockResolvedValueOnce({
      ok: true,
      value: { available: true, lastRunAt: null, lastError: null, lastDeleted: null, backups: [] },
    })
  renderSection({ loadOverview })
  await screen.findByText(en['maintenance.failed'])
  fireEvent.click(screen.getByRole('button', { name: en['maintenance.refresh'] }))
  await screen.findByText(en['maintenance.backupEmpty'])
})
