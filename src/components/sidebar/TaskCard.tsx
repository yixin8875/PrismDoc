import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  FolderOpen,
  Loader2,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { openInFileManager } from '@/services/tauri';
import { useAppStore } from '@/store/useAppStore';
import type { TaskItem } from '@/types/types';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getExtBadge(fileName: string): string {
  const m = /\.([^.]+)$/.exec(fileName);
  return m ? m[1].toUpperCase().slice(0, 4) : 'DOC';
}

interface TaskCardProps {
  task: TaskItem;
  isActive: boolean;
  batchMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}

export function TaskCard({
  task,
  isActive,
  batchMode = false,
  selected = false,
  onToggleSelect,
}: TaskCardProps) {
  const selectTask = useAppStore((s) => s.selectTask);
  const cancelTask = useAppStore((s) => s.cancelTask);
  const retryTask = useAppStore((s) => s.retryTask);
  const deleteTask = useAppStore((s) => s.deleteTask);
  const showToast = useAppStore((s) => s.showToast);

  const isRunning = task.status === 'processing' || task.status === 'queued';

  const handleOpenFolder = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const target = task.outputDir || task.filePath;
    try {
      await openInFileManager(target);
    } catch (err) {
      showToast(
        `打开目录失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  return (
    <div
      onClick={() => {
        if (batchMode && task.status === 'completed' && onToggleSelect) {
          onToggleSelect();
        } else {
          void selectTask(task.id);
        }
      }}
      className={`group cursor-pointer rounded-xl p-2.5 border transition-all ${
        selected
          ? 'bg-brand-500/10 border-brand-500/60 shadow-sm'
          : isActive
            ? 'bg-white dark:bg-surface-elevated border-brand-500/50 shadow-sm'
            : 'border-transparent hover:bg-white/60 dark:hover:bg-white/[0.03]'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          {batchMode && task.status === 'completed' && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect?.()}
              onClick={(e) => e.stopPropagation()}
              className="accent-brand-500 w-3.5 h-3.5 rounded shrink-0"
            />
          )}
          <span className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded bg-gray-200/80 dark:bg-white/10 text-gray-600 dark:text-gray-300">
            {getExtBadge(task.fileName)}
          </span>
          <p
            className={`text-xs font-medium truncate ${
              isActive
                ? 'text-gray-900 dark:text-white'
                : 'text-gray-700 dark:text-gray-300'
            }`}
            title={task.fileName}
          >
            {task.fileName}
          </p>
        </div>

        {isRunning && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void cancelTask(task.id);
            }}
            className="shrink-0 p-1 rounded-md bg-rose-500/10 hover:bg-rose-500 text-rose-500 hover:text-white transition"
            title="中止解析任务"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
          </button>
        )}
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[10px] text-gray-400 gap-1">
        <span className="flex items-center gap-1 min-w-0 truncate">
          {task.status === 'completed' && (
            <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              <span>已完成</span>
            </span>
          )}
          {task.status === 'processing' && (
            <span className="text-brand-600 dark:text-brand-400 flex items-center gap-1">
              <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
              <span>解析中 {task.progress}%</span>
            </span>
          )}
          {task.status === 'queued' && (
            <span className="text-gray-400 flex items-center gap-1">
              <Clock className="w-3 h-3 shrink-0" />
              <span>等待中</span>
            </span>
          )}
          {task.status === 'failed' && (
            <span className="text-rose-500 dark:text-rose-400 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>失败</span>
            </span>
          )}
          {task.status === 'cancelled' && (
            <span className="text-amber-500 dark:text-amber-400 flex items-center gap-1">
              <Ban className="w-3 h-3 shrink-0" />
              <span>已中止</span>
            </span>
          )}
          {task.pageRange && (
            <span className="px-1 rounded bg-gray-200/70 dark:bg-white/10 text-gray-500 dark:text-gray-300 font-mono text-[9px] shrink-0">
              P:{task.pageRange}
            </span>
          )}
        </span>
        <span className="font-mono shrink-0">{formatBytes(task.fileSizeBytes)}</span>
      </div>

      {task.status === 'processing' && (
        <div className="mt-2 h-1 w-full rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
          <div
            className="h-full bg-brand-500 rounded-full transition-all duration-300"
            style={{ width: `${Math.max(4, task.progress)}%` }}
          />
        </div>
      )}

      {task.status === 'failed' && task.errorMessage && (
        <div
          className="mt-1.5 text-[10px] text-rose-500/90 dark:text-rose-400/90 line-clamp-2"
          title={task.errorMessage}
        >
          {task.errorMessage}
        </div>
      )}

      <div className="mt-2 pt-1.5 border-t border-gray-200/70 dark:border-white/5 hidden group-hover:flex items-center justify-end gap-1">
        {task.outputDir && task.status === 'completed' && (
          <button
            onClick={(e) => void handleOpenFolder(e)}
            className="p-1 rounded hover:bg-gray-100 dark:hover:bg-white/10 text-gray-400 hover:text-brand-500 transition"
            title="在文件管理器中打开输出目录"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
        )}
        {!isRunning && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              void retryTask(task.id);
            }}
            className="p-1 rounded hover:bg-gray-100 dark:hover:bg-white/10 text-gray-400 hover:text-brand-500 transition"
            title="重新解析（远程分片自动断点续传）"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            void deleteTask(task.id);
          }}
          className="p-1 rounded hover:bg-rose-500/10 text-gray-400 hover:text-rose-500 transition"
          title="删除任务"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
