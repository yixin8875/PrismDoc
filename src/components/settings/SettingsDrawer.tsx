import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  CloudDownload,
  Copy,
  Loader2,
  RefreshCw,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { isTauriRuntime, pickDirectory } from '@/services/tauri';
import { APP_VERSION } from '@/services/updater';
import { useAppStore } from '@/store/useAppStore';
import type {
  InferenceBackend,
  McpConfigResponse,
  ModelsStatusResponse,
  ParseConfig,
  ParseTier,
  WatchStatusResponse,
} from '@/types/types';

const TIER_OPTIONS: {
  key: ParseTier;
  name: string;
  badge: string;
  badgeClass: string;
  desc: string;
}[] = [
  {
    key: 'flash',
    name: 'Flash',
    badge: '极速',
    badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    desc: '纯数字文本 PDF 秒级提取',
  },
  {
    key: 'basic',
    name: 'Basic',
    badge: '轻量',
    badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    desc: '常规单栏文档与基础 OCR',
  },
  {
    key: 'standard',
    name: 'Standard',
    badge: '推荐',
    badgeClass: 'bg-brand-500/15 text-brand-600 dark:text-brand-400',
    desc: '论文/研报公式与复杂表格均衡',
  },
  {
    key: 'advanced',
    name: 'Advanced',
    badge: '高精度',
    badgeClass: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    desc: 'VLM 端到端解析手写/模糊扫描件',
  },
];

const OCR_LANG_OPTIONS: { key: ParseConfig['ocrLang']; label: string }[] = [
  { key: 'auto', label: '自动检测' },
  { key: 'ch', label: '简体中文' },
  { key: 'en', label: 'English' },
  { key: 'multi', label: '多语言混合' },
];

const DEFAULT_CONFIG: ParseConfig = {
  tier: 'standard',
  backend: 'auto',
  apiChunkMaxPages: 200,
  apiConcurrency: 2,
  smartRoutingEnabled: false,
  smartRoutingPageThreshold: 30,
  watchEnabled: false,
  watchDir: '',
  aiBaseUrl: 'https://api.openai.com/v1',
  aiApiKey: '',
  aiModel: 'gpt-4o-mini',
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
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const config = useAppStore((s) => s.config);
  const health = useAppStore((s) => s.health);
  const apiClient = useAppStore((s) => s.apiClient);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const showToast = useAppStore((s) => s.showToast);
  const updateChecking = useAppStore((s) => s.updateChecking);
  const updateAvailableVersion = useAppStore((s) => s.updateAvailableVersion);
  const updateNotes = useAppStore((s) => s.updateNotes);
  const updateInstalling = useAppStore((s) => s.updateInstalling);
  const updateProgress = useAppStore((s) => s.updateProgress);
  const checkForUpdates = useAppStore((s) => s.checkForUpdates);
  const installAppUpdate = useAppStore((s) => s.installAppUpdate);

  const [draft, setDraft] = useState<ParseConfig>(config ?? DEFAULT_CONFIG);
  const [saving, setSaving] = useState(false);
  const [modelsStatus, setModelsStatus] = useState<ModelsStatusResponse | null>(null);
  const [watchStatus, setWatchStatus] = useState<WatchStatusResponse | null>(null);
  const [mcpConfig, setMcpConfig] = useState<McpConfigResponse | null>(null);
  const [modelSource, setModelSource] = useState<'modelscope' | 'huggingface'>('modelscope');

  const fetchModelsStatus = useCallback(async () => {
    if (!apiClient) return;
    try {
      const [status, watch, mcp] = await Promise.all([
        apiClient.getModelsStatus(),
        apiClient.getWatchStatus(),
        apiClient.getMcpConfig(),
      ]);
      setModelsStatus(status);
      setWatchStatus(watch);
      setMcpConfig(mcp);
    } catch {
      // Ignore if sidecar offline
    }
  }, [apiClient]);

  useEffect(() => {
    if (config && isOpen) {
      setDraft(config);
      void fetchModelsStatus();
    }
  }, [config, isOpen, fetchModelsStatus]);

  useEffect(() => {
    if (!isOpen || !modelsStatus?.downloading) return;
    const timer = window.setInterval(() => {
      void fetchModelsStatus();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [isOpen, modelsStatus?.downloading, fetchModelsStatus]);

  const handleDownloadModels = async (tier: 'basic' | 'standard') => {
    if (!apiClient) return;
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
    setSaving(true);
    try {
      await saveConfig(draft);
    } catch (err) {
      showToast(
        `保存配置失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/50 backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-white dark:bg-surface-panel border-l border-gray-200 dark:border-surface-border shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-200 dark:border-surface-border flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
              解析引擎与参数配置
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              调整 MinerU 推理后端、模型档位与后处理规则
            </p>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* 1. Model Tier */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2.5">
              解析档位 (Model Tier)
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {TIER_OPTIONS.map((opt) => {
                const selected = draft.tier === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, tier: opt.key }))}
                    className={`text-left p-3 rounded-xl transition ${
                      selected
                        ? 'border-2 border-brand-500 bg-brand-500/5'
                        : 'border border-gray-200 dark:border-surface-border hover:border-brand-500/60'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-900 dark:text-white">
                        {opt.name}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded ${opt.badgeClass}`}
                      >
                        {opt.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Inference Backend */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
              推理后端 (本地引擎 / 远程 API)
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
                      ? 'https://mineru.net'
                      : p.remoteBaseUrl,
                  apiChunkMaxPages: p.apiChunkMaxPages || 200,
                }));
              }}
              className="w-full rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-3 py-2 text-xs text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
            >
              <option value="auto">
                本地 · 自动检测硬件
                {health ? ` (${health.device.toUpperCase()} · ${health.deviceName})` : ''}
              </option>
              <option value="cuda">本地 · GPU 加速 (CUDA / DirectML / Vulkan)</option>
              <option value="mps">本地 · Apple Silicon (MPS)</option>
              <option value="cpu">本地 · CPU 兼容模式 (无独显)</option>
              <option value="mineru_api">
                远程 · MinerU 官方云端 API (mineru.net · 自动 200 页分片)
              </option>
              <option value="remote_http">
                远程 · 自托管 MinerU API / 自定义服务器
              </option>
            </select>

            {(draft.backend === 'mineru_api' || draft.backend === 'remote_http') && (
              <div className="mt-2.5 p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
                <div>
                  <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                    {draft.backend === 'mineru_api'
                      ? 'MinerU API 地址 (默认 https://mineru.net)'
                      : '远程服务 Base URL'}
                  </label>
                  <input
                    type="text"
                    value={draft.remoteBaseUrl ?? ''}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, remoteBaseUrl: e.target.value }))
                    }
                    placeholder={
                      draft.backend === 'mineru_api'
                        ? 'https://mineru.net'
                        : 'http://192.168.1.10:8000'
                    }
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                    {draft.backend === 'mineru_api'
                      ? 'MinerU API Token (必填)'
                      : 'API Key (可选)'}
                  </label>
                  <input
                    type="password"
                    value={draft.remoteApiKey ?? ''}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, remoteApiKey: e.target.value }))
                    }
                    placeholder={
                      draft.backend === 'mineru_api'
                        ? '粘贴从 mineru.net 获取的 Bearer Token'
                        : 'API Key (可选)'
                    }
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                      单次分片页数上限
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={200}
                      value={draft.apiChunkMaxPages ?? 200}
                      onChange={(e) => {
                        const val = Math.max(
                          10,
                          Math.min(200, Number(e.target.value) || 200),
                        );
                        setDraft((p) => ({ ...p, apiChunkMaxPages: val }));
                      }}
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-gray-500 dark:text-gray-400 mb-1">
                      分片并发数 (断点续传)
                    </label>
                    <select
                      value={draft.apiConcurrency ?? 2}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          apiConcurrency: Number(e.target.value) || 2,
                        }))
                      }
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    >
                      <option value={1}>1 路 (顺序)</option>
                      <option value={2}>2 路并发 (推荐)</option>
                      <option value={3}>3 路并发 (极速)</option>
                      <option value={4}>4 路并发</option>
                    </select>
                  </div>
                </div>
                <p className="text-[10px] text-gray-400 dark:text-gray-500">
                  超过 200 页自动拆片并行提交并保留分片断点，失败重试不重复消耗已完成的 API 额度。
                </p>
              </div>
            )}
          </div>

          {/* 2.5 Smart Routing & Watch Folder (Stage 2 Workflow) */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
              智能路由与目录监听
            </label>

            {/* Smart Routing */}
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <div>
                  <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                    智能引擎路由（本地 GPU + 远程 API）
                  </p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    短文档走本地免费加速，超过页数阈值自动切远程 MinerU API
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(draft.smartRoutingEnabled)}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      smartRoutingEnabled: e.target.checked,
                    }))
                  }
                  className="accent-brand-500 w-4 h-4 rounded shrink-0 ml-2"
                />
              </label>

              {draft.smartRoutingEnabled && (
                <div className="pt-1 space-y-2 border-t border-gray-200/70 dark:border-surface-border">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[11px] text-gray-500 dark:text-gray-400">
                      自动切远程 API 页数阈值
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={draft.smartRoutingPageThreshold ?? 30}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            smartRoutingPageThreshold: Math.max(
                              1,
                              Number(e.target.value) || 30,
                            ),
                          }))
                        }
                        className="w-16 rounded-md bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2 py-1 text-xs font-mono text-center"
                      />
                      <span className="text-[11px] text-gray-400">页</span>
                    </div>
                  </div>
                  {!(draft.remoteApiKey || '').trim() && (
                    <input
                      type="password"
                      value={draft.remoteApiKey ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, remoteApiKey: e.target.value }))
                      }
                      placeholder="请填写远程 MinerU API Token 以启用自动切换"
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-amber-500/40 px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                  )}
                </div>
              )}
            </div>

            {/* Watch Folder */}
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <div>
                  <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                    文件夹自动监听 (Watch Folder)
                  </p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    新放入该目录的 PDF / 图片自动入队解析
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(draft.watchEnabled)}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, watchEnabled: e.target.checked }))
                  }
                  className="accent-brand-500 w-4 h-4 rounded shrink-0 ml-2"
                />
              </label>

              {draft.watchEnabled && (
                <div className="pt-1 space-y-1.5 border-t border-gray-200/70 dark:border-surface-border">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft.watchDir ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, watchDir: e.target.value }))
                      }
                      placeholder="选择要监听的本地文件夹路径"
                      className="flex-1 min-w-0 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-700 dark:text-gray-200 focus:outline-none focus:border-brand-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBrowse('watchDir')}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border transition shrink-0"
                    >
                      浏览
                    </button>
                  </div>
                  {watchStatus?.enabled && watchStatus.watchDir && (
                    <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                      监听运行中 · 已追踪 {watchStatus.trackedFilesCount} 个文件
                      {watchStatus.lastIngestedFile
                        ? ` · 最近导入：${watchStatus.lastIngestedFile}`
                        : ''}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 3. Post-processing toggles */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
              解析与后处理选项
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border cursor-pointer">
              <div>
                <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                  数学公式转 LaTeX
                </p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  自动识别行内与独立公式块
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.enableFormula}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, enableFormula: e.target.checked }))
                }
                className="accent-brand-500 w-4 h-4 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border cursor-pointer">
              <div>
                <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                  复杂表格转 HTML
                </p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  保留合并单元格与多级表头结构
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.enableTable}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, enableTable: e.target.checked }))
                }
                className="accent-brand-500 w-4 h-4 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border cursor-pointer">
              <div>
                <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                  提取内嵌图表图片
                </p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  自动裁剪插图并随 Markdown / ZIP 导出
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.extractImages}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, extractImages: e.target.checked }))
                }
                className="accent-brand-500 w-4 h-4 rounded"
              />
            </label>
          </div>

          {/* 4. OCR Language */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
              OCR 识别语言
            </label>
            <div className="flex flex-wrap gap-1.5">
              {OCR_LANG_OPTIONS.map((opt) => {
                const active = draft.ocrLang === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, ocrLang: opt.key }))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                      active
                        ? 'bg-brand-500 text-white'
                        : 'bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Output & Model Directories */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                默认导出目录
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
                  className="px-3 py-2 rounded-xl text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border transition shrink-0"
                >
                  浏览
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                模型缓存目录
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
                  className="px-3 py-2 rounded-xl text-xs font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border transition shrink-0"
                >
                  浏览
                </button>
              </div>
            </div>
          </div>

          {/* 6. In-App Local Model Manager */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                本地模型管理 (MinerU 4.5)
              </label>
              <button
                type="button"
                onClick={() => void fetchModelsStatus()}
                className="text-[11px] text-gray-400 hover:text-brand-500 flex items-center gap-1 transition"
                title="刷新本地模型状态"
              >
                <RefreshCw className="w-3 h-3" />
                <span>刷新</span>
              </button>
            </div>

            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
              {modelsStatus ? (
                <>
                  <div className="space-y-2">
                    {modelsStatus.repos.slice(0, 2).map((repo) => (
                      <div
                        key={repo.name}
                        className="flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-medium text-gray-800 dark:text-gray-200 truncate">
                            {repo.name}
                          </div>
                          <div className="text-[10px] text-gray-400 truncate">
                            {repo.description}
                          </div>
                        </div>
                        {repo.installed ? (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{repo.sizeMb} MB</span>
                          </span>
                        ) : (
                          <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-gray-200/80 dark:bg-white/10 text-gray-500 dark:text-gray-400">
                            未下载
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  {modelsStatus.downloading && (
                    <div className="p-2 rounded-lg bg-brand-500/10 border border-brand-500/20 text-[11px] text-brand-600 dark:text-brand-400 flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate">
                        {modelsStatus.downloadMessage || '模型下载中...'}
                      </span>
                    </div>
                  )}

                  {modelsStatus.downloadError && (
                    <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-500 break-words">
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
                      className="rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2 py-1 text-[11px] text-gray-700 dark:text-gray-200"
                    >
                      <option value="modelscope">ModelScope (国内快)</option>
                      <option value="huggingface">HuggingFace</option>
                    </select>
                    <button
                      type="button"
                      disabled={modelsStatus.downloading}
                      onClick={() => void handleDownloadModels('standard')}
                      className="flex-1 px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-[11px] font-medium flex items-center justify-center gap-1 transition"
                    >
                      <CloudDownload className="w-3.5 h-3.5" />
                      <span>
                        {modelsStatus.downloading ? '下载中...' : '一键准备 Standard 模型'}
                      </span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="text-[11px] text-gray-400">
                  正在读取本地模型状态...
                </div>
              )}
            </div>
          </div>

          {/* 7. OpenAI-Compatible AI Insights Settings */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
              AI 洞察扩展 (OpenAI / DeepSeek / Ollama 兼容)
            </label>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2">
              <input
                type="text"
                value={draft.aiBaseUrl ?? ''}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, aiBaseUrl: e.target.value }))
                }
                placeholder="Base URL: https://api.openai.com/v1 或 http://127.0.0.1:11434/v1"
                className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={draft.aiModel ?? ''}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, aiModel: e.target.value }))
                  }
                  placeholder="Model (如 gpt-4o-mini)"
                  className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                />
                <input
                  type="password"
                  value={draft.aiApiKey ?? ''}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, aiApiKey: e.target.value }))
                  }
                  placeholder="API Key (Ollama 留空)"
                  className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                />
              </div>
            </div>
          </div>

          {/* 7.5 Knowledge Base Direct Push & S3/R2/OSS Image Hosting */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
              知识库直推与图床（Obsidian / Notion / 飞书 / S3·R2）
            </label>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
              {/* Obsidian */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-gray-600 dark:text-gray-300">
                  Obsidian 本地 Vault
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={draft.obsidianVaultDir ?? ''}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, obsidianVaultDir: e.target.value }))
                    }
                    placeholder="Obsidian Vault 根目录路径"
                    className="flex-1 min-w-0 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleBrowse('obsidianVaultDir')}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-surface-border shrink-0 transition"
                  >
                    浏览
                  </button>
                </div>
                <input
                  type="text"
                  value={draft.obsidianSubfolder ?? 'PrismDoc'}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, obsidianSubfolder: e.target.value }))
                  }
                  placeholder="子目录名（默认 PrismDoc）"
                  className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                />
              </div>

              {/* Notion */}
              <div className="pt-2 border-t border-gray-200/70 dark:border-surface-border space-y-1.5">
                <div className="text-[11px] font-medium text-gray-600 dark:text-gray-300">
                  Notion 页面直推
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="password"
                    value={draft.notionApiKey ?? ''}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, notionApiKey: e.target.value }))
                    }
                    placeholder="Notion Integration Token"
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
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
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                </div>
              </div>

              {/* Feishu */}
              <div className="pt-2 border-t border-gray-200/70 dark:border-surface-border space-y-1.5">
                <div className="text-[11px] font-medium text-gray-600 dark:text-gray-300">
                  飞书机器人 Webhook
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={draft.feishuWebhookUrl ?? ''}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, feishuWebhookUrl: e.target.value }))
                    }
                    placeholder="https://open.feishu.cn/open-apis/bot/..."
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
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
                    placeholder="签名密钥（可选）"
                    className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                </div>
              </div>

              {/* S3 / Cloudflare R2 / Aliyun OSS Image Host */}
              <div className="pt-2 border-t border-gray-200/70 dark:border-surface-border space-y-1.5">
                <label className="flex items-center justify-between text-[11px] font-medium text-gray-600 dark:text-gray-300 cursor-pointer">
                  <span>启用 S3 / Cloudflare R2 / OSS 图床自动上传</span>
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
                  <div className="space-y-1.5 pt-1">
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
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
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
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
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
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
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
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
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
                        className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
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
                      className="w-full rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 8. Local MCP Server Integration */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
              本地 MCP Server (供 Claude / Cursor / Agent 调用)
            </label>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-300">
                  <Terminal className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                  <span>暴露文档检索、读取与 RAG 切片工具</span>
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
                  className="px-2 py-1 rounded-md bg-brand-500/15 text-brand-600 dark:text-brand-400 hover:bg-brand-500 hover:text-white text-[11px] font-medium flex items-center gap-1 shrink-0 transition"
                >
                  <Copy className="w-3 h-3" />
                  <span>复制配置</span>
                </button>
              </div>
              {mcpConfig && (
                <p className="text-[10px] font-mono text-gray-400 truncate" title={mcpConfig.serverScript}>
                  {mcpConfig.serverScript}
                </p>
              )}
            </div>
          </div>

          {/* 9. App Auto-Updater & Runtime Wizard */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
              运行环境、应用版本与自动更新
            </label>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
              <div className="flex items-center justify-between text-xs pb-2 border-b border-gray-200/70 dark:border-surface-border">
                <div className="text-[11px] text-gray-600 dark:text-gray-300">
                  Python 3.12 / uv 运行环境自检与一键初始化
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setOnboardingOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-gray-200 dark:border-surface-border hover:bg-gray-100 dark:hover:bg-white/5 text-[11px] font-medium flex items-center gap-1 shrink-0 transition"
                >
                  <Wrench className="w-3 h-3 text-brand-500" />
                  <span>打开环境向导</span>
                </button>
              </div>
              <div className="flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-gray-900 dark:text-white">
                    PrismDoc
                  </span>{' '}
                  <span className="font-mono text-[11px] text-gray-500">
                    v{APP_VERSION}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={updateChecking || updateInstalling}
                  onClick={() => void checkForUpdates(false)}
                  className="px-2.5 py-1 rounded-lg border border-gray-200 dark:border-surface-border hover:bg-gray-100 dark:hover:bg-white/5 text-[11px] font-medium flex items-center gap-1 disabled:opacity-50 transition"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${updateChecking ? 'animate-spin' : ''}`}
                  />
                  <span>{updateChecking ? '检查中...' : '检查更新'}</span>
                </button>
              </div>

              {updateAvailableVersion && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                  <div className="flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                    <span>发现新版本 v{updateAvailableVersion}</span>
                    {updateInstalling && (
                      <span className="font-mono">{updateProgress}%</span>
                    )}
                  </div>
                  {updateNotes && (
                    <p className="text-[11px] text-gray-600 dark:text-gray-300 whitespace-pre-wrap line-clamp-3">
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
                    className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition"
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    <span>
                      {updateInstalling ? '正在下载并安装...' : '立即下载并重启更新'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-gray-200 dark:border-surface-border flex justify-end gap-2 bg-gray-50/70 dark:bg-black/20 shrink-0">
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
            className="px-4 py-2 rounded-lg text-xs font-medium bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white shadow-sm transition"
          >
            {saving ? '保存中...' : '保存并应用'}
          </button>
        </div>
      </aside>
    </div>
  );
}
