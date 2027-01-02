import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Command,
  Crop,
  FilePlus2,
  FileText,
  GitCompare,
  Globe,
  Languages,
  LayoutGrid,
  ListTree,
  Moon,
  Rocket,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import { t } from '@/i18n';
import { isTauriRuntime, pickDocuments } from '@/services/tauri';
import { useAppStore } from '@/store/useAppStore';

interface PaletteItem {
  id: string;
  group: 'docs' | 'actions' | 'settings';
  label: string;
  hint?: string;
  keywords: string;
  icon: typeof Command;
  run: () => void | Promise<void>;
}

export function CommandPalette() {
  const isOpen = useAppStore((s) => s.isCommandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const locale = useAppStore((s) => s.locale);
  const toggleLocale = useAppStore((s) => s.toggleLocale);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const tasks = useAppStore((s) => s.tasks);
  const selectTask = useAppStore((s) => s.selectTask);
  const importFiles = useAppStore((s) => s.importFiles);
  const openCollectionChat = useAppStore((s) => s.openCollectionChat);
  const openSettingsTab = useAppStore((s) => s.openSettingsTab);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const bilingualMode = useAppStore((s) => s.bilingualMode);
  const setBilingualMode = useAppStore((s) => s.setBilingualMode);
  const regionSelectMode = useAppStore((s) => s.regionSelectMode);
  const setRegionSelectMode = useAppStore((s) => s.setRegionSelectMode);
  const canvasNavPanel = useAppStore((s) => s.canvasNavPanel);
  const setCanvasNavPanel = useAppStore((s) => s.setCanvasNavPanel);
  const showToast = useAppStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useAppStore.getState().isCommandPaletteOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setOpen]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setCursor(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const zh = locale === 'zh';
    const items: PaletteItem[] = [];

    for (const task of tasks.slice(0, 12)) {
      items.push({
        id: `doc-${task.id}`,
        group: 'docs',
        label: task.fileName,
        hint: `${task.pageCount || 1}p · ${task.status}`,
        keywords: `${task.fileName} ${task.id} doc pdf`,
        icon: FileText,
        run: () => void selectTask(task.id),
      });
    }

    items.push(
      {
        id: 'act-import',
        group: 'actions',
        label: zh ? '导入本地 PDF / 图片文档' : 'Import PDF / Image Documents',
        hint: 'Import',
        keywords: 'import open pdf add file 导入 打开',
        icon: FilePlus2,
        run: async () => {
          if (!isTauriRuntime()) {
            showToast('请在桌面端使用文件选择器或直接拖拽导入');
            return;
          }
          const paths = await pickDocuments();
          if (paths.length > 0) await importFiles(paths);
        },
      },
      {
        id: 'act-collection',
        group: 'actions',
        label: zh ? '打开多文档对比伴读 (Chat with Collection)' : 'Open Multi-Doc Collection Chat',
        hint: 'AI Compare',
        keywords: 'compare collection chat multi 多文档 对比 伴读',
        icon: GitCompare,
        run: () => openCollectionChat(),
      },
      {
        id: 'act-bilingual',
        group: 'actions',
        label: zh
          ? `${bilingualMode ? '关闭' : '开启'} Block 级双语对照模式`
          : `${bilingualMode ? 'Disable' : 'Enable'} Bilingual Block Mode`,
        hint: 'BBox Sync',
        keywords: 'bilingual translate 双语 翻译',
        icon: Languages,
        run: () => setBilingualMode(!bilingualMode),
      },
      {
        id: 'act-reocr',
        group: 'actions',
        label: zh
          ? `${regionSelectMode ? '退出' : '进入'}原图局部框选重识 (Region Re-OCR)`
          : `${regionSelectMode ? 'Exit' : 'Enter'} Region Re-OCR Mode`,
        hint: 'Crop OCR',
        keywords: 'reocr crop formula table 框选 重识 公式',
        icon: Crop,
        run: () => setRegionSelectMode(!regionSelectMode),
      },
      {
        id: 'act-toc',
        group: 'actions',
        label: zh ? '切换章节大纲目录树 (TOC)' : 'Toggle Outline Tree (TOC)',
        keywords: 'toc outline heading 目录 大纲',
        icon: ListTree,
        run: () => setCanvasNavPanel(canvasNavPanel === 'toc' ? 'none' : 'toc'),
      },
      {
        id: 'act-thumb',
        group: 'actions',
        label: zh ? '切换页面缩略图导览条' : 'Toggle Page Thumbnails Rail',
        keywords: 'thumbnails pages 缩略图 页码',
        icon: LayoutGrid,
        run: () =>
          setCanvasNavPanel(
            canvasNavPanel === 'thumbnails' ? 'none' : 'thumbnails',
          ),
      },
      {
        id: 'act-theme',
        group: 'actions',
        label:
          theme === 'dark'
            ? zh
              ? '切换为亮色外观主题'
              : 'Switch to Light Theme'
            : zh
              ? '切换为暗色外观主题'
              : 'Switch to Dark Theme',
        keywords: 'theme dark light 主题 暗色 亮色',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => toggleTheme(),
      },
      {
        id: 'act-locale',
        group: 'actions',
        label:
          locale === 'zh'
            ? 'Switch Interface Language to English'
            : '切换界面语言为简体中文',
        hint: locale === 'zh' ? 'EN' : '中文',
        keywords: 'language english chinese locale 语言 中文 英文',
        icon: Globe,
        run: () => toggleLocale(),
      },
      {
        id: 'set-engine',
        group: 'settings',
        label: zh ? '设置 · 解析引擎与云端 API' : 'Settings · Parse Engine & Cloud API',
        keywords: 'settings engine api token mineru 设置 引擎',
        icon: Settings,
        run: () => openSettingsTab('engine'),
      },
      {
        id: 'set-kb',
        group: 'settings',
        label: zh ? '设置 · 知识库直推与图床 (Obsidian/Notion/S3)' : 'Settings · Knowledge Base & Image Host',
        keywords: 'obsidian notion feishu s3 r2 知识库 图床',
        icon: BookOpen,
        run: () => openSettingsTab('kb'),
      },
      {
        id: 'set-diag',
        group: 'settings',
        label: zh ? '打开日志与诊断中心（清理缓存 / 连通性检测）' : 'Open Diagnostics & Cache Center',
        hint: 'Logs & Cache',
        keywords: 'diagnostics logs cache ping 诊断 日志 缓存 清理',
        icon: Activity,
        run: () => openSettingsTab('diagnostics'),
      },
      {
        id: 'set-onboard',
        group: 'settings',
        label: zh ? '重新打开新手快速引导 / uv 环境向导' : 'Reopen Onboarding & uv Runtime Wizard',
        keywords: 'onboarding wizard uv python 新手 引导 环境',
        icon: Rocket,
        run: () => setOnboardingOpen(true),
      },
    );

    return items;
  }, [
    locale,
    tasks,
    selectTask,
    importFiles,
    openCollectionChat,
    bilingualMode,
    setBilingualMode,
    regionSelectMode,
    setRegionSelectMode,
    canvasNavPanel,
    setCanvasNavPanel,
    theme,
    toggleTheme,
    toggleLocale,
    openSettingsTab,
    setOnboardingOpen,
    showToast,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.keywords.toLowerCase().includes(q),
    );
  }, [allItems, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!isOpen) return null;

  const execute = (item: PaletteItem) => {
    setOpen(false);
    void item.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-[560px] rounded-2xl bg-white dark:bg-surface-panel border border-gray-200 dark:border-surface-border shadow-2xl overflow-hidden flex flex-col max-h-[68vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-gray-200 dark:border-surface-border flex items-center gap-2.5">
          <Search className="w-4 h-4 text-gray-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) =>
                  filtered.length ? (c + 1) % filtered.length : 0,
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) =>
                  filtered.length
                    ? (c - 1 + filtered.length) % filtered.length
                    : 0,
                );
              } else if (e.key === 'Enter' && filtered[cursor]) {
                e.preventDefault();
                execute(filtered[cursor]);
              }
            }}
            placeholder={t(locale, 'cmdPlaceholder')}
            className="flex-1 min-w-0 bg-transparent text-xs text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 text-gray-500">
            ESC
          </kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-400">
              {t(locale, 'cmdEmpty')}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === cursor;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => execute(item)}
                  className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-xs transition ${
                    active
                      ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900'
                      : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? '' : 'text-gray-400'
                      }`}
                    />
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                  {item.hint && (
                    <span
                      className={`text-[10px] font-mono shrink-0 ${
                        active ? 'opacity-75' : 'text-gray-400'
                      }`}
                    >
                      {item.hint}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
