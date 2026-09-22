import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { message } from '@sue/design-web-react';
import { BrowserService } from '@true-north/web-service';
import { HOST_BROWSER_OPEN, HOST_WORKBENCH_OPEN } from '@true-north/plugin-sdk';
import {
  useHostActions,
  useLocale,
  useRendererPlatform,
  WorkbenchRuntimeContext,
} from '@true-north/plugin-sdk/renderer';
import type {
  AiWorkspacePayloadVo,
  BrowserBoundsVo,
  BrowserExtractResultVo,
  BrowserStateVo,
  BrowserTabVo,
} from '@true-north/vo';
import { normalizeBrowserUrl } from '@true-north/vo';
import type {
  WorkbenchExtractHandler,
  WorkbenchToolDefinition,
  WorkbenchToolRegistry,
  WorkbenchWorkspaceHost,
} from './types';
import { createWorkbenchToolRegistry } from './types';
import {
  appendTabOrder,
  isWebTabId,
  neighborId,
  pluginResourceTabId,
  pluginViewTabId,
  upsertPluginViewTab,
  withPluginResourceSnapshot,
  withPluginViewSnapshot,
} from './tab-state';

const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 360;
const WIDTH_KEY = 'workbench-width';
const LEGACY_WIDTH_KEY = 'embedded-browser-width';
const EMPTY_BOUNDS: BrowserBoundsVo = { x: 0, y: 0, width: 0, height: 0 };
const EMPTY_STATE: BrowserStateVo = { visible: false, activeTabId: null, tabs: [] };

type AddressInputHandle = {
  focus: () => void;
  select?: () => void;
  input?: HTMLInputElement;
  nativeElement?: HTMLInputElement;
};

export type WorkbenchToolTab = {
  kind: 'tool';
  id: string;
  conversationId: string;
  messageId: string;
  workspaceId: string;
  workspaceKey: string;
  title: string;
  payload: AiWorkspacePayloadVo;
};

export type WorkbenchWebTab = {
  kind: 'web';
  id: string;
  title: string;
  loading: boolean;
};

export type WorkbenchPluginViewTab = {
  kind: 'plugin-view';
  id: string;
  viewId: string;
  pluginId: string;
  title: string;
  params: Record<string, string>;
  revision: number;
};

export type WorkbenchPluginResourceTab = {
  kind: 'plugin-resource';
  id: string;
  pluginId: string;
  title: string;
  location: Record<string, string>;
  revision: number;
};

export type WorkbenchTab =
  | WorkbenchWebTab
  | WorkbenchToolTab
  | WorkbenchPluginViewTab
  | WorkbenchPluginResourceTab;

export type PluginViewInput = { viewId: string; params?: Record<string, string> };

export type PluginResourceInput = {
  pluginId: string;
  location: Record<string, string>;
  title?: string;
};

export type TabInput = {
  conversationId: string;
  messageId: string;
  workspaceId: string;
  workspaceKey: string;
  title: string;
  payload: AiWorkspacePayloadVo;
};

export type WorkbenchFollowUp = {
  conversationId: string;
  text: string;
};

type WorkbenchContextValue = {
  open: boolean;
  width: number;
  state: BrowserStateVo;
  tabs: WorkbenchTab[];
  activeTabId: string | null;
  activeTab: WorkbenchTab | undefined;
  activeWebTab: BrowserTabVo | undefined;
  addressInputRef: RefObject<AddressInputHandle | null>;
  pendingFollowUp: WorkbenchFollowUp | null;
  toggle: () => void;
  close: () => void;
  setWidth: (width: number) => void;
  setLeftReserve: (width: number) => void;
  createTab: () => Promise<void>;
  closeTab: (id: string) => Promise<void>;
  activateTab: (id: string) => Promise<void>;
  openToolTab: (input: TabInput) => Promise<void>;
  openPluginView: (input: PluginViewInput) => Promise<void>;
  openPluginResource: (input: PluginResourceInput) => Promise<void>;
  updatePluginViewParams: (viewId: string, params: Record<string, string>) => void;
  updatePluginResourceLocation: (pluginId: string, location: Record<string, string>) => void;
  requestFollowUp: (conversationId: string, text: string) => void;
  clearFollowUp: () => void;
  navigate: (url: string) => Promise<void>;
  goBack: () => Promise<void>;
  reload: () => Promise<void>;
  goForward: () => Promise<void>;
  extractActiveTab: () => Promise<BrowserExtractResultVo | undefined>;
  reportBounds: (bounds: BrowserBoundsVo) => void;
  tools: WorkbenchToolRegistry;
  workspaceHost: WorkbenchWorkspaceHost;
};

const WorkbenchContext = WorkbenchRuntimeContext as unknown as ReturnType<typeof createContext<WorkbenchContextValue | null>>;

function readStoredWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_WIDTH;
  const raw = window.localStorage.getItem(WIDTH_KEY) ?? window.localStorage.getItem(LEGACY_WIDTH_KEY);
  const parsed = raw ? Number(raw) : DEFAULT_WIDTH;
  if (!Number.isFinite(parsed)) return DEFAULT_WIDTH;
  return Math.max(MIN_WIDTH, parsed);
}

const DEFAULT_LEFT_RESERVE = 280;
const MIN_CONVERSATION_WIDTH = 360;

function maxPanelWidth(leftReserve: number) {
  if (typeof window === 'undefined') return DEFAULT_WIDTH;
  return Math.max(MIN_WIDTH, window.innerWidth - leftReserve - MIN_CONVERSATION_WIDTH);
}

export function useWorkbench() {
  const context = useContext(WorkbenchContext);
  if (!context) throw new Error('useWorkbench 需在 WorkbenchProvider 内使用');
  return context;
}

export function useWorkbenchOptional() {
  return useContext(WorkbenchContext);
}

async function withState(
  run: () => Promise<BrowserStateVo>,
  apply: (state: BrowserStateVo) => void,
) {
  try {
    apply(await run());
  } catch (error) {
    const text = error instanceof Error ? error.message : '浏览器操作失败';
    message.error(text);
  }
}

export function WorkbenchProvider({
  children,
  tools: toolDefinitions,
  workspaceHost,
  extractHandler,
}: {
  children: ReactNode;
  tools: WorkbenchToolDefinition[];
  workspaceHost: WorkbenchWorkspaceHost;
  extractHandler?: WorkbenchExtractHandler;
}) {
  const tools = useMemo(() => createWorkbenchToolRegistry(toolDefinitions), [toolDefinitions]);
  const platform = useRendererPlatform();
  const t = useLocale();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [width, setWidthState] = useState(readStoredWidth);
  const [leftReserve, setLeftReserveState] = useState(DEFAULT_LEFT_RESERVE);
  const [state, setState] = useState<BrowserStateVo>(EMPTY_STATE);
  const [toolTabs, setToolTabs] = useState<WorkbenchToolTab[]>([]);
  const [pluginViewTabs, setPluginViewTabs] = useState<WorkbenchPluginViewTab[]>([]);
  const [pluginResourceTabs, setPluginResourceTabs] = useState<WorkbenchPluginResourceTab[]>([]);
  const [tabOrder, setTabOrder] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pendingFollowUp, setPendingFollowUp] = useState<WorkbenchFollowUp | null>(null);
  const addressInputRef = useRef<AddressInputHandle | null>(null);
  const boundsRaf = useRef<number | null>(null);
  const pendingBounds = useRef<BrowserBoundsVo | null>(null);
  const toolTabsRef = useRef<WorkbenchToolTab[]>([]);
  const pluginViewTabsRef = useRef<WorkbenchPluginViewTab[]>([]);
  const pluginResourceTabsRef = useRef<WorkbenchPluginResourceTab[]>([]);
  const tabOrderRef = useRef<string[]>([]);
  const prevWebIdsRef = useRef<Set<string>>(new Set());
  toolTabsRef.current = toolTabs;
  pluginViewTabsRef.current = pluginViewTabs;
  pluginResourceTabsRef.current = pluginResourceTabs;
  tabOrderRef.current = tabOrder;

  const nonWebIds = useCallback(() => {
    return {
      toolIds: new Set(toolTabsRef.current.map((tab) => tab.id)),
      pluginViewIds: new Set(pluginViewTabsRef.current.map((tab) => tab.id)),
      pluginResourceIds: new Set(pluginResourceTabsRef.current.map((tab) => tab.id)),
    };
  }, []);

  const applyState = useCallback((next: BrowserStateVo) => {
    setState(next);
    setOpen(next.visible);
    const incomingWebIds = next.tabs.map((tab) => tab.id);
    const incomingSet = new Set(incomingWebIds);
    setTabOrder((prev) => {
      const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
      const kept = prev.filter(
        (id) => toolIds.has(id) || pluginViewIds.has(id) || pluginResourceIds.has(id) || incomingSet.has(id),
      );
      const added = incomingWebIds.filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
    const newIds = incomingWebIds.filter((id) => !prevWebIdsRef.current.has(id));
    prevWebIdsRef.current = incomingSet;
    if (newIds.length && next.activeTabId && newIds.includes(next.activeTabId)) {
      setActiveId(next.activeTabId);
    }
  }, [nonWebIds]);

  useEffect(() => {
    if (!window.electronAPI?.isElectron) return undefined;
    void BrowserService.getState().then(applyState).catch(() => undefined);
    return BrowserService.subscribeState(applyState);
  }, [applyState]);

  const setWidth = useCallback((next: number) => {
    const clamped = Math.min(maxPanelWidth(leftReserve), Math.max(MIN_WIDTH, Math.round(next)));
    setWidthState(clamped);
    window.localStorage.setItem(WIDTH_KEY, String(clamped));
  }, [leftReserve]);

  const setLeftReserve = useCallback((next: number) => {
    setLeftReserveState(next);
    setWidthState((current) => {
      const clamped = Math.min(maxPanelWidth(next), Math.max(MIN_WIDTH, current));
      if (clamped !== current) window.localStorage.setItem(WIDTH_KEY, String(clamped));
      return clamped;
    });
  }, []);

  const createTab = useCallback(async () => {
    await withState(() => BrowserService.createTab(), applyState);
  }, [applyState]);

  const ensureOpen = useCallback(async () => {
    await withState(() => BrowserService.setVisible(true), applyState);
  }, [applyState]);

  const close = useCallback(() => {
    void withState(() => BrowserService.setVisible(false), applyState);
  }, [applyState]);

  const toggle = useCallback(() => {
    if (open) {
      close();
      return;
    }
    void withState(() => BrowserService.setVisible(true), applyState);
  }, [applyState, close, open]);

  const activateTab = useCallback(
    async (id: string) => {
      setActiveId(id);
      const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
      if (isWebTabId(id, toolIds, pluginViewIds, pluginResourceIds)) {
        await withState(() => BrowserService.activateTab(id), applyState);
      }
    },
    [applyState, nonWebIds],
  );

  const closeTab = useCallback(
    async (id: string) => {
      const order = tabOrderRef.current;
      const nextId = neighborId(order, id);
      const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
      const isTool = toolIds.has(id);
      const isPluginView = pluginViewIds.has(id);
      const isPluginResource = pluginResourceIds.has(id);

      const activateNeighbor = async () => {
        if (!nextId) {
          setActiveId(null);
          return;
        }
        setActiveId(nextId);
        const remainingTools = isTool ? toolTabsRef.current.filter((tab) => tab.id !== id) : toolTabsRef.current;
        const remainingViews = isPluginView
          ? pluginViewTabsRef.current.filter((tab) => tab.id !== id)
          : pluginViewTabsRef.current;
        const remainingResources = isPluginResource
          ? pluginResourceTabsRef.current.filter((tab) => tab.id !== id)
          : pluginResourceTabsRef.current;
        const remainingToolIds = new Set(remainingTools.map((tab) => tab.id));
        const remainingViewIds = new Set(remainingViews.map((tab) => tab.id));
        const remainingResourceIds = new Set(remainingResources.map((tab) => tab.id));
        if (isWebTabId(nextId, remainingToolIds, remainingViewIds, remainingResourceIds)) {
          await withState(() => BrowserService.activateTab(nextId), applyState);
        }
      };

      if (isTool || isPluginView || isPluginResource) {
        if (isTool) setToolTabs(toolTabsRef.current.filter((tab) => tab.id !== id));
        if (isPluginView) setPluginViewTabs(pluginViewTabsRef.current.filter((tab) => tab.id !== id));
        if (isPluginResource) setPluginResourceTabs(pluginResourceTabsRef.current.filter((tab) => tab.id !== id));
        setTabOrder((prev) => prev.filter((item) => item !== id));
        await activateNeighbor();
        return;
      }

      await activateNeighbor();
      await withState(() => BrowserService.closeTab(id), applyState);
    },
    [applyState, nonWebIds],
  );

  const openToolTab = useCallback(
    async (input: TabInput) => {
      const id = `${input.messageId}:${input.workspaceId}`;
      setToolTabs((prev) => {
        const existing = prev.find((tab) => tab.id === id);
        if (existing) {
          return prev.map((tab) =>
            tab.id === id
              ? {
                  ...tab,
                  title: input.title,
                  payload: input.payload,
                  workspaceKey: input.workspaceKey,
                  workspaceId: input.workspaceId,
                }
              : tab,
          );
        }
        return [
          ...prev,
          {
            kind: 'tool',
            id,
            conversationId: input.conversationId,
            messageId: input.messageId,
            workspaceId: input.workspaceId,
            workspaceKey: input.workspaceKey,
            title: input.title,
            payload: input.payload,
          },
        ];
      });
      setTabOrder((prev) => appendTabOrder(prev, id));
      setActiveId(id);
      await ensureOpen();
    },
    [ensureOpen],
  );

  useEffect(() => {
    let cancelled = false;
    void platform.ipc
      .get('/workflow/workspaces')
      .then((result: { list?: Array<{ id: string; planId: string; contributionId: string; state?: Record<string, unknown> }> }) => {
        if (cancelled) return;
        for (const item of result?.list || []) {
          void openToolTab({
            conversationId: 'workflow',
            messageId: `workflow:${item.planId}`,
            workspaceId: item.id,
            workspaceKey: item.contributionId,
            title: String(item.state?.title || '确认工作台'),
            payload: item.state || {},
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [openToolTab, platform.ipc]);

  const openPluginView = useCallback(
    async (input: PluginViewInput) => {
      const tab = (platform.workbenchNewTabs || []).find((item) => item.id === input.viewId);
      if (!tab) {
        message.warning(`未知工作台页：${input.viewId}`);
        return;
      }
      const id = pluginViewTabId(tab.id);
      const existing = pluginViewTabsRef.current.find((item) => item.id === id);
      const nextTab = withPluginViewSnapshot(
        existing,
        {
          kind: 'plugin-view' as const,
          id,
          viewId: tab.id,
          pluginId: tab.pluginId,
          title: t[tab.nameKey] || tab.nameKey,
        },
        input.params || {},
      );
      setPluginViewTabs((prev) => upsertPluginViewTab(prev, nextTab));
      setTabOrder((prev) => appendTabOrder(prev, id));
      setActiveId(id);
      await ensureOpen();
    },
    [ensureOpen, platform.workbenchNewTabs, t],
  );

  const updatePluginViewParams = useCallback((viewId: string, params: Record<string, string>) => {
    const id = pluginViewTabId(viewId);
    setPluginViewTabs((prev) =>
      prev.map((tab) =>
        tab.id === id ? withPluginViewSnapshot(tab, { ...tab, title: tab.title }, params) : tab,
      ),
    );
  }, []);

  const openPluginResource = useCallback(
    async (input: PluginResourceInput) => {
      const hub = (platform.hubs || []).find((item) => item.pluginId === input.pluginId);
      if (!hub) {
        message.warning('无法打开该资源');
        return;
      }
      const plugin = platform.plugins.find((item) => item.pluginId === input.pluginId);
      const fallbackTitle = (plugin ? t[plugin.nameKey] : '') || plugin?.pluginId || input.pluginId;
      const id = pluginResourceTabId(input.pluginId);
      const existing = pluginResourceTabsRef.current.find((item) => item.id === id);
      const nextTab = withPluginResourceSnapshot(
        existing,
        {
          kind: 'plugin-resource' as const,
          id,
          pluginId: input.pluginId,
          title: input.title || existing?.title || fallbackTitle,
        },
        input.location,
      );
      setPluginResourceTabs((prev) => upsertPluginViewTab(prev, nextTab));
      setTabOrder((prev) => appendTabOrder(prev, id));
      setActiveId(id);
      await ensureOpen();
    },
    [ensureOpen, platform.hubs, platform.plugins, t],
  );

  const updatePluginResourceLocation = useCallback((pluginId: string, location: Record<string, string>) => {
    const id = pluginResourceTabId(pluginId);
    setPluginResourceTabs((prev) =>
      prev.map((tab) =>
        tab.id === id ? withPluginResourceSnapshot(tab, { ...tab, title: tab.title }, location) : tab,
      ),
    );
  }, []);

  const requestFollowUp = useCallback(
    (conversationId: string, text: string) => {
      setPendingFollowUp({ conversationId, text });
      navigate(`/ai?conversationId=${encodeURIComponent(conversationId)}`);
    },
    [navigate],
  );

  const clearFollowUp = useCallback(() => {
    setPendingFollowUp(null);
  }, []);

  const navigateUrl = useCallback(
    async (url: string) => {
      const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
      const tabId = activeId && isWebTabId(activeId, toolIds, pluginViewIds, pluginResourceIds) ? activeId : null;
      if (!tabId) return;
      if (!normalizeBrowserUrl(url)) {
        message.warning('不是有效网址');
        return;
      }
      await withState(() => BrowserService.navigate(tabId, url), applyState);
    },
    [activeId, applyState, nonWebIds],
  );

  const goBack = useCallback(async () => {
    const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
    const tabId = activeId && isWebTabId(activeId, toolIds, pluginViewIds, pluginResourceIds) ? activeId : null;
    if (!tabId) return;
    await withState(() => BrowserService.goBack(tabId), applyState);
  }, [activeId, applyState, nonWebIds]);

  const goForward = useCallback(async () => {
    const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
    const tabId = activeId && isWebTabId(activeId, toolIds, pluginViewIds, pluginResourceIds) ? activeId : null;
    if (!tabId) return;
    await withState(() => BrowserService.goForward(tabId), applyState);
  }, [activeId, applyState, nonWebIds]);

  const reload = useCallback(async () => {
    const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
    const tabId = activeId && isWebTabId(activeId, toolIds, pluginViewIds, pluginResourceIds) ? activeId : null;
    if (!tabId) return;
    await withState(() => BrowserService.reload(tabId), applyState);
  }, [activeId, applyState, nonWebIds]);

  const extractActiveTab = useCallback(async () => {
    const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
    const tabId = activeId && isWebTabId(activeId, toolIds, pluginViewIds, pluginResourceIds) ? activeId : null;
    if (!tabId) return undefined;
    try {
      const result = await BrowserService.extractTab(tabId);
      if (result.status === 'blocked' || result.status === 'empty') {
        message.warning(result.reason || '未能拉取正文');
        return result;
      }
      if (extractHandler) {
        const url = state.tabs.find((tab) => tab.id === tabId)?.url || '';
        await extractHandler({ result, url });
      } else if (result.markdownPath) {
        message.success('已拉取正文');
      } else {
        message.success('已拉取正文');
      }
      return result;
    } catch (error) {
      message.error(error instanceof Error ? error.message : '拉取失败');
      return undefined;
    }
  }, [activeId, extractHandler, nonWebIds, state.tabs]);

  const reportBounds = useCallback((bounds: BrowserBoundsVo) => {
    pendingBounds.current = bounds;
    if (boundsRaf.current != null) return;
    boundsRaf.current = window.requestAnimationFrame(() => {
      boundsRaf.current = null;
      const next = pendingBounds.current;
      if (!next) return;
      void BrowserService.setBounds(next);
    });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (!meta) return;
      const key = event.key.toLowerCase();
      if (key === 't') {
        event.preventDefault();
        void createTab();
      } else if (key === 'w') {
        event.preventDefault();
        if (activeId) void closeTab(activeId);
      } else if (key === 'l') {
        const { toolIds, pluginViewIds, pluginResourceIds } = nonWebIds();
        if (!isWebTabId(activeId || '', toolIds, pluginViewIds, pluginResourceIds)) return;
        event.preventDefault();
        const handle = addressInputRef.current;
        const input = handle?.input ?? handle?.nativeElement ?? handle;
        input?.focus();
        input?.select?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeId, closeTab, createTab, nonWebIds, open]);

  useEffect(
    () => () => {
      if (boundsRaf.current != null) window.cancelAnimationFrame(boundsRaf.current);
      void BrowserService.setVisible(false).catch(() => undefined);
      void BrowserService.setBounds(EMPTY_BOUNDS).catch(() => undefined);
    },
    [],
  );

  const tabs = useMemo<WorkbenchTab[]>(() => {
    const next: WorkbenchTab[] = [];
    for (const id of tabOrder) {
      const tool = toolTabs.find((tab) => tab.id === id);
      if (tool) {
        next.push(tool);
        continue;
      }
      const pluginView = pluginViewTabs.find((tab) => tab.id === id);
      if (pluginView) {
        next.push(pluginView);
        continue;
      }
      const pluginResource = pluginResourceTabs.find((tab) => tab.id === id);
      if (pluginResource) {
        next.push(pluginResource);
        continue;
      }
      const web = state.tabs.find((tab) => tab.id === id);
      if (web) {
        next.push({ kind: 'web', id: web.id, title: web.title, loading: web.loading });
      }
    }
    return next;
  }, [pluginResourceTabs, pluginViewTabs, state.tabs, tabOrder, toolTabs]);

  const activeTab = tabs.find((tab) => tab.id === activeId);
  const activeWebTab =
    activeTab?.kind === 'web' ? state.tabs.find((tab) => tab.id === activeTab.id) : undefined;

  const value = useMemo<WorkbenchContextValue>(
    () => ({
      open,
      width,
      state,
      tabs,
      activeTabId: activeId,
      activeTab,
      activeWebTab,
      addressInputRef,
      pendingFollowUp,
      toggle,
      close,
      setWidth,
      setLeftReserve,
      createTab,
      closeTab,
      activateTab,
      openToolTab,
      openPluginView,
      openPluginResource,
      updatePluginViewParams,
      updatePluginResourceLocation,
      requestFollowUp,
      clearFollowUp,
      navigate: navigateUrl,
      goBack,
      goForward,
      reload,
      extractActiveTab,
      reportBounds,
      tools,
      workspaceHost,
    }),
    [
      activateTab,
      activeId,
      activeTab,
      activeWebTab,
      clearFollowUp,
      close,
      closeTab,
      createTab,
      updatePluginViewParams,
      extractActiveTab,
      goBack,
      goForward,
      navigateUrl,
      open,
      openPluginView,
      openPluginResource,
      openToolTab,
      pendingFollowUp,
      reload,
      reportBounds,
      requestFollowUp,
      setLeftReserve,
      setWidth,
      state,
      tabs,
      toggle,
      tools,
      updatePluginResourceLocation,
      updatePluginViewParams,
      width,
      workspaceHost,
    ],
  );

  const hostActions = useHostActions();

  useEffect(() => {
    const offWorkbench = hostActions.register(HOST_WORKBENCH_OPEN, (input) => {
      if (input === false) close();
      else if (!open) toggle();
    });
    const offBrowser = hostActions.register(HOST_BROWSER_OPEN, async (input) => {
      const url = typeof input === 'string' ? input : (input as { url?: string } | undefined)?.url;
      await BrowserService.setVisible(true);
      if (url) await BrowserService.createTab(url);
    });
    return () => {
      offWorkbench();
      offBrowser();
    };
  }, [close, hostActions, open, toggle]);

  return <WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider>;
}
