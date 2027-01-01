import { useCallback, useEffect } from 'react';
import {
  AlertTriangle,
  Ban,
  Copy,
  Cpu,
  FileImage,
  Loader2,
  RotateCcw,
  Settings,
  Square,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { ParsedBlock } from '@/types/types';
import { BBoxOverlay } from './BBoxOverlay';
import { CanvasToolbar } from './CanvasToolbar';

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
    cancelTask,
    retryTask,
    degradeAndRetryTask,
    setSettingsOpen,
    showToast,
  } = useAppStore();

  const activeTask = tasks.find((t) => t.id === activeTaskId);
  const activeDoc = activeTaskId ? documents[activeTaskId] : undefined;
  const pageCount = activeDoc?.pageCount || activeTask?.pageCount || 1;

  const pageBlocks = (activeDoc?.blocks ?? []).filter((b) => {
    if (b.pageIndex !== currentPage) return false;
    if (bboxFilter !== 'all' && b.type !== bboxFilter) return false;
    return true;
  });

  const pageImageUrl =
    activeTask && apiClient
      ? apiClient.getPageImageUrl(activeTask.id, currentPage)
      : null;

  // Keyboard Left / Right arrow paging (when not focused in an input/textarea)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, [currentPage, pageCount, setCurrentPage]);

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

  return (
    <section className="flex-1 min-w-[240px] flex flex-col bg-gray-100/80 dark:bg-[#0b0d11] border-r border-gray-200 dark:border-surface-border relative">
      <CanvasToolbar pageCount={pageCount} />

      <div
        className="flex-1 overflow-auto flex justify-center items-start p-5 sm:p-6"
        onClick={() => setActiveBlockId(null)}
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
                onClick={() => void retryTask(activeTask.id, { resumeChunks: true })}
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
                      void degradeAndRetryTask(activeTask.id, { backend: 'cpu' })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 text-xs font-medium flex items-center gap-1.5 transition"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>切换 CPU 降级重试</span>
                  </button>
                  <button
                    onClick={() =>
                      void degradeAndRetryTask(activeTask.id, { tier: 'basic' })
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
                onClick={() => void retryTask(activeTask.id, { resumeChunks: true })}
                className="px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-medium flex items-center gap-1.5 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>断点重试</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`paper-sheet relative bg-white rounded-lg ${
              showBBoxes ? '' : 'bboxes-hidden'
            }`}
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
            {activeDoc && (
              <BBoxOverlay
                blocks={pageBlocks}
                onSelectBlock={handleSelectBlock}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
