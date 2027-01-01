import { useEffect, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { UploadCloud } from 'lucide-react';
import { isTauriRuntime, pickDocuments } from '@/services/tauri';
import { useAppStore } from '@/store/useAppStore';

export function DropZone() {
  const importFiles = useAppStore((s) => s.importFiles);
  const importPageRange = useAppStore((s) => s.importPageRange);
  const setImportPageRange = useAppStore((s) => s.setImportPageRange);
  const showToast = useAppStore((s) => s.showToast);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setIsDragging(true);
        } else if (event.payload.type === 'leave') {
          setIsDragging(false);
        } else if (event.payload.type === 'drop') {
          setIsDragging(false);
          if (event.payload.paths.length > 0) {
            void importFiles(event.payload.paths);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      });

    return () => {
      unlisten?.();
    };
  }, [importFiles]);

  const handleClick = async () => {
    if (isTauriRuntime()) {
      try {
        const paths = await pickDocuments();
        if (paths.length > 0) {
          await importFiles(paths);
        }
      } catch (err) {
        showToast(
          `打开文件选择器失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else {
      const manualPath = window.prompt(
        '浏览器开发模式：请输入本地文档绝对路径（桌面端会直接打开原生文件选择器）：',
      );
      if (manualPath && manualPath.trim()) {
        await importFiles([manualPath.trim()]);
      }
    }
  };

  return (
    <div className="p-3 space-y-2">
      <div
        role="button"
        tabIndex={0}
        onClick={() => void handleClick()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            void handleClick();
          }
        }}
        className={`group cursor-pointer rounded-xl border border-dashed p-3.5 text-center transition-all ${
          isDragging
            ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-500/15 scale-[1.01]'
            : 'border-gray-300 dark:border-gray-700 hover:border-brand-500 dark:hover:border-brand-400 bg-white/60 dark:bg-white/[0.02] hover:bg-brand-50/40 dark:hover:bg-brand-500/[0.06]'
        }`}
      >
        <div className="w-8 h-8 mx-auto mb-2 rounded-lg bg-gray-100 dark:bg-white/5 group-hover:bg-brand-500/10 flex items-center justify-center text-gray-500 dark:text-gray-400 group-hover:text-brand-500 transition">
          <UploadCloud className="w-4 h-4" />
        </div>
        <p className="text-xs font-medium text-gray-700 dark:text-gray-200">
          {isDragging ? '松开以加入解析队列' : '拖拽文件或点击导入'}
        </p>
        <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
          支持 PDF / DOCX / PNG / 扫描件
        </p>
      </div>

      {/* Optional page range filter for fast partial parsing */}
      <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/70 dark:bg-white/[0.03] border border-gray-200/80 dark:border-surface-border">
        <span className="text-[10px] font-medium text-gray-400 shrink-0">
          页码
        </span>
        <input
          type="text"
          value={importPageRange}
          onChange={(e) => setImportPageRange(e.target.value)}
          placeholder="全部（如 1-10, 15）"
          title="留空解析全部页面；支持格式如 1-10 或 1-5, 8, 12-15"
          className="flex-1 min-w-0 bg-transparent text-[11px] font-mono text-gray-700 dark:text-gray-200 placeholder:text-gray-400/80 focus:outline-none"
        />
        {importPageRange && (
          <button
            type="button"
            onClick={() => setImportPageRange('')}
            className="text-[10px] text-gray-400 hover:text-gray-700 dark:hover:text-white px-1"
            title="清空页码限制"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
