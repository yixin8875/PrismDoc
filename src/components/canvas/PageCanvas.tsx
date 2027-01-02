import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Copy,
  Cpu,
  FileImage,
  ListTree,
  Loader2,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { ParsedBlock, ReocrMode } from '@/types/types';
import { BBoxOverlay } from './BBoxOverlay';
import { CanvasToolbar } from './CanvasToolbar';

interface TocEntry {
  block: ParsedBlock;
  level: number;
  text: string;
}

const REOCR_MODES: { id: ReocrMode; label: string }[] = [
  { id: 'auto', label: '智能' },
  { id: 'formula', label: '公式' },
  { id: 'table', label: '表格' },
  { id: 'text', label: '正文' },
];

export function PageCanvas() {
  const {
    tasks,
    activeTaskId,
    documents,
    apiClient,
    currentPage,
    setCurrentPage,
    zoom,
    setZoom,
    fitWidth,
    showBBoxes,
    bboxFilter,
    activeBlockId,
    selectionSource,
    selectionNonce,
    setActiveBlockId,
    selectBlockFromCanvas,
    selectBlockFromPreview,
    canvasNavPanel,
    setCanvasNavPanel,
    regionSelectMode,
    setRegionSelectMode,
    reocringRegion,
    reocrCanvasRegion,
    cancelTask,
    retryTask,
    degradeAndRetryTask,
    setSettingsOpen,
    showToast,
  } = useAppStore();

  const paperRef = useRef<HTMLDivElement>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [draftBox, setDraftBox] = useState<
    [number, number, number, number] | null
  >(null);
  const [reocrMode, setReocrMode] = useState<ReocrMode>('auto');

  const activeTask = tasks.find((t) => t.id === activeTaskId);
  const activeDoc = activeTaskId ? documents[activeTaskId] : undefined;
  const pageCount = activeDoc?.pageCount || activeTask?.pageCount || 1;

  // Reset draft selection box when switching page/task or leaving region mode
  useEffect(() => {
    setDragStart(null);
    setDraftBox(null);
  }, [currentPage, activeTaskId, regionSelectMode]);

  // Build hierarchical TOC outline from title blocks
  const tocEntries = useMemo<TocEntry[]>(() => {
    if (!activeDoc) return [];
    const list: TocEntry[] = [];
    for (const blk of activeDoc.blocks) {
      if (blk.type !== 'title') continue;
      const raw = blk.content.trim();
      if (!raw) continue;
      const m = raw.match(/^(#{1,6})\s+(.*)$/);
      const level = m ? Math.min(3, m[1].length) : 1;
      const text = (m ? m[2] : raw).replace(/\s+/g, ' ').trim();
      if (text) list.push({ block: blk, level, text });
    }
    return list;
  }, [activeDoc]);

  const pageNumbers = useMemo(
    () => Array.from({ length: Math.max(1, pageCount) }, (_, i) => i + 1),
    [pageCount],
  );

  const pageBlocks = (activeDoc?.blocks ?? []).filter((b) => {
    if (b.pageIndex !== currentPage) return false;
    if (bboxFilter !== 'all' && b.type !== bboxFilter) return false;
    return true;
  });

  const pageImageUrl =
    activeTask && apiClient
      ? apiClient.getPageImageUrl(activeTask.id, currentPage)
      : null;

  // Keyboard Left / Right arrow paging & Esc to exit region select
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && regionSelectMode) {
        setRegionSelectMode(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        setCurrentPage(Math.max(1, currentPage - 1));
      } else if (e.key === 'ArrowRight') {
        setCurrentPage(Math.min(Math.max(1, pageCount), currentPage + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentPage,
    pageCount,
    setCurrentPage,
    regionSelectMode,
    setRegionSelectMode,
  ]);

  const scrollBBoxIntoView = useCallback(() => {
    if (selectionSource !== 'preview' || !activeBlockId) return;
    requestAnimationFrame(() => {
      const target = document.getElementById(`bbox-${activeBlockId}`);
      target?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'center',
      });
    });
  }, [selectionSource, activeBlockId]);

  useEffect(() => {
    scrollBBoxIntoView();
  }, [scrollBBoxIntoView, selectionNonce, currentPage]);

  const handleSelectBlock = (block: ParsedBlock) => {
    selectBlockFromCanvas(block);
  };

  const handleWheelZoom = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 10 : -10;
    setZoom(zoom + delta);
  };

  const toNormalizedPoint = (e: React.PointerEvent): { x: number; y: number } => {
    const rect = paperRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleRegionPointerDown = (e: React.PointerEvent) => {
    if (!regionSelectMode || reocringRegion) return;
    if ((e.target as HTMLElement).closest('[data-reocr-controls]')) return;
    e.stopPropagation();
    const pt = toNormalizedPoint(e);
    setDragStart(pt);
    setDraftBox([pt.x, pt.y, pt.x, pt.y]);
  };

  const handleRegionPointerMove = (e: React.PointerEvent) => {
    if (!regionSelectMode || !dragStart) return;
    e.stopPropagation();
    const pt = toNormalizedPoint(e);
    setDraftBox([
      Math.min(dragStart.x, pt.x),
      Math.min(dragStart.y, pt.y),
      Math.max(dragStart.x, pt.x),
      Math.max(dragStart.y, pt.y),
    ]);
  };

  const handleRegionPointerUp = (e: React.PointerEvent) => {
    if (!regionSelectMode || !dragStart) return;
    e.stopPropagation();
    const pt = toNormalizedPoint(e);
    const box: [number, number, number, number] = [
      Math.min(dragStart.x, pt.x),
      Math.min(dragStart.y, pt.y),
      Math.max(dragStart.x, pt.x),
      Math.max(dragStart.y, pt.y),
    ];
    setDragStart(null);
    if (box[2] - box[0] < 0.02 || box[3] - box[1] < 0.015) {
      setDraftBox(null);
    } else {
      setDraftBox(box);
    }
  };

  const hasRenderablePage =
    activeTask &&
    activeTask.status !== 'processing' &&
    activeTask.status !== 'queued' &&
    activeTask.status !== 'cancelled' &&
    activeTask.status !== 'failed';

  return (
    <section className="flex-1 min-w-[240px] flex flex-col bg-gray-100/80 dark:bg-[#0b0d11] border-r border-gray-200 dark:border-surface-border relative">
      <CanvasToolbar pageCount={pageCount} />

      {/* Region select hint bar */}
      {regionSelectMode && hasRenderablePage && (
        <div className="px-3 py-1.5 bg-brand-500/12 border-b border-brand-500/25 flex items-center justify-between text-[11px] text-brand-700 dark:text-brand-300 shrink-0">
          <span>
            在下方原图上按住鼠标拖拽框选需要精修的公式、表格或段落，松开后即可触发高精度重识（按 Esc 退出）
          </span>
          <button
            type="button"
            onClick={() => setRegionSelectMode(false)}
            className="p-0.5 rounded hover:bg-brand-500/20 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Collapsible TOC Outline or Thumbnail Rail */}
        {canvasNavPanel !== 'none' && activeTask && hasRenderablePage && (
          <aside
            className={`${
              canvasNavPanel === 'toc' ? 'w-[196px]' : 'w-[122px]'
            } shrink-0 border-r border-gray-200 dark:border-surface-border bg-white/85 dark:bg-surface-panel/90 flex flex-col overflow-hidden`}
          >
            <div className="px-2.5 py-2 border-b border-gray-200/80 dark:border-surface-border flex items-center justify-between text-[11px] font-semibold text-gray-600 dark:text-gray-300 shrink-0">
              <span>
                {canvasNavPanel === 'toc'
                  ? `大纲目录 (${tocEntries.length})`
                  : `页面缩略图 (${pageCount})`}
              </span>
              <button
                type="button"
                onClick={() => setCanvasNavPanel('none')}
                className="p-0.5 rounded text-gray-400 hover:text-gray-800 dark:hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {canvasNavPanel === 'toc' ? (
                tocEntries.length === 0 ? (
                  <div className="py-10 text-center text-[11px] text-gray-400 space-y-1.5">
                    <ListTree className="w-5 h-5 mx-auto opacity-40" />
                    <div>当前文档暂无识别到的标题大纲</div>
                  </div>
                ) : (
                  tocEntries.map((item) => {
                    const isCur =
                      activeBlockId === item.block.id ||
                      currentPage === item.block.pageIndex;
                    return (
                      <button
                        key={item.block.id}
                        type="button"
                        onClick={() => selectBlockFromPreview(item.block)}
                        style={{ paddingLeft: `${8 + (item.level - 1) * 10}px` }}
                        className={`w-full text-left pr-2 py-1.5 rounded-lg text-[11.5px] leading-4 flex items-start justify-between gap-1.5 transition ${
                          isCur
                            ? 'bg-brand-500/12 text-brand-700 dark:text-brand-300 font-medium'
                            : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
                        }`}
                        title={item.text}
                      >
                        <span className="line-clamp-2 break-words">
                          {item.text}
                        </span>
                        <span className="text-[10px] font-mono text-gray-400 shrink-0 mt-0.5">
                          P{item.block.pageIndex}
                        </span>
                      </button>
                    );
                  })
                )
              ) : (
                pageNumbers.map((pNum) => {
                  const isCur = pNum === currentPage;
                  const thumbUrl = apiClient
                    ? apiClient.getPageImageUrl(activeTask.id, pNum, true)
                    : '';
                  return (
                    <button
                      key={pNum}
                      type="button"
                      onClick={() => setCurrentPage(pNum)}
                      className={`w-full p-1.5 rounded-xl border transition flex flex-col items-center gap-1 ${
                        isCur
                          ? 'border-brand-500 bg-brand-500/10 shadow-sm'
                          : 'border-transparent hover:border-gray-200 dark:hover:border-surface-border hover:bg-gray-100/70 dark:hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="w-full aspect-[3/4] rounded-md overflow-hidden bg-white border border-gray-200/80 dark:border-white/10">
                        {thumbUrl && (
                          <img
                            src={thumbUrl}
                            alt={`Page ${pNum}`}
                            loading="lazy"
                            className="w-full h-full object-contain"
                          />
                        )}
                      </div>
                      <span
                        className={`text-[10px] font-mono ${
                          isCur
                            ? 'text-brand-600 dark:text-brand-400 font-semibold'
                            : 'text-gray-500 dark:text-gray-400'
                        }`}
                      >
                        P{pNum}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Main Canvas Viewport */}
        <div
          className="flex-1 overflow-auto flex justify-center items-start p-5 sm:p-6"
          onClick={() => {
            if (!regionSelectMode) setActiveBlockId(null);
          }}
          onWheel={handleWheelZoom}
        >
          {!activeTask ? (
            <div className="my-auto rounded-2xl border border-dashed border-gray-300 dark:border-surface-border bg-white/60 dark:bg-surface-panel/50 p-10 text-center max-w-md w-full">
              <div className="w-12 h-12 mx-auto mb-3 rounded-xl bg-gray-100 dark:bg-white/5 flex items-center justify-center text-gray-400">
                <FileImage className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                原文版面识别画布
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                从左侧拖拽或点击导入 PDF / 图片，此处将实时渲染原图并叠加彩色版面检测框
              </p>
            </div>
          ) : activeTask.status === 'processing' || activeTask.status === 'queued' ? (
            <div className="my-auto rounded-2xl border border-gray-200 dark:border-surface-border bg-white/80 dark:bg-surface-panel/80 p-8 text-center max-w-sm w-full space-y-3 shadow-sm">
              <Loader2 className="w-8 h-8 mx-auto text-brand-500 animate-spin" />
              <div className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                {activeTask.fileName}
              </div>
              <div className="text-xs text-brand-600 dark:text-brand-400">
                {activeTask.stage || '正在解析...'} ({activeTask.progress}%)
              </div>
              <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-brand-500 rounded-full transition-all duration-300"
                  style={{ width: `${Math.max(5, activeTask.progress)}%` }}
                />
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void cancelTask(activeTask.id);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500 text-rose-500 hover:text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>中止解析</span>
                </button>
              </div>
            </div>
          ) : activeTask.status === 'cancelled' ? (
            <div className="my-auto rounded-2xl bg-white dark:bg-surface-panel border border-amber-500/30 p-5 max-w-md w-full space-y-3 shadow-lg">
              <div className="flex items-center gap-2 text-amber-500 dark:text-amber-400 font-semibold text-sm">
                <Ban className="w-4 h-4 shrink-0" />
                <span>解析任务已中止</span>
              </div>
              <div className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
                已完成的远程 API 分片进度已保留，点击「继续解析」将自动断点续传，不会重复消耗额度。
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  onClick={() =>
                    void retryTask(activeTask.id, { resumeChunks: true })
                  }
                  className="px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium flex items-center gap-1.5 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>继续 / 重新解析</span>
                </button>
              </div>
            </div>
          ) : activeTask.status === 'failed' ? (
            <div className="my-auto rounded-2xl bg-white dark:bg-surface-panel border border-rose-500/30 p-5 max-w-md w-full space-y-3 shadow-lg">
              <div className="flex items-center gap-2 text-rose-500 dark:text-rose-400 font-semibold text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>文档解析失败</span>
              </div>
              <div className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed whitespace-pre-wrap break-words">
                {activeTask.errorMessage || '未知错误'}
              </div>

              {activeTask.errorMessage &&
                /显存不足|OOM/i.test(activeTask.errorMessage) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      onClick={() =>
                        void degradeAndRetryTask(activeTask.id, {
                          backend: 'cpu',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 text-xs font-medium flex items-center gap-1.5 transition"
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      <span>切换 CPU 降级重试</span>
                    </button>
                    <button
                      onClick={() =>
                        void degradeAndRetryTask(activeTask.id, {
                          tier: 'basic',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-brand-500/15 text-brand-600 dark:text-brand-400 hover:bg-brand-500/25 text-xs font-medium transition"
                    >
                      降级为 Basic 档位重试
                    </button>
                  </div>
                )}

              {activeTask.errorMessage &&
                /模型权重|mineru-models-download|mineru-kit models download/i.test(
                  activeTask.errorMessage,
                ) && (
                  <div className="p-2.5 rounded-lg bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-surface-border flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="truncate">
                      mineru-kit models download --tier standard --source modelscope
                    </span>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          'mineru-kit models download --tier standard --source modelscope',
                        );
                        showToast('已复制模型下载命令');
                      }}
                      className="px-2 py-0.5 rounded bg-brand-500/15 text-brand-600 dark:text-brand-400 hover:bg-brand-500 hover:text-white flex items-center gap-1 shrink-0 transition"
                    >
                      <Copy className="w-3 h-3" />
                      <span>复制</span>
                    </button>
                  </div>
                )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  onClick={() => setSettingsOpen(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-surface-border hover:bg-gray-100 dark:hover:bg-white/5 text-xs flex items-center gap-1.5 transition"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>调整配置</span>
                </button>
                <button
                  onClick={() =>
                    void retryTask(activeTask.id, { resumeChunks: true })
                  }
                  className="px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium flex items-center gap-1.5 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>断点重试</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={paperRef}
              onPointerDown={handleRegionPointerDown}
              onPointerMove={handleRegionPointerMove}
              onPointerUp={handleRegionPointerUp}
              className={`paper-sheet relative bg-white rounded-lg ${
                showBBoxes && !regionSelectMode ? '' : 'bboxes-hidden'
              } ${regionSelectMode ? 'cursor-crosshair select-none' : ''}`}
              style={{
                width: fitWidth ? '100%' : `${Math.round((620 * zoom) / 100)}px`,
                maxWidth: fitWidth ? '100%' : undefined,
              }}
            >
              {pageImageUrl && (
                <img
                  src={pageImageUrl}
                  alt={`${activeTask.fileName} Page ${currentPage}`}
                  onLoad={scrollBBoxIntoView}
                  className="block w-full h-auto select-none pointer-events-none rounded-lg"
                  draggable={false}
                />
              )}
              {activeDoc && !regionSelectMode && (
                <BBoxOverlay
                  blocks={pageBlocks}
                  onSelectBlock={handleSelectBlock}
                />
              )}

              {/* Region Re-OCR Selection Overlay */}
              {regionSelectMode && draftBox && (
                <div
                  className="absolute border-2 border-dashed border-brand-500 bg-brand-500/15 rounded pointer-events-none z-20"
                  style={{
                    left: `${draftBox[0] * 100}%`,
                    top: `${draftBox[1] * 100}%`,
                    width: `${(draftBox[2] - draftBox[0]) * 100}%`,
                    height: `${(draftBox[3] - draftBox[1]) * 100}%`,
                  }}
                />
              )}

              {regionSelectMode && draftBox && !dragStart && (
                <div
                  data-reocr-controls
                  onClick={(e) => e.stopPropagation()}
                  className="absolute z-30 flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-gray-900/95 text-white shadow-xl border border-white/15 text-[11px]"
                  style={{
                    left: `${Math.min(62, draftBox[0] * 100)}%`,
                    top: `${Math.min(88, draftBox[3] * 100 + 1.5)}%`,
                  }}
                >
                  <div className="flex items-center gap-0.5 bg-white/10 rounded-lg p-0.5">
                    {REOCR_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        disabled={reocringRegion}
                        onClick={() => setReocrMode(m.id)}
                        className={`px-2 py-0.5 rounded-md transition ${
                          reocrMode === m.id
                            ? 'bg-brand-500 text-white font-medium'
                            : 'text-gray-300 hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={reocringRegion}
                    onClick={() =>
                      void reocrCanvasRegion(
                        activeTask.id,
                        currentPage,
                        draftBox,
                        reocrMode,
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white font-semibold flex items-center gap-1 transition"
                  >
                    {reocringRegion ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>{reocringRegion ? '重识中...' : '重识替换'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={reocringRegion}
                    onClick={() => setDraftBox(null)}
                    className="p-1 rounded hover:bg-white/15 text-gray-300 hover:text-white"
                    title="清除选框"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
