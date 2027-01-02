import { useEffect, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileText,
  FolderSync,
  GitCompare,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { BatchExportFormat } from '@/services/api';
import { type TaskFilter, useAppStore } from '@/store/useAppStore';
import type { GlobalSearchHit, ParseTier } from '@/types/types';
import { DropZone } from './DropZone';
import { TaskCard } from './TaskCard';

const FILTERS: { key: TaskFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'processing', label: '解析中' },
  { key: 'completed', label: '已完成' },
  { key: 'failed', label: '失败' },
];

const QUICK_TIERS: { key: ParseTier; label: string }[] = [
  { key: 'flash', label: 'Flash' },
  { key: 'basic', label: 'Basic' },
  { key: 'standard', label: 'Standard' },
  { key: 'advanced', label: 'Adv' },
];

function formatHardwareLabel(device?: string, deviceName?: string): string {
  if (!device) return '检测硬件中...';
  const shortName = (deviceName || '')
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/^NVIDIA\s+/i, '')
    .trim();
  if (device === 'cuda') return `GPU 加速 · ${shortName || 'CUDA'}`;
  if (device === 'mps') return `GPU 加速 · ${shortName || 'MPS'}`;
  return `CPU 推理 · ${shortName || 'Local'}`;
}

export function TaskList() {
  const tasks = useAppStore((s) => s.tasks);
  const taskFilter = useAppStore((s) => s.taskFilter);
  const setTaskFilter = useAppStore((s) => s.setTaskFilter);
  const activeTaskId = useAppStore((s) => s.activeTaskId);
  const sidecarInfo = useAppStore((s) => s.sidecarInfo);
  const health = useAppStore((s) => s.health);
  const config = useAppStore((s) => s.config);
  const apiClient = useAppStore((s) => s.apiClient);
  const quickSwitchTier = useAppStore((s) => s.quickSwitchTier);
  const handleRestartSidecar = useAppStore((s) => s.handleRestartSidecar);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const openCollectionChat = useAppStore((s) => s.openCollectionChat);
  const refreshTasks = useAppStore((s) => s.refreshTasks);
  const jumpToSearchHit = useAppStore((s) => s.jumpToSearchHit);
  const showToast = useAppStore((s) => s.showToast);

  // Stage 2 & v0.5.0: Cross-document hybrid semantic search
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'hybrid' | 'keyword'>('hybrid');
  const [searchHits, setSearchHits] = useState<GlobalSearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  // Stage 2: Batch multi-select export
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchFormat, setBatchFormat] = useState<BatchExportFormat>('rag_jsonl');
  const [exportingBatch, setExportingBatch] = useState(false);

  // Watch folder auto-sync poll
  useEffect(() => {
    if (!config?.watchEnabled || !apiClient) return;
    const timer = window.setInterval(() => {
      void refreshTasks();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [config?.watchEnabled, apiClient, refreshTasks]);

  // Debounced cross-document search
  useEffect(() => {
    const q = globalQuery.trim();
    if (!q || !apiClient) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      void apiClient
        .globalSearch(q, 30, searchMode)
        .then((hits) => setSearchHits(hits))
        .catch(() => setSearchHits([]))
        .finally(() => setSearching(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [globalQuery, searchMode, apiClient]);

  const filtered = tasks.filter((t) => {
    if (taskFilter === 'all') return true;
    if (taskFilter === 'processing') {
      return t.status === 'processing' || t.status === 'queued';
    }
    return t.status === taskFilter;
  });

  const completedTasks = tasks.filter((t) => t.status === 'completed');

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleBatchExport = async () => {
    if (!apiClient || selectedIds.length === 0) return;
    setExportingBatch(true);
    try {
      const blob = await apiClient.batchExport(selectedIds, batchFormat);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `prismdoc_batch_${batchFormat}_${selectedIds.length}docs.zip`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已批量导出 ${selectedIds.length} 份文档`);
      setBatchMode(false);
      setSelectedIds([]);
    } catch (err) {
      showToast(
        `批量导出失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExportingBatch(false);
    }
  };

  const isReady = sidecarInfo.status === 'ready' && health?.status === 'ok';
  const isStarting = sidecarInfo.status === 'starting';
  const activeTier: ParseTier = config?.tier ?? 'standard';
  const isSearchingMode = globalQuery.trim().length > 0;

  return (
    <aside className="w-[244px] xl:w-[268px] shrink-0 flex flex-col bg-gray-50/80 dark:bg-surface-panel border-r border-gray-200 dark:border-surface-border transition-all duration-200">
      <DropZone />

      {/* Cross-document hybrid semantic search */}
      <div className="px-3 pb-2 space-y-1.5">
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border focus-within:border-brand-500 transition">
          <Search className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          <input
            type="text"
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
            placeholder={
              searchMode === 'hybrid'
                ? '语义 + 关键词跨文档检索...'
                : '关键词跨文档检索...'
            }
            className="flex-1 min-w-0 bg-transparent text-xs text-gray-800 dark:text-gray-200 placeholder:text-gray-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() =>
              setSearchMode((m) => (m === 'hybrid' ? 'keyword' : 'hybrid'))
            }
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 transition ${
              searchMode === 'hybrid'
                ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400'
                : 'bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-gray-400'
            }`}
            title={
              searchMode === 'hybrid'
                ? '当前：混合语义检索（点击切换纯关键词）'
                : '当前：纯关键词检索（点击切换混合语义）'
            }
          >
            <span className="inline-flex items-center gap-0.5">
              {searchMode === 'hybrid' && <Sparkles className="w-2.5 h-2.5" />}
              <span>{searchMode === 'hybrid' ? '语义' : '词'}</span>
            </span>
          </button>
          {globalQuery && (
            <button
              type="button"
              onClick={() => setGlobalQuery('')}
              className="text-gray-400 hover:text-gray-700 dark:hover:text-white"
              title="清除搜索"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {isSearchingMode ? (
        <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1.5">
          <div className="px-1 py-1 text-[11px] text-gray-400 flex items-center justify-between">
            <span>跨文档检索结果</span>
            <span className="font-mono">
              {searching ? '...' : searchHits.length}
            </span>
          </div>
          {searchHits.length === 0 && !searching ? (
            <div className="h-32 flex flex-col items-center justify-center text-center text-gray-400 px-3 text-xs">
              未找到包含 “{globalQuery.trim()}” 的文档片段
            </div>
          ) : (
            searchHits.map((hit) => (
              <button
                key={`${hit.taskId}-${hit.blockId}`}
                type="button"
                onClick={() => void jumpToSearchHit(hit)}
                className="w-full text-left p-2.5 rounded-xl border border-transparent hover:border-brand-500/40 bg-white/80 dark:bg-surface-elevated/80 hover:bg-white dark:hover:bg-surface-elevated transition space-y-1"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-medium text-gray-800 dark:text-gray-200 truncate">
                    {hit.fileName}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {hit.matchType && hit.matchType !== 'keyword' && (
                      <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        {hit.matchType === 'hybrid' ? '混合' : '语义'}
                      </span>
                    )}
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-brand-500/10 text-brand-600 dark:text-brand-400">
                      P{hit.pageIndex}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-2 leading-4">
                  {hit.snippet}
                </p>
              </button>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Queue header + batch toggle */}
          <div className="px-3.5 py-1 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                文档任务队列
              </span>
              <span className="text-[11px] font-mono text-gray-400 dark:text-gray-500">
                {filtered.length}
              </span>
            </div>

            {completedTasks.length > 0 && (
              <div className="flex items-center gap-1">
                {completedTasks.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => openCollectionChat()}
                    className="text-[11px] px-1.5 py-0.5 rounded-md flex items-center gap-1 text-gray-500 dark:text-gray-400 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-brand-500/10 transition"
                    title="勾选多篇文档横向对比问答"
                  >
                    <GitCompare className="w-3 h-3" />
                    <span>对比</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const next = !batchMode;
                    setBatchMode(next);
                    setSelectedIds(next ? completedTasks.map((t) => t.id) : []);
                  }}
                  className={`text-[11px] px-1.5 py-0.5 rounded-md flex items-center gap-1 transition ${
                    batchMode
                      ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400 font-medium'
                      : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-200/60 dark:hover:bg-white/5'
                  }`}
                  title="批量选择已完成文档打包导出或对比"
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>{batchMode ? '退出' : '批量'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Filter pills */}
          <div className="px-3 pb-2 flex items-center gap-1 text-[11px]">
            {FILTERS.map((f) => {
              const active = taskFilter === f.key;
              return (
                <button
                  key={f.key}
                  onClick={() => setTaskFilter(f.key)}
                  className={`px-2 py-0.5 rounded-md transition ${
                    active
                      ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400 font-medium'
                      : 'text-gray-500 dark:text-gray-400 hover:bg-gray-200/60 dark:hover:bg-white/5'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {/* Task list */}
          <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
            {filtered.length === 0 ? (
              <div className="h-36 flex flex-col items-center justify-center text-center text-gray-400 dark:text-gray-500 px-4">
                <FileText className="w-7 h-7 mb-2 opacity-35" />
                <div className="text-xs">暂无任务</div>
                <div className="text-[11px] opacity-75 mt-0.5">
                  拖入本地 PDF 或图片开始解析
                </div>
              </div>
            ) : (
              filtered.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  isActive={task.id === activeTaskId}
                  batchMode={batchMode}
                  selected={selectedIds.includes(task.id)}
                  onToggleSelect={() => toggleSelect(task.id)}
                />
              ))
            )}
          </div>

          {/* Batch export action bar */}
          {batchMode && (
            <div className="mx-2.5 mb-2 p-2.5 rounded-xl bg-brand-500/10 border border-brand-500/25 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-brand-600 dark:text-brand-400">
                  已选 {selectedIds.length} / {completedTasks.length} 份
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.length === completedTasks.length
                        ? []
                        : completedTasks.map((t) => t.id),
                    )
                  }
                  className="text-gray-500 dark:text-gray-400 hover:text-brand-500"
                >
                  {selectedIds.length === completedTasks.length ? '取消全选' : '全选'}
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={batchFormat}
                  onChange={(e) =>
                    setBatchFormat(e.target.value as BatchExportFormat)
                  }
                  className="flex-1 min-w-0 rounded-lg bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-2 py-1 text-[11px] text-gray-800 dark:text-gray-200"
                >
                  <option value="rag_jsonl">RAG 切片 (.jsonl)</option>
                  <option value="md_embedded">自包含 MD (内联图)</option>
                  <option value="md">Markdown + 图片</option>
                  <option value="json">结构化 JSON</option>
                </select>
                <button
                  type="button"
                  disabled={selectedIds.length === 0 || exportingBatch}
                  onClick={() => void handleBatchExport()}
                  className="px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-45 text-white text-[11px] font-medium flex items-center gap-1 shrink-0 transition"
                >
                  <Download className="w-3 h-3" />
                  <span>{exportingBatch ? '...' : '导出'}</span>
                </button>
              </div>
              {selectedIds.length >= 1 && (
                <button
                  type="button"
                  onClick={() => openCollectionChat(selectedIds)}
                  className="w-full py-1.5 rounded-lg border border-brand-500/35 bg-white/80 dark:bg-surface-elevated hover:bg-brand-500 hover:text-white text-brand-600 dark:text-brand-400 text-[11px] font-medium flex items-center justify-center gap-1.5 transition"
                >
                  <GitCompare className="w-3 h-3" />
                  <span>对已选 {selectedIds.length} 篇发起 AI 对比伴读</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Bottom hardware, watch status & quick model tier card */}
      <div className="p-3 border-t border-gray-200 dark:border-surface-border bg-white/50 dark:bg-black/20">
        <div className="rounded-xl p-3 bg-white dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div
              className="flex items-center gap-1.5 min-w-0"
              title={
                health
                  ? `${health.device.toUpperCase()} · ${health.deviceName} · MinerU ${health.mineruVersion} (${health.mode})`
                  : sidecarInfo.message || 'Sidecar 状态'
              }
            >
              <span className="relative flex h-2 w-2 shrink-0">
                {isReady && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    isReady
                      ? 'bg-emerald-500'
                      : isStarting
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-rose-500'
                  }`}
                />
              </span>
              <span className="text-xs font-medium text-gray-800 dark:text-gray-200 truncate">
                {!isReady
                  ? isStarting
                    ? '环境检测与启动中...'
                    : sidecarInfo.status === 'needs_setup'
                      ? '待首次初始化'
                      : '本地服务离线'
                  : config?.backend === 'mineru_api'
                    ? '远程 · MinerU API'
                    : config?.backend === 'remote_http'
                      ? '远程 · 自定义服务'
                      : formatHardwareLabel(health?.device, health?.deviceName)}
              </span>
            </div>

            {!isReady && !isStarting ? (
              <button
                onClick={() =>
                  sidecarInfo.status === 'needs_setup'
                    ? setOnboardingOpen(true)
                    : void handleRestartSidecar()
                }
                className="text-[10px] font-medium text-brand-600 dark:text-brand-400 bg-brand-500/10 hover:bg-brand-500/20 px-1.5 py-0.5 rounded flex items-center gap-1 shrink-0 transition"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                <span>{sidecarInfo.status === 'needs_setup' ? '引导' : '重启'}</span>
              </button>
            ) : !isReady && isStarting ? (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">
                Init
              </span>
            ) : (
              <div className="flex items-center gap-1 shrink-0">
                {config?.watchEnabled && (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5"
                    title={`正在监听目录：${config.watchDir}`}
                  >
                    <FolderSync className="w-2.5 h-2.5" />
                  </span>
                )}
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                    config?.backend === 'mineru_api' ||
                    config?.backend === 'remote_http'
                      ? 'text-sky-600 dark:text-sky-400 bg-sky-500/10'
                      : config?.smartRoutingEnabled
                        ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10'
                        : health?.mode === 'real'
                          ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                          : 'text-amber-600 dark:text-amber-400 bg-amber-500/10'
                  }`}
                >
                  {config?.backend === 'mineru_api'
                    ? `API≤${config.apiChunkMaxPages ?? 200}P`
                    : config?.backend === 'remote_http'
                      ? 'Remote'
                      : config?.smartRoutingEnabled
                        ? 'Smart'
                        : health?.mode === 'real'
                          ? 'Local'
                          : '待配置'}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-4 gap-1 bg-gray-100 dark:bg-black/30 p-0.5 rounded-lg">
            {QUICK_TIERS.map((t) => {
              const active = activeTier === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => void quickSwitchTier(t.key)}
                  className={`text-[10px] font-medium py-1 rounded-md transition ${
                    active
                      ? 'bg-white dark:bg-brand-500 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
