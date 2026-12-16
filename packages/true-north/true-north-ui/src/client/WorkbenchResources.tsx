/** Exact domain records and their contributed actions in the product workbench. */
import type { Context } from '@deepseek-ai/cordis'
import { useLayoutEffect, useRef } from 'react'
import { AccentSurface, Button, IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { FactoryComponentPropsOf, HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { workbenchAccent } from './navigation.ts'
import type { TrueNorthNavigationResult, TrueNorthWorkbenchActionsOwner, TrueNorthWorkbenchSelection } from './navigation.ts'
import { registerBusinessReferences } from './BusinessReferences.tsx'
import css from './WorkbenchResources.module.css'

const domains = ['growth', 'expense', 'inventory', 'library', 'travel'] as const
type Domain = typeof domains[number]
type NoticeKey = 'workbench.invalid' | 'workbench.unavailable' | 'workbench.missing' | 'workbench.failed'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotFactoryMap {
    /** Mount actions contributed for the selected resource's domain. */
    'trueNorth.workbench.actions': {
      scope: 'root'
      props: TrueNorthWorkbenchActionsOwner
      children: { 'trueNorth.workbench.recordActions': { kind: 'keyed'; scope: 'root' } }
    }
  }
}

function RecordActions({ renderSlot, ...record }: FactoryComponentPropsOf<'trueNorth.workbench.actions'>) {
  const { uri, target, signal, visible, reload } = record
  return renderSlot('trueNorth.workbench.recordActions', { uri, target, signal, visible, reload }, {
    entryKey: target.namespace,
  })
}

function kind(namespace: string): string { return `true-north-resource-${namespace}` }

interface RecordInjected {
  readonly namespace: Domain
  readonly hooks: { records: HostObservable<Readonly<Record<string, TrueNorthWorkbenchSelection>>> }
  readonly openFull: (uri: string, beforeCommit: () => boolean) => void
  readonly hide: (id: ReturnType<PropsRuntime<'sidebar.right.workbench.tab'>['useTabInfo']>['tab']['id']) => void
  readonly reload: (record: TrueNorthWorkbenchSelection) => Promise<void>
}

function ResourceRecord({ namespace, useRecords, t, useTabInfo, renderFactorySlot, openFull, hide, reload }:
  PropsLocale<'trueNorth'> & InjectFace<RecordInjected> & PropsRuntime<'sidebar.right.workbench.tab'>
  & PropsRenderFactories) {
  const record = useRecords(records => records[namespace])
  const info = useTabInfo()
  const current = useRef({ info, uri: record?.uri })
  useLayoutEffect(() => { current.current = { info, uri: record?.uri } }, [info, record?.uri])
  if (record === undefined) return <p role="status" className={css.message}>{t('workbench.unavailable')}</p>
  const open = (): void => {
    openFull(record.uri, () => {
      const latest = current.current
      if (info.tab.signal.aborted || !latest.info.tab.visible || !latest.info.tab.active ||
        latest.info.tab.signal !== info.tab.signal || latest.uri !== record.uri) return false
      if (latest.info.sidebar.fullscreen) hide(latest.info.tab.id)
      return true
    })
  }
  return <AccentSurface role="article" accent={workbenchAccent(namespace)} className={css.record} aria-label={record.title}>
    <h2>{record.title}</h2>
    <dl>{record.facts.map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}</dl>
    <div className={css.actions} key={record.uri}>
      {renderFactorySlot('trueNorth.workbench.actions', {
        uri: record.uri, target: record.target, signal: record.signal, visible: info.tab.visible, reload: () => reload(record),
      })}
      <Button variant="outline" size="sm" onClick={open}>{t('workbench.openFull')}</Button>
    </div>
  </AccentSurface>
}

interface NoticeInjected {
  readonly hooks: { notice: HostObservable<{ key: NoticeKey; serial: number } | null> }
  readonly dismiss: (serial: number) => void
}

function NavigationNotice({ useNotice, dismiss, t }: PropsLocale<'trueNorth'> & InjectFace<NoticeInjected>) {
  const notice = useNotice(value => value)
  return notice && <Toast key={notice.serial} text={t(notice.key)} icon={<IconWarningOutlineRegular />}
    onDone={() => { dismiss(notice.serial) }} />
}

/** @param ctx - Product scope with Chat links, navigation and the global workbench. */
export function registerWorkbenchResources(ctx: Context): void {
  const { trueNorthNavigation: navigation, sidebarRight: sidebar } = ctx
  const t = ctx.locale.bind('trueNorth')
  const notice = createSnapshotStore<{ key: NoticeKey; serial: number } | null>(null)
  let serial = 0
  const report = (key: NoticeKey) => { notice.set({ key, serial: ++serial }) }
  const read = async (operation: Promise<TrueNorthNavigationResult>): Promise<void> => {
    try {
      const { status } = await operation
      if (status === 'invalid') report('workbench.invalid')
      else if (status === 'unavailable') report('workbench.unavailable')
      else if (status === 'notFound') report('workbench.missing')
    } catch (error) {
      ctx.logger.error(error)
      report('workbench.failed')
    }
  }
  const open = (uri: string): void => { void read(navigation.openInWorkbench(uri)) }
  ctx.inject(['inputTriggers', 'uiConversation', 'remote.trueNorthWorkflow'], (scope) => {
    registerBusinessReferences(scope, open)
  })
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'trueNorth.workbench.actions', scope: 'root',
    children: { 'trueNorth.workbench.recordActions': { kind: 'keyed', scope: 'root' } },
  }, RecordActions), 'true-north: workbench actions')
  ctx.slots.inject('sidebar.right.workbench.tab', function* () {
    for (const namespace of domains) {
      const id = kind(namespace)
      yield ctx.slots.register({
        name: 'sidebar.right.workbench.tab', key: id, locale: 'trueNorth',
        inject: (): RecordInjected => ({
          namespace,
          hooks: { records: navigation.records },
          openFull: (uri, beforeCommit) => { void read(navigation.open(uri, beforeCommit)) },
          hide: (id) => { sidebar.hide(id) },
          reload: record => read(navigation.refreshWorkbench(record)),
        }),
      }, ResourceRecord)
      yield ctx.sidebarRightTabs.register({
        id, kind: id, workbench: true, workbenchSingleton: true,
        priority: 'builtin', title: () => t(`workbench.${namespace}`),
      })
    }
    yield navigation.registerWorkbench({
      open: (namespace) => { sidebar.openWorkbenchTab(kind(namespace)) },
      signal: namespace => sidebar.workbenchTabSignal(kind(namespace)),
    })

    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'true-north-resource-navigation', locale: 'trueNorth',
      inject: (): NoticeInjected => ({
        hooks: { notice },
        dismiss: (id) => { if (notice.getSnapshot()?.serial === id) notice.set(null) },
      }),
    }, NavigationNotice))
    yield ctx.chatLocalLinks.register({
      matches: href => /^tn:/iu.test(href),
      open,
    })
  })
}
