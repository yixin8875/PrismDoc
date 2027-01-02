import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  LayoutGrid,
  ListTree,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import { type BBoxFilter, useAppStore } from '@/store/useAppStore';

const LEGEND_ITEMS: { key: BBoxFilter; label: string; dotClass: string }[] = [
  { key: 'title', label: '标题', dotClass: 'bg-blue-500' },
  { key: 'text', label: '正文', dotClass: 'bg-emerald-500' },
  { key: 'formula', label: '公式', dotClass: 'bg-violet-500' },
  { key: 'table', label: '表格', dotClass: 'bg-amber-500' },
  { key: 'figure', label: '图表', dotClass: 'bg-rose-500' },
];

interface CanvasToolbarProps {
  pageCount: number;
}

export function CanvasToolbar({ pageCount }: CanvasToolbarProps) {
  const {
    currentPage,
    setCurrentPage,
    zoom,
    setZoom,
    fitWidth,
    setFitWidth,
    showBBoxes,
    setShowBBoxes,
    bboxFilter,
    setBBoxFilter,
    canvasNavPanel,
    setCanvasNavPanel,
    regionSelectMode,
    setRegionSelectMode,
  } = useAppStore();

  const safeTotal = Math.max(1, pageCount);
  const [pageInput, setPageInput] = useState(String(currentPage));

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const commitPageJump = () => {
    const num = parseInt(pageInput, 10);
    if (!Number.isNaN(num)) {
      const clamped = Math.max(1, Math.min(safeTotal, num));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
    } else {
      setPageInput(String(currentPage));
    }
  };

  return (
    <div className="h-11 shrink-0 px-3 flex items-center justify-between gap-2 bg-white/80 dark:bg-surface-panel/80 backdrop-blur border-b border-gray-200 dark:border-surface-border min-w-0">
      {/* Page jump, TOC/Thumbnails & Zoom grouped pills */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex items-center bg-gray-100 dark:bg-white/5 rounded-lg p-0.5 border border-gray-200/70 dark:border-surface-border">
          <button
            type="button"
            onClick={() =>
              setCanvasNavPanel(canvasNavPanel === 'toc' ? 'none' : 'toc')
            }
            className={`p-1 rounded transition ${
              canvasNavPanel === 'toc'
                ? 'bg-white dark:bg-brand-500 text-brand-600 dark:text-white shadow-sm'
                : 'hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400'
            }`}
            title="章节大纲目录树 (TOC)"
          >
            <ListTree className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setCanvasNavPanel(
                canvasNavPanel === 'thumbnails' ? 'none' : 'thumbnails',
              )
            }
            className={`p-1 rounded transition ${
              canvasNavPanel === 'thumbnails'
                ? 'bg-white dark:bg-brand-500 text-brand-600 dark:text-white shadow-sm'
                : 'hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400'
            }`}
            title="页面缩略图导览"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center bg-gray-100 dark:bg-white/5 rounded-lg p-0.5 border border-gray-200/70 dark:border-surface-border">
          <button
            onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
            disabled={currentPage <= 1}
            className="p-1 rounded hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 disabled:opacity-35 transition"
            title="上一页 (←)"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center px-1 text-xs font-mono text-gray-700 dark:text-gray-300">
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
              onBlur={commitPageJump}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitPageJump();
                  (e.target as HTMLInputElement).blur();
                }
              }}
              title="输入页码后回车快速跳转"
              className="w-8 text-center bg-transparent rounded hover:bg-white/70 dark:hover:bg-white/10 focus:bg-white dark:focus:bg-surface-elevated focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
            <span className="text-gray-400 px-0.5">/</span>
            <span className="pr-1">{safeTotal}</span>
          </div>

          <button
            onClick={() => setCurrentPage(Math.min(safeTotal, currentPage + 1))}
            disabled={currentPage >= safeTotal}
            className="p-1 rounded hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 disabled:opacity-35 transition"
            title="下一页 (→)"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center bg-gray-100 dark:bg-white/5 rounded-lg p-0.5 border border-gray-200/70 dark:border-surface-border">
          <button
            onClick={() => setZoom(zoom - 10)}
            className="p-1 rounded hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 transition"
            title="缩小 (Ctrl + 滚轮)"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="px-1 text-xs font-mono text-gray-700 dark:text-gray-300 w-10 text-center">
            {fitWidth ? '适应' : `${zoom}%`}
          </span>
          <button
            onClick={() => setZoom(zoom + 10)}
            className="p-1 rounded hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 transition"
            title="放大 (Ctrl + 滚轮)"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setFitWidth(!fitWidth)}
            className={`p-1 rounded transition ${
              fitWidth
                ? 'bg-white dark:bg-brand-500 text-brand-600 dark:text-white shadow-sm'
                : 'hover:bg-white dark:hover:bg-white/10 text-gray-500 dark:text-gray-400'
            }`}
            title="适应画布宽度"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Color legend, Region Re-OCR & BBox toggle */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => setRegionSelectMode(!regionSelectMode)}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition shrink-0 ${
            regionSelectMode
              ? 'bg-brand-500 text-white border-brand-500 shadow-sm'
              : 'bg-gray-100/80 dark:bg-white/5 text-gray-700 dark:text-gray-300 border-gray-200/70 dark:border-surface-border hover:border-brand-500/50'
          }`}
          title="在原图上拉框局部重识（公式 / 复杂表格 / 段落精修）"
        >
          <Crop className="w-3.5 h-3.5" />
          <span className="hidden xl:inline whitespace-nowrap">
            {regionSelectMode ? '退出框选' : '框选重识'}
          </span>
        </button>

        <div className="hidden 2xl:flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
          {LEGEND_ITEMS.map((item) => {
            const selected = bboxFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setBBoxFilter(selected ? 'all' : item.key)}
                className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md transition ${
                  selected
                    ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400 font-medium'
                    : 'hover:bg-gray-100 dark:hover:bg-white/5'
                }`}
                title={selected ? '点击显示全部类型' : `仅显示${item.label}`}
              >
                <i className={`w-2 h-2 rounded-full ${item.dotClass}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2 cursor-pointer select-none bg-brand-500/10 border border-brand-500/20 px-2.5 py-1 rounded-lg shrink-0">
          <span className="text-xs font-medium text-brand-600 dark:text-brand-400 whitespace-nowrap">
            版面检测框
          </span>
          <input
            type="checkbox"
            checked={showBBoxes}
            onChange={(e) => setShowBBoxes(e.target.checked)}
            className="sr-only peer"
          />
          <div className="relative w-7 h-4 bg-gray-300 dark:bg-gray-600 rounded-full peer peer-checked:bg-brand-500 transition after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:after:translate-x-3" />
        </label>
      </div>
    </div>
  );
}
