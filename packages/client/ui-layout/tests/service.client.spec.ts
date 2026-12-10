import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, vi } from 'vitest'
import { LayoutController } from '../src/client/service.ts'
import type { MainPanelId, PanelActions } from '../src/client/service.ts'

function fakePanels(): PanelActions {
  return {
    selectPanel: vi.fn(),
    retainMainPanels: vi.fn(),
    setSidebar: vi.fn(),
    toggleSidebar: vi.fn(),
    setViewportWidth: vi.fn(),
    setRightbar: vi.fn(),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
  }
}

describe('LayoutController', () => {
  it('owns one live title source and ignores its callbacks after replacement or disposal', () => {
    const service = new LayoutController(fakePanels(), () => true, createSnapshotStore({ activePanelId: null }))
    const title = createSnapshotStore('True North')
    let stale: (() => void) | undefined
    const unsubscribe = vi.fn()
    const source = {
      getSnapshot: () => title.getSnapshot(),
      subscribe(listener: () => void) {
        stale = listener
        const remove = title.subscribe(listener)
        return () => { remove(); unsubscribe() }
      },
    }
    const changed = vi.fn()
    const stopListening = service.productTitle.subscribe(changed)
    expect(service.productTitle.getSnapshot()).toBeUndefined()
    const release = service.registerProductTitle(source)
    expect(service.productTitle.getSnapshot()).toBe('True North')
    expect(() => service.registerProductTitle(source)).toThrow('already registered')
    title.set('知止')
    expect(service.productTitle.getSnapshot()).toBe('知止')
    release()
    release()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(service.productTitle.getSnapshot()).toBeUndefined()
    service.registerProductTitle(createSnapshotStore('Replacement'))
    stale?.()
    expect(service.productTitle.getSnapshot()).toBe('Replacement')
    service.dispose()
    service.dispose()
    expect(service.productTitle.getSnapshot()).toBeUndefined()
    expect(() => service.registerProductTitle(source)).toThrow('disposed')
    const settledNotifications = changed.mock.calls.length
    title.set('Old source')
    stale?.()
    expect(changed).toHaveBeenCalledTimes(settledNotifications)
    stopListening()
  })

  it('withdraws a failed initial title read and accepts another provider', () => {
    const service = new LayoutController(fakePanels(), () => true, createSnapshotStore({ activePanelId: null }))
    const unsubscribe = vi.fn()
    expect(() => service.registerProductTitle({
      getSnapshot: () => { throw new Error('title unavailable') },
      subscribe: () => unsubscribe,
    })).toThrow('title unavailable')
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(service.productTitle.getSnapshot()).toBeUndefined()
    const release = service.registerProductTitle(createSnapshotStore('Recovered'))
    expect(service.productTitle.getSnapshot()).toBe('Recovered')
    release()
  })

  it('rolls back failed subscription and drains a subscription that disposes the layout during registration', () => {
    const service = new LayoutController(fakePanels(), () => true, createSnapshotStore({ activePanelId: null }))
    expect(() => service.registerProductTitle({
      getSnapshot: () => 'Unavailable',
      subscribe: () => { throw new Error('subscription unavailable') },
    })).toThrow('subscription unavailable')
    const unsubscribe = vi.fn()
    const release = service.registerProductTitle({
      getSnapshot: () => 'Unused',
      subscribe: () => { service.dispose(); return unsubscribe },
    })
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(service.productTitle.getSnapshot()).toBeUndefined()
    release()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('forwards right column transitions to the constructor-supplied actions', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))

    service.openRightbar(true, false)
    service.openRightbar(true, true)
    service.openRightbar(false, true)
    service.closeRightbar()

    expect(panels.openRightbar).toHaveBeenNthCalledWith(1, true, false)
    expect(panels.openRightbar).toHaveBeenNthCalledWith(2, true, true)
    expect(panels.openRightbar).toHaveBeenNthCalledWith(3, false, true)
    expect(panels.closeRightbar).toHaveBeenCalledTimes(1)
    // The drag width stays the frame's own business, never the caller's.
    expect(panels.setRightbar).not.toHaveBeenCalled()
  })

  it('can toggle the sidebar immediately after construction', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))

    service.toggleSidebar()

    expect(panels.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(panels.setSidebar).not.toHaveBeenCalled()
  })

  it('forwards panel selection and returning to the Conversation without changing geometry', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))
    const panelId = 'panel-a' as MainPanelId
    service.selectPanel(panelId)
    service.selectPanel(panelId)
    service.selectPanel(null)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(1, panelId)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(2, panelId)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(3, null)
    expect(panels.toggleSidebar).not.toHaveBeenCalled()
    expect(panels.openRightbar).not.toHaveBeenCalled()
    expect(panels.closeRightbar).not.toHaveBeenCalled()
  })

  it('keeps separately constructed controllers bound to their own instances', () => {
    const first = fakePanels()
    const second = fakePanels()
    const firstService = new LayoutController(first, () => true, createSnapshotStore({ activePanelId: null }))
    const secondService = new LayoutController(second, () => true, createSnapshotStore({ activePanelId: null }))
    firstService.toggleSidebar()
    expect(first.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(second.toggleSidebar).not.toHaveBeenCalled()
    secondService.closeRightbar()
    expect(first.closeRightbar).not.toHaveBeenCalled()
    expect(second.closeRightbar).toHaveBeenCalledTimes(1)
  })

  it('rejects an absent main entry without changing selection or cancelling pending navigation', () => {
    const panels = fakePanels()
    const present = new Set(['panel-a'])
    const service = new LayoutController(panels, id => present.has(id), createSnapshotStore({ activePanelId: null }))
    service.selectPanel('panel-a' as MainPanelId)
    const navigation = service.beginNavigation()
    present.delete('panel-a')
    expect(() => { service.selectPanel('panel-a' as MainPanelId) }).toThrow('main panel "panel-a" is not registered')
    expect(panels.selectPanel).toHaveBeenCalledOnce()
    expect(navigation.aborted).toBe(false)
    service.selectPanel(null)
    expect(navigation.aborted).toBe(true)
  })

  it('supersedes asynchronous navigation on another request, any valid selection, and disposal', () => {
    const service = new LayoutController(fakePanels(), () => true, createSnapshotStore({ activePanelId: null }))
    const first = service.beginNavigation()
    const second = service.beginNavigation()
    expect(first.aborted).toBe(true)
    expect(second.aborted).toBe(false)
    service.selectPanel('panel-a' as MainPanelId)
    expect(second.aborted).toBe(true)
    const repeated = service.beginNavigation()
    service.selectPanel('panel-a' as MainPanelId)
    expect(repeated.aborted).toBe(true)
    const pending = service.beginNavigation()
    service.dispose()
    expect(pending.aborted).toBe(true)
    service.dispose()
  })
})
