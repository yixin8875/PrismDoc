import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpCircle,
  BookOpen,
  CheckCircle2,
  CloudDownload,
  Copy,
  Cpu,
  ExternalLink,
  HardDrive,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { isTauriRuntime, pickDirectory } from '@/services/tauri';
import { APP_VERSION } from '@/services/updater';
import { type SettingsTabKey, useAppStore } from '@/store/useAppStore';
import type {
  ConnectivityCheckItem,
  DiagnosticsReport,
  InferenceBackend,
  McpConfigResponse,
  ModelsStatusResponse,
  ParseConfig,
  ParseTier,
  SemanticIndexStats,
  WatchStatusResponse,
} from '@/types/types';
import { PrismDocLogo } from '../layout/PrismDocLogo';

const SETTINGS_NAV: {
  id: SettingsTabKey;
  label: string;
  desc: string;
  icon: typeof SlidersHorizontal;
}[] = [
  {
    id: 'engine',
    label: '解析引擎',
    desc: '档位、云端 API 与路由',
    icon: SlidersHorizontal,
  },
  {
    id: 'models',
    label: '模型与目录',
    desc: '本地权重与缓存路径',
    icon: HardDrive,
  },
  {
    id: 'ai',
    label: 'AI 与双语伴读',
    desc: 'OpenAI / DeepSeek / Ollama',
    icon: Sparkles,
  },
  {
    id: 'kb',
    label: '知识库与图床',
    desc: 'Obsidian / Notion / 飞书 / S3',
    icon: BookOpen,
  },
  {
    id: 'automation',
    label: '自动化与 MCP',
    desc: '目录监听、Webhook 与 MCP',
    icon: Workflow,
  },
  {
    id: 'diagnostics',
    label: '诊断中心',
    desc: '运行日志、连通性与缓存清理',
    icon: Activity,
  },
  {
    id: 'about',
    label: '关于与更新',
    desc: '版本、在线升级与引导',
    icon: Info,
  },
];

const TIER_OPTIONS: {
  key: ParseTier;
  name: string;
  badge: string;
  desc: string;
}[] = [
  {
    key: 'flash',
    name: 'Flash',
    badge: '极速',
    desc: '纯文本层快速提取，几乎不占显存',
  },
  {
    key: 'basic',
    name: 'Basic',
    badge: '通用',
    desc: '适合清晰排版 PDF，速度与质量平衡',
  },
  {
    key: 'standard',
    name: 'Standard',
    badge: '推荐',
    desc: '复杂双栏、公式与表格高精度解析',
  },
  {
    key: 'advanced',
    name: 'Advanced',
    badge: '旗舰',
    desc: '疑难扫描件与密集学术公式（需较高显存或云端）',
  },
];

const BACKEND_OPTIONS: { value: InferenceBackend; label: string }[] = [
  { value: 'auto', label: '本地 Auto（自动检测 DirectML / CUDA / MPS / CPU）' },
  { value: 'mineru_api', label: '远程 · MinerU 官方云端 API v4（自动 ≤200 页分片）' },
  { value: 'remote_http', label: '远程 · 自建 MinerU HTTP 服务（自动 ≤200 页分片）' },
  { value: 'cuda', label: '本地 GPU 强制模式（CUDA / DirectML）' },
  { value: 'mps', label: '本地 Apple Silicon（MPS）' },
  { value: 'cpu', label: '本地纯 CPU 模式（兼容优先）' },
];

const AI_PRESETS = [
  {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
  },
];

const DEFAULT_CONFIG: ParseConfig = {
  tier: 'standard',
  backend: 'auto',
  remoteBaseUrl: 'https://mineru.net/api/v4',
  remoteApiKey: '',
  apiChunkMaxPages: 200,
  apiConcurrency: 2,
  smartRoutingEnabled: false,
  smartRoutingPageThreshold: 30,
  watchEnabled: false,
  watchDir: '',
  aiBaseUrl: 'https://api.openai.com/v1',
  aiApiKey: '',
  aiModel: 'gpt-4o-mini',
  obsidianVaultDir: '',
  obsidianSubfolder: 'PrismDoc',
  notionApiKey: '',
  notionParentPageId: '',
  feishuWebhookUrl: '',
  feishuWebhookSecret: '',
  imageHostEnabled: false,
  imageHostEndpoint: '',
  imageHostBucket: '',
  imageHostRegion: 'auto',
  imageHostAccessKey: '',
  imageHostSecretKey: '',
  imageHostPublicUrl: '',
  enableFormula: true,
  enableTable: true,
  extractImages: true,
  ocrLang: 'auto',
  outputDir: '',
  modelDir: '',
};

export function SettingsDrawer() {
  const isOpen = useAppStore((s) => s.isSettingsOpen);
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const storeActiveTab = useAppStore((s) => s.settingsActiveTab);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const config = useAppStore((s) => s.config);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const apiClient = useAppStore((s) => s.apiClient);
  const showToast = useAppStore((s) => s.showToast);
  const updateChecking = useAppStore((s) => s.updateChecking);
  const updateAvailableVersion = useAppStore((s) => s.updateAvailableVersion);
  const updateNotes = useAppStore((s) => s.updateNotes);
  const updateInstalling = useAppStore((s) => s.updateInstalling);
  const updateProgress = useAppStore((s) => s.updateProgress);
  const checkForUpdates = useAppStore((s) => s.checkForUpdates);
  const installAppUpdate = useAppStore((s) => s.installAppUpdate);

  const [activeTab, setActiveTab] = useState<SettingsTabKey>('engine');
  const [draft, setDraft] = useState<ParseConfig>(config ?? DEFAULT_CONFIG);
  const [saving, setSaving] = useState(false);
  const [modelsStatus, setModelsStatus] = useState<ModelsStatusResponse | null>(
    null,
  );
  const [watchStatus, setWatchStatus] = useState<WatchStatusResponse | null>(
    null,
  );
  const [mcpConfig, setMcpConfig] = useState<McpConfigResponse | null>(null);
  const [semanticStats, setSemanticStats] = useState<SemanticIndexStats | null>(
    null,
  );
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [connectivity, setConnectivity] = useState<ConnectivityCheckItem[]>([]);
  const [checkingConn, setCheckingConn] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [modelSource, setModelSource] = useState<'modelscope' | 'huggingface'>(
    'modelscope',
  );
  const [newTplName, setNewTplName] = useState('');
  const [newTplFormat, setNewTplFormat] = useState<'markdown' | 'json'>(
    'markdown',
  );
  const [newTplPrompt, setNewTplPrompt] = useState('');

  const fetchSidecarMeta = useCallback(async () => {
    if (!apiClient) return;
    try {
      const [status, watch, mcp, sem, diag] = await Promise.all([
        apiClient.getModelsStatus(),
        apiClient.getWatchStatus(),
        apiClient.getMcpConfig(),
        apiClient.getSemanticIndexStats(),
        apiClient.getDiagnostics(),
      ]);
      setModelsStatus(status);
      setWatchStatus(watch);
      setMcpConfig(mcp);
      setSemanticStats(sem);
      setDiagnostics(diag);
    } catch {
      // Ignore if sidecar offline
    }
  }, [apiClient]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(storeActiveTab);
      setDraft({ ...DEFAULT_CONFIG, ...(config ?? {}) });
      void fetchSidecarMeta();
    }
  }, [config, isOpen, storeActiveTab, fetchSidecarMeta]);

  useEffect(() => {
    if (!isOpen || !apiClient || !modelsStatus?.downloading) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await apiClient.getModelsStatus();
        setModelsStatus(next);
        if (!next.downloading) {
          if (next.downloadError) {
            showToast('模型下载失败，请查看错误详情');
          } else if (next.downloadMessage) {
            showToast(next.downloadMessage);
          }
        }
      } catch {
        // Ignore transient poll error
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [isOpen, apiClient, modelsStatus?.downloading, showToast]);

  const handleDownloadModels = async (tier: 'basic' | 'standard') => {
    if (!apiClient) {
      showToast('请先完成新手引导初始化本地运行环境');
      return;
    }
    try {
      const next = await apiClient.downloadModels(tier, modelSource);
      setModelsStatus(next);
      showToast(`已开始从 ${modelSource} 下载 ${tier} 档位模型`);
    } catch (err) {
      showToast(
        `触发模型下载失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleBrowse = async (
    field: 'outputDir' | 'modelDir' | 'watchDir' | 'obsidianVaultDir',
  ) => {
    if (!isTauriRuntime()) {
      showToast('请在桌面端使用系统目录选择器，或直接编辑路径');
      return;
    }
    const dir = await pickDirectory();
    if (dir) {
      setDraft((prev) => ({ ...prev, [field]: dir }));
    }
  };

  const handleSave = async () => {
    if (!apiClient) {
      showToast('本地服务尚未就绪，请先完成新手引导初始化环境');
      setOpen(false);
      setOnboardingOpen(true);
      return;
    }
    setSaving(true);
    try {
      await saveConfig(draft);
    } catch (err) {
      showToast(
        `保存失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const isRemote =
    draft.backend === 'mineru_api' || draft.backend === 'remote_http';
  const currentTabMeta =
    SETTINGS_NAV.find((n) => n.id === activeTab) ?? SETTINGS_NAV[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-[860px] h-[min(640px,88vh)] rounded-2xl bg-white dark:bg-surface-panel border border-gray-200 dark:border-surface-border shadow-2xl flex overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation Sidebar */}
        <aside className="w-[210px] shrink-0 bg-gray-50/90 dark:bg-black/25 border-r border-gray-200 dark:border-surface-border flex flex-col">
          <div className="px-4 py-4 border-b border-gray-200/80 dark:border-surface-border flex items-center gap-2.5">
            <PrismDocLogo className="w-6 h-6 rounded-md shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                PrismDoc 设置
              </div>
              <div className="text-[10px] font-mono text-gray-400">
                v{APP_VERSION}
              </div>
            </div>
          </div>

          <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
            {SETTINGS_NAV.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full text-left px-3 py-2 rounded-xl flex items-start gap-2.5 transition ${
                    active
                      ? 'bg-white dark:bg-surface-elevated text-gray-900 dark:text-white shadow-sm border border-gray-200/90 dark:border-surface-border'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200/50 dark:hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      active
                        ? 'text-brand-500'
                        : 'text-gray-400 dark:text-gray-500'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium leading-tight">
                      {item.label}
                    </div>
                    <div className="text-[10px] text-gray-400 dark:text-gray-500 truncate mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          <div className="p-2.5 border-t border-gray-200/80 dark:border-surface-border">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setOnboardingOpen(true);
              }}
              className="w-full px-3 py-2 rounded-xl text-[11px] font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200/60 dark:hover:bg-white/5 flex items-center gap-2 transition"
            >
              <Rocket className="w-3.5 h-3.5 text-brand-500 shrink-0" />
              <span>打开新手快速引导</span>
            </button>
          </div>
        </aside>

        {/* Right Detail Panel */}
        <section className="flex-1 min-w-0 flex flex-col">
          {/* Panel Header */}
          <div className="px-6 py-4 border-b border-gray-200 dark:border-surface-border flex items-center justify-between shrink-0">
            <div>
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                {currentTabMeta.label}
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                {currentTabMeta.desc}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 transition"
              title="关闭设置"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable Tab Content */}
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {activeTab === 'engine' && (
              <>
                {/* Tier selector */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    解析模型档位
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {TIER_OPTIONS.map((t) => {
                      const active = draft.tier === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => setDraft((p) => ({ ...p, tier: t.key }))}
                          className={`p-3 rounded-xl border text-left transition ${
                            active
                              ? 'border-brand-500 bg-brand-500/[0.08]'
                              : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-gray-900 dark:text-white">
                              {t.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">
                              {t.badge}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                            {t.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Inference backend */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    推理后端模式
                  </label>
                  <select
                    value={draft.backend}
                    onChange={(e) => {
                      const nextBackend = e.target.value as InferenceBackend;
                      setDraft((p) => ({
                        ...p,
                        backend: nextBackend,
                        remoteBaseUrl:
                          nextBackend === 'mineru_api' && !p.remoteBaseUrl
                            ? 'https://mineru.net/api/v4'
                            : p.remoteBaseUrl,
                      }));
                    }}
                    className="w-full rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-3 py-2 text-xs text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  >
                    {BACKEND_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Cloud / Remote API config */}
                {(isRemote || draft.smartRoutingEnabled) && (
                  <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                        {draft.backend === 'remote_http'
                          ? '自建 MinerU HTTP 服务配置'
                          : 'MinerU 官方云端 API v4 配置'}
                      </span>
                      <a
                        href="https://mineru.net/apiManage/token"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-brand-500 hover:underline inline-flex items-center gap-1"
                      >
                        <span>获取 API Token</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    <div className="space-y-2">
                      <input
                        type="text"
                        value={draft.remoteBaseUrl ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            remoteBaseUrl: e.target.value,
                          }))
                        }
                        placeholder="https://mineru.net/api/v4"
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                      />
                      <input
                        type="password"
                        value={draft.remoteApiKey ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            remoteApiKey: e.target.value,
                          }))
                        }
                        placeholder="MinerU API Bearer Token（eyJ...）"
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                          单分片最大页数（官方上限 200）
                        </label>
                        <input
                          type="number"
                          min={10}
                          max={200}
                          value={draft.apiChunkMaxPages ?? 200}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              apiChunkMaxPages: Math.max(
                                10,
                                Math.min(200, Number(e.target.value) || 200),
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                          分片并发数（1–4，支持断点续传）
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={4}
                          value={draft.apiConcurrency ?? 2}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              apiConcurrency: Math.max(
                                1,
                                Math.min(4, Number(e.target.value) || 2),
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Smart routing */}
                {!isRemote && (
                  <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
                    <label className="flex items-center justify-between text-xs font-medium text-gray-800 dark:text-gray-200 cursor-pointer">
                      <span>启用智能引擎路由（短文档走本地，超长文档自动切云端 API）</span>
                      <input
                        type="checkbox"
                        checked={Boolean(draft.smartRoutingEnabled)}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            smartRoutingEnabled: e.target.checked,
                          }))
                        }
                        className="rounded border-gray-300 accent-brand-500"
                      />
                    </label>
                    {draft.smartRoutingEnabled && (
                      <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                        <span>超过</span>
                        <input
                          type="number"
                          min={5}
                          max={500}
                          value={draft.smartRoutingPageThreshold ?? 30}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              smartRoutingPageThreshold: Math.max(
                                5,
                                Number(e.target.value) || 30,
                              ),
                            }))
                          }
                          className="w-20 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2 py-1 text-xs font-mono text-gray-900 dark:text-gray-100"
                        />
                        <span>页自动切换 MinerU 云端 API 并发分片解析</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Feature switches & OCR language */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                      解析内容开关
                    </label>
                    <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2 text-xs">
                      {(
                        [
                          { key: 'enableFormula', label: '数学公式识别（LaTeX）' },
                          { key: 'enableTable', label: '表格结构还原（HTML）' },
                          { key: 'extractImages', label: '提取图表并本地归档' },
                        ] as const
                      ).map((sw) => (
                        <label
                          key={sw.key}
                          className="flex items-center justify-between cursor-pointer text-gray-700 dark:text-gray-200"
                        >
                          <span>{sw.label}</span>
                          <input
                            type="checkbox"
                            checked={draft[sw.key]}
                            onChange={(e) =>
                              setDraft((p) => ({
                                ...p,
                                [sw.key]: e.target.checked,
                              }))
                            }
                            className="rounded border-gray-300 accent-brand-500"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                      OCR 识别语言偏好
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'auto', label: '自动检测' },
                          { id: 'ch', label: '中英混合' },
                          { id: 'en', label: '纯英文' },
                          { id: 'multi', label: '多语种' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setDraft((p) => ({ ...p, ocrLang: opt.id }))
                          }
                          className={`py-2 rounded-xl text-xs font-medium border transition ${
                            draft.ocrLang === opt.id
                              ? 'border-brand-500 bg-brand-500 text-white'
                              : 'border-gray-200 dark:border-surface-border bg-gray-50 dark:bg-surface-elevated text-gray-600 dark:text-gray-300 hover:border-gray-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'models' && (
              <>
                {/* Local Model Manager */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-brand-500" />
                      <span>本地 MinerU 4.5 模型权重</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => void fetchSidecarMeta()}
                      className="text-[11px] text-gray-400 hover:text-brand-500 flex items-center gap-1 transition"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>刷新状态</span>
                    </button>
                  </div>

                  <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                    {modelsStatus ? (
                      <>
                        <div className="space-y-2.5">
                          {modelsStatus.repos.slice(0, 3).map((repo) => (
                            <div
                              key={repo.name}
                              className="flex items-start justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-[11.5px] font-medium text-gray-800 dark:text-gray-200 truncate">
                                  {repo.name}
                                </div>
                                <div className="text-[11px] text-gray-400 truncate">
                                  {repo.description}
                                </div>
                              </div>
                              {repo.installed ? (
                                <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>{repo.sizeMb} MB</span>
                                </span>
                              ) : (
                                <span className="shrink-0 text-[11px] font-mono px-2 py-0.5 rounded bg-gray-200/80 dark:bg-white/10 text-gray-500 dark:text-gray-400">
                                  {modelsStatus.downloading && repo.sizeMb > 0
                                    ? `下载中 (${repo.sizeMb} MB)`
                                    : '未下载'}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Overall readiness summary & real-time progress bar */}
                        {modelsStatus.downloading ? (
                          <div className="p-3 rounded-lg bg-brand-500/10 border border-brand-500/20 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-xs text-brand-600 dark:text-brand-400">
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                <span className="truncate">
                                  {modelsStatus.downloadMessage || '正在下载本地模型权重...'}
                                </span>
                              </span>
                              <span className="font-mono text-[11px] shrink-0">
                                {modelsStatus.downloadProgress ?? 0}% ·{' '}
                                {modelsStatus.downloadedMb ?? 0} MB
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-brand-500/15 overflow-hidden">
                              <div
                                className="h-full bg-brand-500 transition-all duration-300"
                                style={{
                                  width: `${Math.max(4, modelsStatus.downloadProgress ?? 0)}%`,
                                }}
                              />
                            </div>
                            {(modelsStatus.downloadLogs?.length ?? 0) > 0 && (
                              <div className="max-h-24 overflow-y-auto rounded-md bg-gray-950 text-gray-200 p-2 font-mono text-[10.5px] leading-relaxed border border-gray-800">
                                {modelsStatus.downloadLogs!.slice(-12).map((line, i) => (
                                  <div
                                    key={`${i}-${line.slice(0, 10)}`}
                                    className="break-all"
                                  >
                                    {line}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : modelsStatus.allRequiredReady && !modelsStatus.downloadError ? (
                          <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              <span>
                                {modelsStatus.downloadMessage ||
                                  '本地 Standard 模型权重已准备就绪，可直接离线解析'}
                              </span>
                            </span>
                            <span className="font-mono text-[11px] shrink-0">
                              {modelsStatus.downloadedMb ?? 0} MB
                            </span>
                          </div>
                        ) : null}

                        {modelsStatus.downloadError && (
                          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-500 break-words whitespace-pre-wrap">
                            {modelsStatus.downloadError}
                          </div>
                        )}

                        <div className="pt-1 flex items-center gap-2">
                          <select
                            value={modelSource}
                            onChange={(e) =>
                              setModelSource(
                                e.target.value as 'modelscope' | 'huggingface',
                              )
                            }
                            className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs text-gray-700 dark:text-gray-200"
                          >
                            <option value="modelscope">ModelScope (国内快)</option>
                            <option value="huggingface">HuggingFace</option>
                          </select>
                          <button
                            type="button"
                            disabled={modelsStatus.downloading}
                            onClick={() => void handleDownloadModels('standard')}
                            className="flex-1 px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition"
                          >
                            <CloudDownload className="w-3.5 h-3.5" />
                            <span>
                              {modelsStatus.downloading
                                ? '后台下载中...'
                                : '一键下载 Standard 本地模型'}
                            </span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-gray-400">
                        本地服务未就绪或尚未安装本地 MinerU 引擎；如仅使用云端 API 无需下载本地模型。
                      </div>
                    )}
                  </div>
                </div>

                {/* Output & Model directories */}
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                      默认解析输出目录
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={draft.outputDir}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, outputDir: e.target.value }))
                        }
                        className="flex-1 min-w-0 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-700 dark:text-gray-200 focus:outline-none focus:border-brand-500"
                      />
                      <button
                        type="button"
                        onClick={() => void handleBrowse('outputDir')}
                        className="px-3 py-2 rounded-xl text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border shrink-0 transition"
                      >
                        浏览
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                      本地模型缓存目录
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={draft.modelDir}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, modelDir: e.target.value }))
                        }
                        className="flex-1 min-w-0 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-700 dark:text-gray-200 focus:outline-none focus:border-brand-500"
                      />
                      <button
                        type="button"
                        onClick={() => void handleBrowse('modelDir')}
                        className="px-3 py-2 rounded-xl text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border shrink-0 transition"
                      >
                        浏览
                      </button>
                    </div>
                  </div>
                </div>

                {/* uv Runtime bootstrap shortcut */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                      Python 3.12 / uv 运行环境自检与修复
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                      随时补充安装本地 MinerU 引擎或修复隔离虚拟环境
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setOnboardingOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-surface-border hover:bg-gray-100 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5 shrink-0 transition"
                  >
                    <Wrench className="w-3.5 h-3.5 text-brand-500" />
                    <span>打开环境向导</span>
                  </button>
                </div>
              </>
            )}

            {activeTab === 'ai' && (
              <div className="space-y-4">
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  同时用于右侧 <strong>Block 级双语对照翻译（保留原图 BBox 联动）</strong> 与 <strong>多轮 AI 伴读对话（带原图出处溯源）</strong>，兼容任意 OpenAI 协议接口。
                </p>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">
                    常用预设：
                  </span>
                  {AI_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({
                          ...p,
                          aiBaseUrl: preset.baseUrl,
                          aiModel: preset.model,
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-100 dark:bg-white/5 hover:bg-brand-500/15 hover:text-brand-600 dark:hover:text-brand-400 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-surface-border transition"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <div>
                    <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-300 mb-1">
                      Base URL
                    </label>
                    <input
                      type="text"
                      value={draft.aiBaseUrl ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, aiBaseUrl: e.target.value }))
                      }
                      placeholder="https://api.openai.com/v1 或 http://127.0.0.1:11434/v1"
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-300 mb-1">
                        模型名称（Model）
                      </label>
                      <input
                        type="text"
                        value={draft.aiModel ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, aiModel: e.target.value }))
                        }
                        placeholder="gpt-4o-mini / deepseek-chat"
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-300 mb-1">
                        API Key（本地 Ollama 留空）
                      </label>
                      <input
                        type="password"
                        value={draft.aiApiKey ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, aiApiKey: e.target.value }))
                        }
                        placeholder="sk-..."
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Custom Prompt Template Library */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                    自定义 Prompt 模板库（支持 AI 洞察一键调用与自动化流水线）
                  </div>

                  <div className="space-y-1.5">
                    {(draft.aiTemplates ?? []).map((tpl) => (
                      <div
                        key={tpl.id}
                        className="p-2.5 rounded-lg bg-white dark:bg-black/25 border border-gray-200/80 dark:border-surface-border flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium text-gray-800 dark:text-gray-100">
                            <span>{tpl.name}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-500">
                              {tpl.outputFormat.toUpperCase()}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-2 mt-0.5">
                            {tpl.prompt}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((p) => ({
                              ...p,
                              aiTemplates: (p.aiTemplates ?? []).filter(
                                (x) => x.id !== tpl.id,
                              ),
                            }))
                          }
                          className="p-1 rounded text-gray-400 hover:text-rose-500 hover:bg-rose-500/10 shrink-0 transition"
                          title="删除模板"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-gray-200/70 dark:border-surface-border space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={newTplName}
                        onChange={(e) => setNewTplName(e.target.value)}
                        placeholder="新模板名称（如：会议纪要）"
                        className="col-span-2 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={newTplFormat}
                        onChange={(e) =>
                          setNewTplFormat(e.target.value as 'markdown' | 'json')
                        }
                        className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2 py-1.5 text-xs"
                      >
                        <option value="markdown">Markdown</option>
                        <option value="json">JSON</option>
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      value={newTplPrompt}
                      onChange={(e) => setNewTplPrompt(e.target.value)}
                      placeholder="输入模板指令（如：请抽取所有待办事项、负责人与截止日期...）"
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs resize-y"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const name = newTplName.trim();
                        const prompt = newTplPrompt.trim();
                        if (!name || !prompt) {
                          showToast('请填写模板名称与指令内容');
                          return;
                        }
                        const id = `tpl_${Date.now().toString(36)}`;
                        setDraft((p) => ({
                          ...p,
                          aiTemplates: [
                            ...(p.aiTemplates ?? []),
                            {
                              id,
                              name,
                              description: name,
                              prompt,
                              outputFormat: newTplFormat,
                            },
                          ],
                        }));
                        setNewTplName('');
                        setNewTplPrompt('');
                        showToast(`已添加模板「${name}」，记得点击右下角保存`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-medium inline-flex items-center gap-1 transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>新增自定义模板</span>
                    </button>
                  </div>
                </div>

                {/* Local Hybrid Semantic Vector Embedding Settings */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <label className="flex items-center justify-between text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                    <span>本地混合语义检索（SQLite Vector Embedding）</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.embeddingEnabled)}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          embeddingEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-gray-300 accent-brand-500"
                    />
                  </label>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    开启后自动为解析文档建立本地向量索引，支持跨语种自然语言检索、多文档对比召回与 MCP{' '}
                    <code className="font-mono">prismdoc_semantic_search</code>。留空 Base URL / Key 默认复用上方 AI 接口。
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { label: 'OpenAI Small', url: '', model: 'text-embedding-3-small' },
                        { label: 'Ollama bge-m3', url: 'http://127.0.0.1:11434/v1', model: 'bge-m3' },
                        { label: 'Ollama nomic', url: 'http://127.0.0.1:11434/v1', model: 'nomic-embed-text' },
                      ] as const
                    ).map((pre) => (
                      <button
                        key={pre.label}
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            embeddingEnabled: true,
                            embeddingBaseUrl: pre.url,
                            embeddingModel: pre.model,
                          }))
                        }
                        className="px-2 py-0.5 rounded-md text-[11px] bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border hover:border-brand-500 text-gray-700 dark:text-gray-300 transition"
                      >
                        {pre.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={draft.embeddingBaseUrl ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          embeddingBaseUrl: e.target.value,
                        }))
                      }
                      placeholder="Embedding Base URL（留空复用 AI 地址）"
                      className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={draft.embeddingModel ?? 'text-embedding-3-small'}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          embeddingModel: e.target.value,
                        }))
                      }
                      placeholder="Embedding Model (如 bge-m3)"
                      className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <span className="text-gray-500 dark:text-gray-400 font-mono">
                      已索引：{semanticStats?.indexedTasks ?? 0} 篇文档 ·{' '}
                      {semanticStats?.indexedBlocks ?? 0} 个区块
                    </span>
                    <button
                      type="button"
                      disabled={reindexing || !apiClient}
                      onClick={async () => {
                        if (!apiClient) return;
                        setReindexing(true);
                        try {
                          await saveConfig(draft);
                          const stats = await apiClient.reindexSemanticVectors();
                          setSemanticStats(stats);
                          showToast(
                            `全库语义索引已重建（${stats.indexedTasks} 篇 / ${stats.indexedBlocks} 块）`,
                          );
                        } catch (err) {
                          showToast(
                            `重建索引失败：${err instanceof Error ? err.message : String(err)}`,
                          );
                        } finally {
                          setReindexing(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-brand-500/15 hover:bg-brand-500 hover:text-white text-brand-600 dark:text-brand-400 font-medium flex items-center gap-1 disabled:opacity-50 transition"
                    >
                      {reindexing ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>{reindexing ? '索引重建中...' : '保存并重建全库向量'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'kb' && (
              <div className="space-y-4">
                {/* Obsidian */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
                  <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                    Obsidian 本地 Vault 直推
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft.obsidianVaultDir ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          obsidianVaultDir: e.target.value,
                        }))
                      }
                      placeholder="选择你的 Obsidian Vault 根目录"
                      className="flex-1 min-w-0 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBrowse('obsidianVaultDir')}
                      className="px-3 py-2 rounded-lg text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border shrink-0 transition"
                    >
                      浏览
                    </button>
                  </div>
                  <input
                    type="text"
                    value={draft.obsidianSubfolder ?? 'PrismDoc'}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        obsidianSubfolder: e.target.value,
                      }))
                    }
                    placeholder="写入子目录名（默认 PrismDoc）"
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                </div>

                {/* Notion & Feishu */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2">
                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                      Notion 页面直推
                    </div>
                    <input
                      type="password"
                      value={draft.notionApiKey ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, notionApiKey: e.target.value }))
                      }
                      placeholder="Notion Integration Token"
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={draft.notionParentPageId ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          notionParentPageId: e.target.value,
                        }))
                      }
                      placeholder="Parent Page ID 或链接"
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>

                  <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2">
                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                      飞书群机器人 Webhook
                    </div>
                    <input
                      type="text"
                      value={draft.feishuWebhookUrl ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          feishuWebhookUrl: e.target.value,
                        }))
                      }
                      placeholder="https://open.feishu.cn/open-apis/bot/..."
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="password"
                      value={draft.feishuWebhookSecret ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          feishuWebhookSecret: e.target.value,
                        }))
                      }
                      placeholder="签名校验密钥（可选）"
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>

                {/* S3 / Cloudflare R2 / OSS Image Host */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
                  <label className="flex items-center justify-between text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                    <span>S3 / Cloudflare R2 / 阿里云 OSS 自动图床</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.imageHostEnabled)}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          imageHostEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-gray-300 accent-brand-500"
                    />
                  </label>
                  {draft.imageHostEnabled && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={draft.imageHostEndpoint ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            imageHostEndpoint: e.target.value,
                          }))
                        }
                        placeholder="S3 Endpoint (如 https://<id>.r2.cloudflarestorage.com)"
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-1.5 text-xs font-mono"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={draft.imageHostBucket ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              imageHostBucket: e.target.value,
                            }))
                          }
                          placeholder="Bucket 名称"
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="text"
                          value={draft.imageHostRegion ?? 'auto'}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              imageHostRegion: e.target.value,
                            }))
                          }
                          placeholder="Region (R2 填 auto)"
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={draft.imageHostAccessKey ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              imageHostAccessKey: e.target.value,
                            }))
                          }
                          placeholder="Access Key ID"
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="password"
                          value={draft.imageHostSecretKey ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              imageHostSecretKey: e.target.value,
                            }))
                          }
                          placeholder="Secret Access Key"
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <input
                        type="text"
                        value={draft.imageHostPublicUrl ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            imageHostPublicUrl: e.target.value,
                          }))
                        }
                        placeholder="公开访问域名 CDN URL (如 https://cdn.example.com)"
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-1.5 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'automation' && (
              <div className="space-y-4">
                {/* Watch Folder */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <label className="flex items-center justify-between text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                    <span>目录监听自动入队（Watch Folder）</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.watchEnabled)}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          watchEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-gray-300 accent-brand-500"
                    />
                  </label>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    开启后，将新的 PDF / 图片拖入下方文件夹，PrismDoc 会自动排队解析并归档。
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft.watchDir ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, watchDir: e.target.value }))
                      }
                      placeholder="选择要自动监听的本地文件夹..."
                      className="flex-1 min-w-0 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBrowse('watchDir')}
                      className="px-3 py-2 rounded-lg text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 border border-gray-200 dark:border-surface-border shrink-0 transition"
                    >
                      浏览
                    </button>
                  </div>
                  {watchStatus && watchStatus.enabled && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      正在监听 · 已追踪 {watchStatus.trackedFilesCount} 个文件
                      {watchStatus.lastIngestedFile
                        ? ` · 最近入队：${watchStatus.lastIngestedFile}`
                        : ''}
                    </div>
                  )}
                </div>

                {/* Automated Post-Processing Pipeline */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <label className="flex items-center justify-between text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                    <span>自动化后处理流水线（解析完成自动执行模板与归档）</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.autoPipelineEnabled)}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          autoPipelineEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-gray-300 accent-brand-500"
                    />
                  </label>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    配合目录监听实现全自动流水线：拖入 PDF → 自动解析 → 自动跑指定 AI 模板抽取 → 自动导出 Word 或写入 Obsidian。
                  </p>
                  {draft.autoPipelineEnabled && (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                          自动执行的 AI 模板
                        </label>
                        <select
                          value={draft.autoPipelineTemplateId ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              autoPipelineTemplateId: e.target.value || null,
                            }))
                          }
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs"
                        >
                          <option value="">不自动执行 AI 模板</option>
                          {(draft.aiTemplates ?? []).map((tpl) => (
                            <option key={tpl.id} value={tpl.id}>
                              {tpl.name} ({tpl.outputFormat.toUpperCase()})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                          解析后自动导出 / 归档
                        </label>
                        <select
                          value={draft.autoPipelineAutoExport ?? 'none'}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              autoPipelineAutoExport: e.target.value as
                                | 'none'
                                | 'md'
                                | 'bilingual_md'
                                | 'docx'
                                | 'obsidian',
                            }))
                          }
                          className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs"
                        >
                          <option value="none">仅保存默认 MD/JSON</option>
                          <option value="docx">自动导出 Word (.docx)</option>
                          <option value="bilingual_md">自动导出双语 MD</option>
                          <option value="obsidian">自动写入 Obsidian Vault</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* Generic Webhook Callback (Dify / RAGFlow / FastGPT / n8n) */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <label className="flex items-center justify-between text-xs font-semibold text-gray-800 dark:text-gray-200 cursor-pointer">
                    <span>通用 Webhook 回调（对接 Dify / RAGFlow / FastGPT / n8n）</span>
                    <input
                      type="checkbox"
                      checked={Boolean(draft.webhookEnabled)}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          webhookEnabled: e.target.checked,
                        }))
                      }
                      className="rounded border-gray-300 accent-brand-500"
                    />
                  </label>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    文档解析完成后自动 POST 结构化 Markdown 与 RAG 切片 JSON（支持 HMAC-SHA256 签名校验与 5xx 自动重试）。
                  </p>
                  {draft.webhookEnabled && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={draft.webhookUrl ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, webhookUrl: e.target.value }))
                        }
                        placeholder="Webhook 接收地址 (如 https://n8n.example.com/webhook/prismdoc)"
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-3 py-1.5 text-xs font-mono"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="password"
                          value={draft.webhookSecret ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              webhookSecret: e.target.value,
                            }))
                          }
                          placeholder="HMAC 签名密钥（可选）"
                          className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                        <label className="flex items-center gap-2 px-2 text-[11px] text-gray-600 dark:text-gray-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.webhookIncludeRagChunks ?? true}
                            onChange={(e) =>
                              setDraft((p) => ({
                                ...p,
                                webhookIncludeRagChunks: e.target.checked,
                              }))
                            }
                            className="rounded border-gray-300 accent-brand-500"
                          />
                          <span>附带 RAG 语义切片数组</span>
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={draft.webhookHeaderName ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              webhookHeaderName: e.target.value,
                            }))
                          }
                          placeholder="自定义 Header 名（如 Authorization）"
                          className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="password"
                          value={draft.webhookHeaderValue ?? ''}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              webhookHeaderValue: e.target.value,
                            }))
                          }
                          placeholder="自定义 Header 值（如 Bearer xxx）"
                          className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={testingWebhook || !apiClient}
                          onClick={async () => {
                            if (!apiClient) return;
                            setTestingWebhook(true);
                            try {
                              await apiClient.updateConfig(draft);
                              const res = await apiClient.testWebhook();
                              showToast(res.message);
                            } catch (err) {
                              showToast(
                                `Webhook 测试失败：${err instanceof Error ? err.message : String(err)}`,
                              );
                            } finally {
                              setTestingWebhook(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg border border-brand-500/40 text-brand-600 dark:text-brand-400 hover:bg-brand-500 hover:text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 transition"
                        >
                          {testingWebhook && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>发送测试推送</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Local MCP Server */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-gray-800 dark:text-gray-200">
                      <Terminal className="w-4 h-4 text-brand-500 shrink-0" />
                      <span>本地 stdio MCP Server（Claude Desktop / Cursor）</span>
                    </div>
                    <button
                      type="button"
                      disabled={!mcpConfig}
                      onClick={() => {
                        if (!mcpConfig) return;
                        void navigator.clipboard.writeText(
                          JSON.stringify(mcpConfig.mcpJson, null, 2),
                        );
                        showToast('已复制 MCP 配置 JSON，可直接粘贴至客户端');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-brand-500/15 text-brand-600 dark:text-brand-400 hover:bg-brand-500 hover:text-white text-xs font-medium flex items-center gap-1 shrink-0 transition"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>一键复制 JSON</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed">
                    暴露 <code className="font-mono">prismdoc_list_documents</code>、
                    <code className="font-mono">prismdoc_search</code>、
                    <code className="font-mono">prismdoc_read_document</code>、
                    <code className="font-mono">prismdoc_get_rag_chunks</code> 工具供本地 Agent 直接检索你的文档库。
                  </p>
                  {mcpConfig && (
                    <pre className="p-3 rounded-lg bg-gray-950 text-gray-200 font-mono text-[11px] overflow-x-auto border border-gray-800">
                      {JSON.stringify(mcpConfig.mcpJson, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'diagnostics' && (
              <div className="space-y-4">
                {/* Hardware & storage footprint */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-brand-500" />
                      <span>系统状态与存储占用</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void fetchSidecarMeta()}
                        className="text-[11px] text-gray-500 hover:text-brand-500 flex items-center gap-1 transition"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>刷新</span>
                      </button>
                      <button
                        type="button"
                        disabled={!diagnostics}
                        onClick={() => {
                          if (!diagnostics) return;
                          void navigator.clipboard.writeText(
                            JSON.stringify(diagnostics, null, 2),
                          );
                          showToast('已复制脱敏诊断报告 JSON');
                        }}
                        className="text-[11px] text-brand-500 hover:underline flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        <span>复制报告</span>
                      </button>
                    </div>
                  </div>

                  {diagnostics ? (
                    <>
                      <div className="grid grid-cols-4 gap-2 text-center">
                        {[
                          { label: '渲染缓存', val: `${diagnostics.cacheSizeMb} MB` },
                          { label: '导出输出', val: `${diagnostics.outputsSizeMb} MB` },
                          { label: '本地模型', val: `${diagnostics.modelsSizeMb} MB` },
                          { label: '数据库', val: `${diagnostics.dbSizeMb} MB` },
                        ].map((s) => (
                          <div
                            key={s.label}
                            className="p-2.5 rounded-lg bg-white dark:bg-black/25 border border-gray-200/80 dark:border-surface-border"
                          >
                            <div className="text-xs font-mono font-semibold text-gray-900 dark:text-white">
                              {s.val}
                            </div>
                            <div className="text-[10px] text-gray-400 mt-0.5">
                              {s.label}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-600 dark:text-gray-300 font-mono">
                        <div className="truncate" title={diagnostics.platform}>
                          OS: {diagnostics.platform}
                        </div>
                        <div className="truncate" title={diagnostics.deviceName}>
                          GPU: {diagnostics.device.toUpperCase()} · {diagnostics.deviceName}
                        </div>
                        <div className="truncate" title={diagnostics.pythonExecutable}>
                          Python: {diagnostics.pythonVersion}
                        </div>
                        <div className="truncate">
                          文档: {diagnostics.tasksCompleted}/{diagnostics.tasksTotal} · 向量:{' '}
                          {diagnostics.indexedBlocks}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] text-gray-400">
                          清理渲染缓存不会删除历史文档、数据库或已导出的文件
                        </span>
                        <button
                          type="button"
                          disabled={clearingCache || !apiClient}
                          onClick={async () => {
                            if (!apiClient) return;
                            setClearingCache(true);
                            try {
                              const res = await apiClient.clearRenderCache();
                              showToast(res.message);
                              await fetchSidecarMeta();
                            } catch (err) {
                              showToast(
                                `清理失败：${err instanceof Error ? err.message : String(err)}`,
                              );
                            } finally {
                              setClearingCache(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500 text-rose-500 hover:text-white text-[11px] font-medium flex items-center gap-1 shrink-0 disabled:opacity-50 transition"
                        >
                          {clearingCache ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>一键清理渲染缓存</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-gray-400">
                      正在获取 Sidecar 诊断数据...
                    </div>
                  )}
                </div>

                {/* Connectivity checker */}
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                      <Wifi className="w-3.5 h-3.5 text-brand-500" />
                      <span>外部服务连通性检测</span>
                    </span>
                    <button
                      type="button"
                      disabled={checkingConn || !apiClient}
                      onClick={async () => {
                        if (!apiClient) return;
                        setCheckingConn(true);
                        try {
                          const items = await apiClient.checkConnectivity();
                          setConnectivity(items);
                        } catch (err) {
                          showToast(
                            `检测失败：${err instanceof Error ? err.message : String(err)}`,
                          );
                        } finally {
                          setCheckingConn(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-brand-500/15 hover:bg-brand-500 text-brand-600 dark:text-brand-400 hover:text-white text-[11px] font-medium flex items-center gap-1 disabled:opacity-50 transition"
                    >
                      {checkingConn ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Wifi className="w-3 h-3" />
                      )}
                      <span>{checkingConn ? '检测中...' : '一键检测'}</span>
                    </button>
                  </div>

                  {connectivity.length > 0 && (
                    <div className="space-y-1.5">
                      {connectivity.map((item) => (
                        <div
                          key={item.name}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-black/25 border border-gray-200/70 dark:border-surface-border text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-gray-800 dark:text-gray-200">
                              {item.name}
                            </span>
                            {item.url && (
                              <span className="ml-2 font-mono text-[10px] text-gray-400 truncate">
                                {item.url}
                              </span>
                            )}
                          </div>
                          <span
                            className={`shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded ${
                              item.status === 'ok'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : item.status === 'error'
                                  ? 'bg-rose-500/15 text-rose-500'
                                  : 'bg-gray-200/70 dark:bg-white/10 text-gray-500'
                            }`}
                          >
                            {item.status === 'ok'
                              ? `${item.latencyMs ?? 0}ms · ${item.detail}`
                              : item.detail}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live Sidecar logs */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-brand-500" />
                    <span>Sidecar 运行日志（最近 120 条）</span>
                  </div>
                  <div className="h-44 overflow-y-auto rounded-xl bg-gray-950 text-gray-200 p-3 font-mono text-[11px] leading-relaxed border border-gray-800">
                    {diagnostics && diagnostics.recentLogs.length > 0 ? (
                      diagnostics.recentLogs.map((line, idx) => (
                        <div key={`${idx}-${line.slice(0, 10)}`} className="break-all">
                          {line}
                        </div>
                      ))
                    ) : (
                      <div className="text-gray-500">暂无日志输出</div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'about' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <PrismDocLogo className="w-10 h-10 rounded-xl shadow-sm" />
                      <div>
                        <div className="text-sm font-semibold text-gray-900 dark:text-white">
                          PrismDoc{' '}
                          <span className="font-mono text-xs text-gray-500 font-normal">
                            v{APP_VERSION}
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Local &amp; Cloud AI Document Layout Parser Workbench
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={updateChecking || updateInstalling}
                      onClick={() => void checkForUpdates(false)}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-surface-border hover:bg-gray-100 dark:hover:bg-white/5 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 transition"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${updateChecking ? 'animate-spin' : ''}`}
                      />
                      <span>{updateChecking ? '检查中...' : '检查更新'}</span>
                    </button>
                  </div>

                  {updateAvailableVersion && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                      <div className="flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                        <span>发现新版本 v{updateAvailableVersion}</span>
                        {updateInstalling && (
                          <span className="font-mono">{updateProgress}%</span>
                        )}
                      </div>
                      {updateNotes && (
                        <p className="text-[11px] text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
                          {updateNotes}
                        </p>
                      )}
                      {updateInstalling && (
                        <div className="h-1.5 w-full rounded-full bg-emerald-500/20 overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all duration-200"
                            style={{ width: `${Math.max(4, updateProgress)}%` }}
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={updateInstalling}
                        onClick={() => void installAppUpdate()}
                        className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                      >
                        <ArrowUpCircle className="w-4 h-4" />
                        <span>
                          {updateInstalling
                            ? '正在下载并安装...'
                            : '立即下载并重启更新'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                      新手引导与环境初始化向导
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                      重新运行 uv 隔离环境配置、填入云端 MinerU API Token 或补装本地 GPU 引擎
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setOnboardingOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-medium shrink-0 transition"
                  >
                    重新打开引导
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-3.5 border-t border-gray-200 dark:border-surface-border flex items-center justify-between gap-2 bg-gray-50/70 dark:bg-black/20 shrink-0">
            <span className="text-[11px] text-gray-400">
              所有配置仅保存在本地 <code className="font-mono">~/.mineru-studio/config.json</code>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-white/5 transition"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white shadow-sm transition"
              >
                {saving ? '保存中...' : '保存并应用'}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
