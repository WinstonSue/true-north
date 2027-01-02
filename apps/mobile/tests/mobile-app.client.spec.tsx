// @vitest-environment jsdom
/** Component tests for True North Mobile Companion pairing, TOFU TLS, tabs, and companion-only settings. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GrowthId, GrowthSnapshot } from '@deepseek-ai/dsh-true-north-growth/types'
import type { PairedHost, PairedHostDirectory } from '@deepseek-ai/dsh-true-north-client-core/pairing'
import type { ActiveHostTransport, MobileBridge, PairExchangeRequest } from '../src/bridge/types.ts'
import { resetPinnedModulesCache } from '../src/features/hub/modules.ts'
import { MobileApp } from '../src/App.tsx'

function createStubTransport(streams: Readonly<Record<string, unknown>> = {}): ActiveHostTransport {
  return {
    transport: {
      ownsHost: false,
      rpc: {
        async call() {
          return {
            ok: false,
            error: { code: 'transport/offline', message: 'stub offline', details: {} },
          }
        },
        async *open(_channel, endpoint, _payload, signal) {
          if (endpoint in streams) {
            yield streams[endpoint]
          }
          await new Promise<void>((resolve) => {
            if (signal?.aborted) resolve()
            else signal?.addEventListener('abort', () => { resolve() }, { once: true })
          })
        },
      },
    },
    fileUpload: {
      async fetch() {
        return new Response(JSON.stringify({ ok: false, error: { code: 'stub', message: 'stub', details: {} } }), { status: 200 })
      },
    },
    dispose() {},
  }
}

function createFakeBridge(options: {
  readonly isNativeTauri?: boolean
  readonly initialHosts?: PairedHost[]
  readonly selectedId?: string | null
  readonly verifyStatus?: number
  readonly probeSystemTrusted?: boolean
  readonly probeFingerprint?: string
  readonly streams?: Readonly<Record<string, unknown>>
} = {}) {
  let directory: PairedHostDirectory = {
    version: 1,
    selectedId: options.selectedId ?? (options.initialHosts?.[0]?.id ?? null),
    hosts: [...(options.initialHosts ?? [])],
  }
  const calls = {
    probeTls: vi.fn(async (origin: string) => ({
      origin,
      systemTrusted: options.probeSystemTrusted ?? false,
      caFingerprint256: options.probeSystemTrusted ? null : (options.probeFingerprint ?? 'a'.repeat(64)),
      caFingerprintFormatted: options.probeSystemTrusted ? null : 'AA:AA:AA:AA',
      chainLength: 2,
    })),
    exchangePairing: vi.fn(async (input: PairExchangeRequest): Promise<PairedHost> => {
      const host: PairedHost = {
        id: `host-${String(directory.hosts.length + 1)}`,
        name: input.name,
        origin: input.origin,
        ...(input.caFingerprint256 ? { caFingerprint256: input.caFingerprint256 } : {}),
        pairedAt: Date.now(),
      }
      directory = {
        version: 1,
        selectedId: host.id,
        hosts: [...directory.hosts, host],
      }
      return host
    }),
    verifySession: vi.fn(async () => ({
      authenticated: (options.verifyStatus ?? 204) === 204,
      status: options.verifyStatus ?? 204,
      revision: 'rev-1',
    })),
    logoutHost: vi.fn(async (hostId: string) => {
      const remaining = directory.hosts.filter(h => h.id !== hostId)
      directory = { version: 1, selectedId: remaining[0]?.id ?? null, hosts: remaining }
      return directory
    }),
  }

  const bridge: MobileBridge = {
    isNativeTauri: options.isNativeTauri ?? true,
    appInfo: async () => ({ version: '0.3.1', platform: 'ios' }),
    listHosts: async () => directory,
    selectHost: async (hostId) => {
      directory = { ...directory, selectedId: hostId }
      return directory
    },
    renameHost: async (hostId, name) => {
      directory = {
        ...directory,
        hosts: directory.hosts.map(h => h.id === hostId ? { ...h, name } : h),
      }
      return directory
    },
    removeHost: async (hostId) => {
      const remaining = directory.hosts.filter(h => h.id !== hostId)
      directory = { version: 1, selectedId: remaining[0]?.id ?? null, hosts: remaining }
      return directory
    },
    probeTls: calls.probeTls,
    exchangePairing: calls.exchangePairing,
    verifySession: calls.verifySession,
    logoutHost: calls.logoutHost,
    createTransport: () => createStubTransport(options.streams),
    openExternalUrl: vi.fn(),
  }

  return { bridge, calls }
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  resetPinnedModulesCache()
})

describe('MobileApp pairing, TOFU TLS verification, and companion shell', () => {
  it.each(['ios', 'android'])('requires confirmation for a native QR code on %s', async (platform) => {
    localStorage.setItem('true_north_mobile_locale', 'en')
    const { bridge, calls } = createFakeBridge({ isNativeTauri: true })
    const code = `truenorth-pair://v1?origin=https%3A%2F%2F192.168.1.25%3A8743&token=${'A'.repeat(43)}&fp=${'a'.repeat(64)}`
    const scanner = {
      requestAccess: vi.fn(async () => true).mockResolvedValueOnce(false),
      scan: vi.fn(async () => code).mockResolvedValueOnce('webcal://desktop.local/calendar'),
      cancel: vi.fn(async () => {}),
    }
    render(<MobileApp bridge={{ ...bridge, scanner, appInfo: async () => ({ version: '0.3.1', platform }) }} />)
    const scan = () => fireEvent.click(screen.getByRole('button', { name: 'Scan pairing QR code' }))
    await screen.findByText('Pair with your desktop')
    scan()
    await screen.findByText(/Allow camera access/u)
    expect(scanner.scan).not.toHaveBeenCalled()
    scan()
    await screen.findByText(/Use the QR code under Remote access/u)
    scan()
    await screen.findByDisplayValue(code)
    expect(calls.exchangePairing).not.toHaveBeenCalled()
    expect(document.documentElement.classList.contains('tnm-scanning')).toBe(false)
    scanner.scan.mockImplementationOnce(() => new Promise<string>(() => {}))
    scan()
    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    if (platform === 'android') {
      expect(fireEvent(window, new Event('tnm-back', { cancelable: true }))).toBe(false)
    } else {
      fireEvent.click(cancel)
    }
    expect(scanner.cancel).toHaveBeenCalledOnce()
    expect(document.documentElement.classList.contains('tnm-scanning')).toBe(false)
  })

  it('pairs directly when truenorth-pair URI carries a pinned LAN CA fingerprint', async () => {
    localStorage.setItem('true_north_mobile_locale', 'en')
    const { bridge, calls } = createFakeBridge({ isNativeTauri: true })
    render(<MobileApp bridge={bridge} />)

    await screen.findByText('Pair with your desktop')
    const fp = '0123456789abcdef'.repeat(4)
    const token = 'A'.repeat(43)
    const input = screen.getByLabelText('Pairing code or invitation link')
    fireEvent.change(input, {
      target: { value: `truenorth-pair://v1?origin=${encodeURIComponent('https://192.168.1.25:43210')}&token=${token}&fp=${fp}` },
    })

    expect(screen.getByText('LAN certificate fingerprint verified in code')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pair device' }))

    await waitFor(() => {
      expect(calls.exchangePairing).toHaveBeenCalledWith(expect.objectContaining({
        origin: 'https://192.168.1.25:43210',
        token,
        caFingerprint256: fp,
      }))
    })
    expect(calls.probeTls).not.toHaveBeenCalled()
    // Lands in authenticated 5-tab companion shell in order: Home · Modules · Sessions · Notifications · Settings.
    const tabbar = await screen.findByRole('navigation', { name: 'True North' })
    const tabButtons = Array.from(tabbar.querySelectorAll('button')).map(btn => btn.getAttribute('aria-label'))
    expect(tabButtons).toEqual(['Home', 'Modules', 'Sessions', 'Notifications', 'Settings'])
  })

  it('requires explicit TOFU SHA-256 fingerprint confirmation for unpinned self-signed LAN links', async () => {
    localStorage.setItem('true_north_mobile_locale', 'en')
    const fp = 'deadbeef'.repeat(8)
    const { bridge, calls } = createFakeBridge({
      isNativeTauri: true,
      probeSystemTrusted: false,
      probeFingerprint: fp,
    })
    render(<MobileApp bridge={bridge} />)

    await screen.findByText('Pair with your desktop')
    const token = 'B'.repeat(43)
    fireEvent.change(screen.getByLabelText('Pairing code or invitation link'), {
      target: { value: `https://192.168.1.40:9443/pair#${token}` },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Pair device' }))

    // Must open TOFU sheet before calling exchangePairing!
    await screen.findByText('Verify desktop certificate')
    expect(calls.probeTls).toHaveBeenCalledWith('https://192.168.1.40:9443')
    expect(calls.exchangePairing).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Trust host and pair' }))
    await waitFor(() => {
      expect(calls.exchangePairing).toHaveBeenCalledWith(expect.objectContaining({
        origin: 'https://192.168.1.40:9443',
        token,
        caFingerprint256: fp,
      }))
    })
    await screen.findByRole('button', { name: 'Sessions' })
  })

  it('shows re-pair notice when host rejects session with 401', async () => {
    localStorage.setItem('true_north_mobile_locale', 'en')
    const { bridge } = createFakeBridge({
      initialHosts: [{
        id: 'h1',
        name: 'Office Mac',
        origin: 'https://192.168.1.10:8443',
        caFingerprint256: 'b'.repeat(64),
        pairedAt: Date.now(),
      }],
      verifyStatus: 401,
    })
    render(<MobileApp bridge={bridge} />)

    await screen.findByText('Device authorization expired. Pair again to continue.')
  })

  it('navigates Hub cards, toggles theme/language, and omits host-admin controls in Settings', async () => {
    localStorage.setItem('true_north_mobile_locale', 'en')
    const { bridge } = createFakeBridge({
      initialHosts: [{
        id: 'h1',
        name: 'Studio Mac',
        origin: 'https://192.168.1.10:8443',
        caFingerprint256: 'c'.repeat(64),
        pairedAt: Date.now(),
      }],
      verifyStatus: 204,
    })
    render(<MobileApp bridge={bridge} />)

    await screen.findByRole('button', { name: 'Home' })
    // Verify Home header keeps only desktop host name (no date subtitle) and dashboard sections render
    const topbar = document.querySelector('header.tnm-topbar')
    expect(topbar?.querySelector('.tnm-topbar-title')?.textContent).toBe('True North')
    expect(topbar?.querySelector('.tnm-topbar-subtitle')?.textContent).toBe('Studio Mac')
    expect(screen.getByText('Overview')).toBeTruthy()
    expect(screen.getByText('High priority')).toBeTruthy()
    expect(screen.getByText('Pinned modules')).toBeTruthy()

    // Navigate to Modules, verify all 7 modules and star Library -> immediately appears on Home
    fireEvent.click(screen.getByRole('button', { name: 'Modules' }))
    await screen.findByRole('heading', { name: 'Modules' })
    expect(screen.getByText('Growth')).toBeTruthy()
    expect(screen.getByText('Assets')).toBeTruthy()
    expect(screen.getByText('Inventory')).toBeTruthy()
    expect(screen.getByText('Library')).toBeTruthy()
    expect(screen.getByText('Travel')).toBeTruthy()
    expect(screen.getByText('Accounts')).toBeTruthy()
    expect(screen.getByText('Automation')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pin to Home · Library' }))
    fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    await screen.findByText('Pinned modules')
    expect(screen.getByText('Library')).toBeTruthy()

    // Settings: verify companion-only guard & language/theme switching
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await screen.findByText('Companion device only')
    expect(screen.getByText('Studio Mac')).toBeTruthy()
    // Host-admin surfaces must NEVER exist in mobile companion settings.
    expect(screen.queryByText(/Remote access/i)).toBeNull()
    expect(screen.queryByText(/Plugin manager/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')

    fireEvent.click(screen.getByRole('button', { name: '中文' }))
    await screen.findByText('仅作为子设备运行')
  })
})

describe('Growth calendar', () => {
  it('keeps month padding and year changes on calendar days', async () => {
    const { taskMonthDays, shiftTaskMonth } = await import('@deepseek-ai/dsh-true-north-client-core/growth')
    expect(shiftTaskMonth('2026-12', 1)).toBe('2027-01')
    expect(taskMonthDays('2028-02')).toContain('2028-02-29')
    expect(taskMonthDays('2027-01').length % 7).toBe(0)
  })
  it('uses the host day even across DST and international date boundaries', async () => {
    const { growthDayBound } = await import('@deepseek-ai/dsh-true-north-client-core/growth')
    expect(growthDayBound('2026-03-08', 'America/New_York', false)).toBe('2026-03-08T05:00:00.000Z')
    expect(growthDayBound('2026-03-08', 'America/New_York', true)).toBe('2026-03-09T03:59:59.999Z')
    expect(growthDayBound('2027-01-01', 'Asia/Shanghai', false)).toBe('2026-12-31T16:00:00.000Z')
    expect(growthDayBound('2011-12-30', 'Pacific/Apia', false)).toBeNull()
  })

  it('uses compact top-bar focus entry and marks only active calendar days without phantom empty states', async () => {
    localStorage.setItem('true_north_mobile_locale', 'en')
    const baseRecord = { createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1 }
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
    const snapshot: GrowthSnapshot = {
      timeZone: 'Asia/Shanghai',
      goals: [
        {
          ...baseRecord,
          id: 'goal-1' as GrowthId,
          name: 'Health',
          description: '',
          type: 'vision',
          parentId: null,
          importance: 3,
          difficulty: 2,
          startAt: null,
          endAt: null,
          status: 'todo',
          doneAt: null,
          abandonedAt: null,
        },
      ],
      tasks: [
        {
          ...baseRecord,
          id: 'task-span' as GrowthId,
          name: 'Multi-day task',
          description: '',
          parentId: null,
          goalId: 'goal-1' as GrowthId,
          importance: 3,
          difficulty: 2,
          startAt: '2027-03-10T01:00:00.000Z',
          endAt: '2027-03-12T10:00:00.000Z',
          status: 'doing',
          tags: [],
          estimateSeconds: null,
          urgency: null,
          doneAt: null,
          abandonedAt: null,
          reminder: null,
        },
        {
          ...baseRecord,
          id: 'task-done' as GrowthId,
          name: 'Done task',
          description: '',
          parentId: null,
          goalId: 'goal-1' as GrowthId,
          importance: 3,
          difficulty: 2,
          startAt: '2027-03-15T01:00:00.000Z',
          endAt: '2027-03-15T10:00:00.000Z',
          status: 'done',
          tags: [],
          estimateSeconds: null,
          urgency: null,
          doneAt: '2027-03-16T02:00:00.000Z',
          abandonedAt: null,
          reminder: null,
        },
        {
          ...baseRecord,
          id: 'task-open-end' as GrowthId,
          name: 'No end date task',
          description: '',
          parentId: null,
          goalId: 'goal-1' as GrowthId,
          importance: 3,
          difficulty: 2,
          startAt: '2027-03-18T01:00:00.000Z',
          endAt: null,
          status: 'todo',
          tags: [],
          estimateSeconds: null,
          urgency: null,
          doneAt: null,
          abandonedAt: null,
          reminder: null,
        },
      ],
      todos: [
        {
          ...baseRecord,
          id: 'todo-done-elsewhere' as GrowthId,
          name: 'Completed early',
          description: '',
          status: 'done',
          planDate: '2027-03-13',
          planStartTime: '09:00',
          planEndTime: '09:00',
          importance: null,
          urgency: null,
          source: { kind: 'none' },
          doneAt: `${today}T02:00:00.000Z`,
          abandonedAt: null,
          reminder: null,
        },
        {
          ...baseRecord,
          id: 'todo-abandoned-elsewhere' as GrowthId,
          name: 'Abandoned early',
          description: '',
          status: 'abandoned',
          planDate: '2027-03-13',
          planStartTime: '09:00',
          planEndTime: '09:00',
          importance: null,
          urgency: null,
          source: { kind: 'none' },
          doneAt: null,
          abandonedAt: `${today}T03:00:00.000Z`,
          reminder: null,
        },
        {
          ...baseRecord,
          id: 'todo-active' as GrowthId,
          name: 'Real future todo',
          description: '',
          status: 'todo',
          planDate: '2027-03-14',
          planStartTime: '09:00',
          planEndTime: '09:00',
          importance: null,
          urgency: null,
          source: { kind: 'none' },
          doneAt: null,
          abandonedAt: null,
          reminder: null,
        },
      ],
      habits: [],
      repeats: [],
      times: [],
      agendaSettings: { revision: 0, settings: { todo: 3, repeat: null, habit: null } },
      reminderSettings: {
        revision: 0,
        settings: {
          todo: { overdueTimes: ['08:00', '21:00'], todayTimes: ['planStart', '21:00'] },
          task: { overdueTimes: ['08:00', '21:00'], currentTimes: ['planStart'] },
          habit: { times: ['21:00'] },
        },
      },
      notifications: [],
    }
    const { bridge } = createFakeBridge({
      initialHosts: [{
        id: 'h1',
        name: 'Studio Mac',
        origin: 'https://192.168.1.10:8443',
        caFingerprint256: 'c'.repeat(64),
        pairedAt: Date.now(),
      }],
      verifyStatus: 204,
      streams: { 'trueNorthGrowth/watch': snapshot },
    })
    render(<MobileApp bridge={bridge} />)
    await screen.findByRole('button', { name: 'Home' })
    fireEvent.click(screen.getByText('Today’s todos'))
    await screen.findByRole('heading', { name: 'Growth' })

    // Idle focus control lives in TopBar without rendering a banner card in scroll content.
    const focusStartBtn = screen.getByRole('button', { name: 'Start focus' })
    expect(focusStartBtn.closest('header.tnm-topbar')).toBeTruthy()
    expect(document.querySelector('.tnm-focus-bar')).toBeNull()
    fireEvent.click(focusStartBtn)
    expect(document.querySelector('.tnm-focus-bar')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Start focus' })).toBeNull()

    // Today has only completed/abandoned records: show those groups without a bogus empty-day state above them.
    await screen.findByText('Completed early')
    expect(screen.queryByText('No to-dos for this day.')).toBeNull()

    // Navigate calendar to 2027-03 and inspect 2027-03-13 (completed/abandoned elsewhere) vs 2027-03-14 (active).
    const nextMonth = screen.getByRole('button', { name: 'Next month' })
    while (!screen.queryByRole('button', { name: '2027-03-13' })) {
      fireEvent.click(nextMonth)
    }
    const march13 = screen.getByRole('button', { name: '2027-03-13' })
    const march14 = screen.getByRole('button', { name: '2027-03-14' })
    expect(march13.getAttribute('data-marked')).toBe('false')
    expect(march14.getAttribute('data-marked')).toBe('true')
    fireEvent.click(march14)
    expect(screen.getByText('Real future todo')).toBeTruthy()

    // Switch to Tasks -> Calendar and verify multi-day active span vs completed / missing-endAt tasks.
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }))
    fireEvent.click(screen.getByRole('button', { name: 'Task calendar' }))
    expect(screen.getByRole('button', { name: '2027-03-10' }).getAttribute('data-marked')).toBe('true')
    expect(screen.getByRole('button', { name: '2027-03-11' }).getAttribute('data-marked')).toBe('true')
    expect(screen.getByRole('button', { name: '2027-03-12' }).getAttribute('data-marked')).toBe('true')
    expect(screen.getByRole('button', { name: '2027-03-15' }).getAttribute('data-marked')).toBe('false')
    expect(screen.getByRole('button', { name: '2027-03-18' }).getAttribute('data-marked')).toBe('false')
  })
})

it.each(['ios', 'android'])('only requests a %s update after confirmation without pairing', async (platform) => {
  localStorage.setItem('true_north_mobile_locale', 'en')
  const { bridge } = createFakeBridge({ isNativeTauri: true })
  const invoke = vi.fn(async (command: string) => command === 'check_release' ? '1.2.3' : null)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  try {
    render(<MobileApp bridge={{ ...bridge, appInfo: async () => ({ version: '1.0.0', platform }) }} />)
    const button = await screen.findByRole('button', { name: platform === 'ios' ? 'Request installation' : 'Download update' })
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['check_release'])
    fireEvent.click(button)
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('request_release', { version: '1.2.3' }))
    if (platform === 'ios') await screen.findByText(/Request saved/)
  } finally {
    vi.unstubAllGlobals()
  }
})
