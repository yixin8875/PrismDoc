import { create } from 'zustand';
import type { UiLocale } from '@/i18n';
import { SidecarApiClient } from '@/services/api';
import {
  getSidecarInfo,
  isTauriRuntime,
  restartSidecar,
} from '@/services/tauri';
import {
  checkAppUpdate,
  downloadAndInstallUpdate,
} from '@/services/updater';
import type {
  BlockType,
  GlobalSearchHit,
  ParseConfig,
  ParsedBlock,
  ParsedDocument,
  ParseTier,
  ReocrMode,
  SidecarHealth,
  SidecarInfo,
  TaskItem,
} from '@/types/types';

export type TaskFilter = 'all' | 'processing' | 'completed' | 'failed';
export type PreviewTab = 'rendered' | 'markdown' | 'json' | 'ai';
export type BBoxFilter = 'all' | BlockType;
export type CanvasNavPanel = 'none' | 'toc' | 'thumbnails';
export type SettingsTabKey =
  | 'engine'
  | 'models'
  | 'ai'
  | 'kb'
  | 'automation'
  | 'diagnostics'
  | 'about';
export type ThemeMode = 'dark' | 'light';

const sseCleanups = new Map<string, () => void>();
let toastTimer: number | undefined;

function getInitialLocale(): UiLocale {
  if (typeof window === 'undefined') return 'zh';
  return window.localStorage.getItem('prismdoc-locale') === 'en' ? 'en' : 'zh';
}

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const saved = window.localStorage.getItem('mineru-studio-theme');
  return saved === 'light' ? 'light' : 'dark';
}

function applyThemeClass(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  window.localStorage.setItem('mineru-studio-theme', theme);
}

interface AppState {
  // Theme & layout
  theme: ThemeMode;
  locale: UiLocale;
  sidebarCollapsed: boolean;
  rightPaneWidthPercent: number;
  isSettingsOpen: boolean;
  settingsActiveTab: SettingsTabKey;
  isOnboardingOpen: boolean;
  isCollectionChatOpen: boolean;
  collectionChatTaskIds: string[];
  isCommandPaletteOpen: boolean;
  toastMessage: string | null;

  // Bilingual block translation
  bilingualMode: boolean;
  bilingualTargetLang: 'zh' | 'en';
  translatingTaskId: string | null;

  // Auto-updater
  updateChecking: boolean;
  updateAvailableVersion: string | null;
  updateNotes: string | null;
  updateInstalling: boolean;
  updateProgress: number;

  // Sidecar
  sidecarInfo: SidecarInfo;
  health: SidecarHealth | null;
  apiClient: SidecarApiClient | null;

  // Config
  config: ParseConfig | null;

  // Tasks & results
  tasks: TaskItem[];
  taskFilter: TaskFilter;
  activeTaskId: string | null;
  importPageRange: string;
  documents: Record<string, ParsedDocument>;
  loadingResultTaskId: string | null;

  // Canvas & sync state
  currentPage: number;
  zoom: number;
  fitWidth: boolean;
  showBBoxes: boolean;
  bboxFilter: BBoxFilter;
  activeBlockId: string | null;
  hoveredBlockId: string | null;
  selectionSource: 'canvas' | 'preview' | null;
  selectionNonce: number;
  previewTab: PreviewTab;
  canvasNavPanel: CanvasNavPanel;
  regionSelectMode: boolean;
  reocringRegion: boolean;

  // Actions
  initSidecar: () => Promise<void>;
  checkSidecarHealth: () => Promise<void>;
  handleRestartSidecar: () => Promise<void>;
  degradeAndRetryTask: (
    taskId: string,
    patch: Partial<ParseConfig>,
  ) => Promise<void>;
  toggleTheme: () => void;
  toggleLocale: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setRightPaneWidthPercent: (pct: number) => void;
  setSettingsOpen: (open: boolean) => void;
  openSettingsTab: (tab: SettingsTabKey) => void;
  setOnboardingOpen: (open: boolean) => void;
  openCollectionChat: (taskIds?: string[]) => void;
  setCollectionChatOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setBilingualMode: (enabled: boolean) => void;
  setBilingualTargetLang: (lang: 'zh' | 'en') => void;
  translateDocumentBlocks: (
    taskId: string,
    options?: {
      pageIndex?: number;
      blockIds?: string[];
      overwrite?: boolean;
    },
  ) => Promise<void>;
  showToast: (msg: string) => void;

  saveConfig: (cfg: ParseConfig) => Promise<void>;
  quickSwitchTier: (tier: ParseTier) => Promise<void>;
  setImportPageRange: (range: string) => void;
  importFiles: (filePaths: string[], pageRangeOverride?: string) => Promise<void>;
  refreshTasks: () => Promise<void>;
  selectTask: (taskId: string) => Promise<void>;
  jumpToSearchHit: (hit: GlobalSearchHit) => Promise<void>;
  deleteTask: (taskId: string) => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  retryTask: (
    taskId: string,
    options?: { pageRange?: string; resumeChunks?: boolean },
  ) => Promise<void>;
  updateBlockContent: (
    taskId: string,
    blockId: string,
    content: string,
  ) => Promise<void>;
  setTaskFilter: (filter: TaskFilter) => void;

  setCurrentPage: (page: number) => void;
  setZoom: (zoom: number) => void;
  setFitWidth: (fit: boolean) => void;
  setShowBBoxes: (show: boolean) => void;
  setBBoxFilter: (filter: BBoxFilter) => void;
  setActiveBlockId: (id: string | null) => void;
  setHoveredBlockId: (id: string | null) => void;
  selectBlockFromCanvas: (block: ParsedBlock) => void;
  selectBlockFromPreview: (block: ParsedBlock) => void;
  setPreviewTab: (tab: PreviewTab) => void;
  setCanvasNavPanel: (panel: CanvasNavPanel) => void;
  setRegionSelectMode: (enabled: boolean) => void;
  reocrCanvasRegion: (
    taskId: string,
    pageIndex: number,
    bbox: [number, number, number, number],
    mode: ReocrMode,
  ) => Promise<void>;
  checkForUpdates: (silent?: boolean) => Promise<void>;
  installAppUpdate: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => {
  const initialTheme = getInitialTheme();
  applyThemeClass(initialTheme);

  const subscribeToTask = (client: SidecarApiClient, taskId: string) => {
    sseCleanups.get(taskId)?.();
    const cleanup = client.subscribeTaskEvents(taskId, (ev) => {
      set((state) => ({
        tasks: state.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: ev.status,
                stage: ev.message || ev.stage,
                progress: ev.progress,
                pageCount: ev.page_count ?? t.pageCount,
                durationMs: ev.duration_ms ?? t.durationMs,
                errorMessage: ev.status === 'failed' ? ev.message : undefined,
              }
            : t,
        ),
      }));

      if (ev.status === 'completed') {
        sseCleanups.delete(taskId);
        void fetchResult(client, taskId);
        const finished = get().tasks.find((t) => t.id === taskId);
        if (finished) {
          get().showToast(`解析完成：${finished.fileName}`);
        }
      } else if (ev.status === 'failed') {
        sseCleanups.delete(taskId);
        get().showToast(`解析失败：${ev.message}`);
      } else if (ev.status === 'cancelled') {
        sseCleanups.delete(taskId);
        get().showToast('已中止解析任务');
      }
    });
    sseCleanups.set(taskId, cleanup);
  };

  const fetchResult = async (client: SidecarApiClient, taskId: string) => {
    set({ loadingResultTaskId: taskId });
    try {
      const doc = await client.getTaskResult(taskId);
      set((state) => ({
        documents: { ...state.documents, [taskId]: doc },
        loadingResultTaskId:
          state.loadingResultTaskId === taskId ? null : state.loadingResultTaskId,
      }));
    } catch {
      set((state) => ({
        loadingResultTaskId:
          state.loadingResultTaskId === taskId ? null : state.loadingResultTaskId,
      }));
    }
  };

  const hydrateFromSidecar = async (baseUrl: string) => {
    const client = new SidecarApiClient(baseUrl);
    const [health, config, tasks] = await Promise.all([
      client.getHealth(),
      client.getConfig(),
      client.listTasks(),
    ]);
    set({
      apiClient: client,
      health,
      config,
      tasks,
    });

    for (const task of tasks) {
      if (task.status === 'queued' || task.status === 'processing') {
        subscribeToTask(client, task.id);
      }
    }

    const currentActive = get().activeTaskId;
    if (!currentActive && tasks.length > 0) {
      const first = tasks[0];
      set({ activeTaskId: first.id, currentPage: 1, activeBlockId: null });
      if (first.status === 'completed') {
        void fetchResult(client, first.id);
      }
    }
  };

  return {
    theme: initialTheme,
    locale: getInitialLocale(),
    sidebarCollapsed: false,
    rightPaneWidthPercent: 42,
    isSettingsOpen: false,
    settingsActiveTab: 'engine',
    isOnboardingOpen: false,
    isCollectionChatOpen: false,
    collectionChatTaskIds: [],
    isCommandPaletteOpen: false,
    toastMessage: null,

    bilingualMode: false,
    bilingualTargetLang: 'zh',
    translatingTaskId: null,

    updateChecking: false,
    updateAvailableVersion: null,
    updateNotes: null,
    updateInstalling: false,
    updateProgress: 0,

    sidecarInfo: {
      baseUrl: '',
      status: 'starting',
      message: '正在连接 Python Sidecar...',
    },
    health: null,
    apiClient: null,
    config: null,

    tasks: [],
    taskFilter: 'all',
    activeTaskId: null,
    importPageRange: '',
    documents: {},
    loadingResultTaskId: null,

    currentPage: 1,
    zoom: 100,
    fitWidth: false,
    showBBoxes: true,
    bboxFilter: 'all',
    activeBlockId: null,
    hoveredBlockId: null,
    selectionSource: null,
    selectionNonce: 0,
    previewTab: 'rendered',
    canvasNavPanel: 'none',
    regionSelectMode: false,
    reocringRegion: false,

    initSidecar: async () => {
      const maxAttempts = 65; // up to ~26s (> Rust 20s poller timeout)
      for (let i = 0; i < maxAttempts; i += 1) {
        try {
          const info = await getSidecarInfo();
          set({ sidecarInfo: info });
          if (info.status === 'ready' && info.baseUrl) {
            await hydrateFromSidecar(info.baseUrl);
            const after = get();
            const onboarded =
              typeof window !== 'undefined' &&
              window.localStorage.getItem('prismdoc-onboarded-v1') === '1';
            const hasCloudToken = Boolean(after.config?.remoteApiKey?.trim());
            const isLocalReal = after.health?.mode === 'real';
            if (
              !onboarded &&
              !hasCloudToken &&
              !isLocalReal &&
              after.tasks.length === 0
            ) {
              set({ isOnboardingOpen: true });
            }
            return;
          }
          if (info.status === 'needs_setup' || info.status === 'error') {
            if (isTauriRuntime()) {
              set({ isOnboardingOpen: true });
            }
            return;
          }
        } catch (err) {
          set({
            sidecarInfo: {
              baseUrl: '',
              status: 'error',
              message: err instanceof Error ? err.message : String(err),
            },
          });
          if (isTauriRuntime()) {
            set({ isOnboardingOpen: true });
          }
          return;
        }
        await new Promise((r) => window.setTimeout(r, 400));
      }
      if (get().sidecarInfo.status === 'starting') {
        set({
          sidecarInfo: {
            baseUrl: '',
            status: 'needs_setup',
            message: '本地服务初始化超时，请通过新手引导一键配置运行环境',
          },
          isOnboardingOpen: isTauriRuntime(),
        });
      }
    },

    handleRestartSidecar: async () => {
      sseCleanups.forEach((fn) => fn());
      sseCleanups.clear();
      set({
        health: null,
        sidecarInfo: {
          baseUrl: '',
          status: 'starting',
          message: '正在重启 Python Sidecar...',
        },
      });
      try {
        const info = await restartSidecar();
        set({ sidecarInfo: info });
        if (info.status === 'ready' && info.baseUrl) {
          await hydrateFromSidecar(info.baseUrl);
          get().showToast('Python Sidecar 已重启');
        }
      } catch (err) {
        set({
          sidecarInfo: {
            baseUrl: '',
            status: 'error',
            message: err instanceof Error ? err.message : String(err),
          },
        });
      }
    },

    checkSidecarHealth: async () => {
      const state = get();
      try {
        const info = await getSidecarInfo();
        if (state.sidecarInfo.status !== 'ready') {
          set({ sidecarInfo: info });
          if (info.status === 'ready' && info.baseUrl) {
            await hydrateFromSidecar(info.baseUrl);
          }
          return;
        }
        if (info.status !== 'ready') {
          set({ sidecarInfo: info, health: null });
          return;
        }
        if (!state.apiClient) return;
        const health = await state.apiClient.getHealth();
        set({ health });
      } catch {
        set((prev) => ({
          health: null,
          sidecarInfo: {
            ...prev.sidecarInfo,
            status: 'error',
            message: 'Python Sidecar 心跳检测失败，可能已崩溃',
          },
        }));
      }
    },

    degradeAndRetryTask: async (taskId, patch) => {
      const state = get();
      if (!state.apiClient || !state.config) return;
      const nextCfg: ParseConfig = { ...state.config, ...patch };
      const saved = await state.apiClient.updateConfig(nextCfg);
      set({ config: saved });
      await get().retryTask(taskId);
      get().showToast('已应用降级配置并重新开始解析');
    },

    toggleTheme: () => {
      const next: ThemeMode = get().theme === 'dark' ? 'light' : 'dark';
      applyThemeClass(next);
      set({ theme: next });
    },

    toggleLocale: () => {
      const next: UiLocale = get().locale === 'zh' ? 'en' : 'zh';
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('prismdoc-locale', next);
      }
      set({ locale: next });
    },

    setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),

    setRightPaneWidthPercent: (pct) =>
      set({ rightPaneWidthPercent: Math.max(28, Math.min(55, pct)) }),

    setSettingsOpen: (open) => set({ isSettingsOpen: open }),
    openSettingsTab: (tab) =>
      set({ settingsActiveTab: tab, isSettingsOpen: true }),
    setOnboardingOpen: (open) => set({ isOnboardingOpen: open }),
    openCollectionChat: (taskIds) => {
      const completed = get()
        .tasks.filter((t) => t.status === 'completed')
        .map((t) => t.id);
      const chosen =
        taskIds && taskIds.length > 0 ? taskIds : completed.slice(0, 5);
      set({
        collectionChatTaskIds: chosen,
        isCollectionChatOpen: true,
      });
    },
    setCollectionChatOpen: (open) => set({ isCollectionChatOpen: open }),
    setCommandPaletteOpen: (open) => set({ isCommandPaletteOpen: open }),
    setBilingualMode: (enabled) => set({ bilingualMode: enabled }),
    setBilingualTargetLang: (lang) => set({ bilingualTargetLang: lang }),

    translateDocumentBlocks: async (taskId, options) => {
      const { apiClient, bilingualTargetLang, translatingTaskId } = get();
      if (!apiClient || translatingTaskId) return;
      set({ translatingTaskId: taskId, bilingualMode: true });
      try {
        const res = await apiClient.translateBlocks(taskId, {
          targetLang: bilingualTargetLang,
          pageIndex: options?.pageIndex,
          blockIds: options?.blockIds,
          overwrite: options?.overwrite ?? false,
        });
        set((state) => {
          const existing = state.documents[taskId];
          if (!existing) return { translatingTaskId: null };
          return {
            translatingTaskId: null,
            documents: {
              ...state.documents,
              [taskId]: {
                ...existing,
                blocks: res.blocks,
              },
            },
          };
        });
        if (res.translatedCount > 0) {
          get().showToast(
            `双语对照翻译完成：新增 ${res.translatedCount} 个区块（${res.model}）`,
          );
        } else if (res.skippedCount > 0) {
          get().showToast(`当前范围内 ${res.skippedCount} 个区块均已有译文`);
        } else {
          get().showToast('当前范围没有可翻译的文本区块');
        }
      } catch (err) {
        set({ translatingTaskId: null });
        get().showToast(
          `双语翻译失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    showToast: (msg) => {
      if (toastTimer) window.clearTimeout(toastTimer);
      set({ toastMessage: msg });
      toastTimer = window.setTimeout(() => {
        set({ toastMessage: null });
      }, 2400);
    },

    saveConfig: async (cfg) => {
      const client = get().apiClient;
      if (!client) return;
      const saved = await client.updateConfig(cfg);
      set({ config: saved, isSettingsOpen: false });
      get().showToast('解析引擎配置已保存并生效');
    },

    quickSwitchTier: async (tier) => {
      const { apiClient, config } = get();
      if (!apiClient || !config) return;
      if (config.tier === tier) return;
      const next: ParseConfig = { ...config, tier };
      set({ config: next });
      try {
        const saved = await apiClient.updateConfig(next);
        set({ config: saved });
        const label = tier.charAt(0).toUpperCase() + tier.slice(1);
        get().showToast(`已切换解析档位：${label}`);
      } catch (err) {
        set({ config });
        get().showToast(
          `切换档位失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    setImportPageRange: (range) => set({ importPageRange: range }),

    importFiles: async (filePaths, pageRangeOverride) => {
      const client = get().apiClient;
      if (!client) {
        get().showToast('Python Sidecar 尚未就绪');
        return;
      }
      const validPaths = filePaths.filter((p) =>
        /\.(pdf|png|jpe?g|docx|pptx)$/i.test(p),
      );
      if (validPaths.length === 0) {
        get().showToast('仅支持 PDF / PNG / JPG / DOCX / PPTX 文档');
        return;
      }
      const effectiveRange = (
        pageRangeOverride !== undefined
          ? pageRangeOverride
          : get().importPageRange
      ).trim();
      try {
        const created = await client.createTasks(
          validPaths,
          undefined,
          effectiveRange || undefined,
        );
        set((state) => ({
          tasks: [...created, ...state.tasks],
          activeTaskId: created[0]?.id ?? state.activeTaskId,
          currentPage: 1,
          activeBlockId: null,
        }));
        for (const task of created) {
          subscribeToTask(client, task.id);
        }
        get().showToast(
          `已加入解析队列（${created.length} 个文档${effectiveRange ? ` · 页码 ${effectiveRange}` : ''}）`,
        );
      } catch (err) {
        get().showToast(
          `导入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    refreshTasks: async () => {
      const client = get().apiClient;
      if (!client) return;
      try {
        const latest = await client.listTasks();
        const prevIds = new Set(get().tasks.map((t) => t.id));
        set({ tasks: latest });
        for (const t of latest) {
          if (
            (t.status === 'queued' || t.status === 'processing') &&
            !sseCleanups.has(t.id)
          ) {
            subscribeToTask(client, t.id);
          }
          if (!prevIds.has(t.id)) {
            get().showToast(`监听目录自动导入：${t.fileName}`);
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    },

    selectTask: async (taskId) => {
      set({
        activeTaskId: taskId,
        currentPage: 1,
        activeBlockId: null,
        hoveredBlockId: null,
      });
      const state = get();
      const task = state.tasks.find((t) => t.id === taskId);
      if (
        task &&
        task.status === 'completed' &&
        !state.documents[taskId] &&
        state.apiClient
      ) {
        await fetchResult(state.apiClient, taskId);
      }
    },

    jumpToSearchHit: async (hit) => {
      const state = get();
      if (state.activeTaskId !== hit.taskId) {
        await get().selectTask(hit.taskId);
      }
      set((s) => ({
        currentPage: hit.pageIndex,
        activeBlockId: hit.blockId,
        selectionSource: 'canvas',
        selectionNonce: s.selectionNonce + 1,
        previewTab: 'rendered',
        showBBoxes: true,
        bboxFilter: 'all',
      }));
    },

    deleteTask: async (taskId) => {
      const client = get().apiClient;
      if (!client) return;
      sseCleanups.get(taskId)?.();
      sseCleanups.delete(taskId);
      await client.deleteTask(taskId);
      set((state) => {
        const nextTasks = state.tasks.filter((t) => t.id !== taskId);
        const nextDocs = { ...state.documents };
        delete nextDocs[taskId];
        const nextActive =
          state.activeTaskId === taskId
            ? (nextTasks[0]?.id ?? null)
            : state.activeTaskId;
        return {
          tasks: nextTasks,
          documents: nextDocs,
          activeTaskId: nextActive,
          activeBlockId: null,
          currentPage: 1,
        };
      });
      get().showToast('已删除任务');
    },

    cancelTask: async (taskId) => {
      const client = get().apiClient;
      if (!client) return;
      try {
        const updated = await client.cancelTask(taskId);
        sseCleanups.get(taskId)?.();
        sseCleanups.delete(taskId);
        set((state) => ({
          tasks: state.tasks.map((t) => (t.id === taskId ? updated : t)),
        }));
        get().showToast('已中止解析任务');
      } catch (err) {
        get().showToast(
          `中止失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    retryTask: async (taskId, options) => {
      const client = get().apiClient;
      if (!client) return;
      const updated = await client.retryTask(taskId, options);
      set((state) => {
        const nextDocs = { ...state.documents };
        delete nextDocs[taskId];
        return {
          tasks: state.tasks.map((t) => (t.id === taskId ? updated : t)),
          documents: nextDocs,
          activeBlockId: null,
        };
      });
      subscribeToTask(client, taskId);
      get().showToast(
        options?.pageRange
          ? `已按页码 (${options.pageRange}) 重新解析`
          : '已重新加入解析队列（支持断点续传）',
      );
    },

    updateBlockContent: async (taskId, blockId, content) => {
      const client = get().apiClient;
      if (!client) return;
      const updatedDoc = await client.updateBlock(taskId, blockId, content);
      set((state) => ({
        documents: { ...state.documents, [taskId]: updatedDoc },
      }));
      get().showToast('已保存修改并同步至本地文件');
    },

    setTaskFilter: (filter) => set({ taskFilter: filter }),
    setCurrentPage: (page) => set({ currentPage: Math.max(1, page) }),
    setZoom: (zoom) =>
      set({ zoom: Math.max(50, Math.min(200, zoom)), fitWidth: false }),
    setFitWidth: (fit) => set({ fitWidth: fit }),
    setShowBBoxes: (show) => set({ showBBoxes: show }),
    setBBoxFilter: (filter) => set({ bboxFilter: filter }),
    setActiveBlockId: (id) =>
      set({ activeBlockId: id, selectionSource: null }),
    setHoveredBlockId: (id) => set({ hoveredBlockId: id }),
    selectBlockFromCanvas: (block) =>
      set((state) => ({
        activeBlockId: block.id,
        selectionSource: 'canvas',
        selectionNonce: state.selectionNonce + 1,
        previewTab: state.previewTab === 'rendered' ? state.previewTab : 'rendered',
      })),
    selectBlockFromPreview: (block) =>
      set((state) => ({
        activeBlockId: block.id,
        selectionSource: 'preview',
        selectionNonce: state.selectionNonce + 1,
        currentPage: block.pageIndex,
        showBBoxes: true,
        bboxFilter:
          state.bboxFilter !== 'all' && state.bboxFilter !== block.type
            ? 'all'
            : state.bboxFilter,
      })),
    setPreviewTab: (tab) => set({ previewTab: tab }),
    setCanvasNavPanel: (panel) => set({ canvasNavPanel: panel }),
    setRegionSelectMode: (enabled) => set({ regionSelectMode: enabled }),

    reocrCanvasRegion: async (taskId, pageIndex, bbox, mode) => {
      const client = get().apiClient;
      if (!client || get().reocringRegion) return;
      set({ reocringRegion: true });
      try {
        const res = await client.reocrRegion(taskId, {
          pageIndex,
          bbox,
          mode,
        });
        set((state) => ({
          reocringRegion: false,
          regionSelectMode: false,
          documents: {
            ...state.documents,
            [taskId]: res.document,
          },
          activeBlockId: res.blockId,
          selectionSource: 'canvas',
          selectionNonce: state.selectionNonce + 1,
          previewTab: 'rendered',
          showBBoxes: true,
        }));
        get().showToast(`局部重识完成（${res.engine}），已更新对应区块`);
      } catch (err) {
        set({ reocringRegion: false });
        get().showToast(
          `局部重识失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    checkForUpdates: async (silent = false) => {
      if (get().updateChecking) return;
      set({ updateChecking: true });
      try {
        const res = await checkAppUpdate();
        if (res.available && res.version) {
          set({
            updateAvailableVersion: res.version,
            updateNotes: res.body ?? null,
          });
          if (!silent) {
            get().showToast(`发现新版本 v${res.version}，可一键升级`);
          }
        } else {
          set({ updateAvailableVersion: null, updateNotes: null });
          if (!silent) {
            get().showToast('当前已是最新版本');
          }
        }
      } catch (err) {
        if (!silent) {
          get().showToast(
            `检查更新失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } finally {
        set({ updateChecking: false });
      }
    },

    installAppUpdate: async () => {
      if (get().updateInstalling) return;
      set({ updateInstalling: true, updateProgress: 0 });
      try {
        await downloadAndInstallUpdate((pct) => {
          set({ updateProgress: pct });
        });
      } catch (err) {
        set({ updateInstalling: false });
        get().showToast(
          `更新安装失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
});
