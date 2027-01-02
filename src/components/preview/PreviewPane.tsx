import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  BookOpen,
  Braces,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  FileCode,
  FileSearch,
  FileText,
  FolderArchive,
  FolderOpen,
  Globe,
  Languages,
  Loader2,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { ExportFormat } from '@/services/api';
import { openInFileManager } from '@/services/tauri';
import { type PreviewTab, useAppStore } from '@/store/useAppStore';
import type { PublishTarget } from '@/types/types';
import { AiAssistantView } from './AiAssistantView';
import { BlockRenderer } from './BlockRenderer';
import { CodeView } from './CodeView';
import { JsonView } from './JsonView';

const TABS: { key: PreviewTab; label: string; shortLabel: string }[] = [
  { key: 'rendered', label: '渲染预览', shortLabel: '渲染' },
  { key: 'markdown', label: '源码 MD', shortLabel: 'MD' },
  { key: 'json', label: '结构化 JSON', shortLabel: 'JSON' },
  { key: 'ai', label: 'AI 洞察', shortLabel: 'AI' },
];

export function PreviewPane() {
  const {
    tasks,
    activeTaskId,
    documents,
    apiClient,
    loadingResultTaskId,
    previewTab,
    setPreviewTab,
    currentPage,
    rightPaneWidthPercent,
    activeBlockId,
    selectionSource,
    selectionNonce,
    selectBlockFromPreview,
    bilingualMode,
    setBilingualMode,
    bilingualTargetLang,
    setBilingualTargetLang,
    translatingTaskId,
    translateDocumentBlocks,
    showToast,
  } = useAppStore();

  const [exportOpen, setExportOpen] = useState(false);
  const [publishingTarget, setPublishingTarget] = useState<PublishTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCursor, setSearchCursor] = useState(0);

  const menuRef = useRef<HTMLDivElement>(null);
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeTask = tasks.find((t) => t.id === activeTaskId);
  const activeDoc = activeTaskId ? documents[activeTaskId] : undefined;
  const blocks = activeDoc?.blocks ?? [];
  const isLoading = activeTaskId !== null && loadingResultTaskId === activeTaskId;
  const isTranslating =
    activeTaskId !== null && translatingTaskId === activeTaskId;

  const bilingualStats = useMemo(() => {
    let translatable = 0;
    let translated = 0;
    for (const b of blocks) {
      if (b.type === 'formula') continue;
      if (!b.content.trim()) continue;
      translatable += 1;
      if (b.translatedContent?.trim()) translated += 1;
    }
    return { translatable, translated };
  }, [blocks]);

  // Virtualizer for smooth rendering of 500+ block long documents
  const virtualizer = useVirtualizer({
    count: previewTab === 'rendered' ? blocks.length : 0,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: (index) => {
      const b = blocks[index];
      if (!b) return 96;
      if (b.type === 'figure') return 260;
      if (b.type === 'table') return 180;
      if (b.type === 'formula') return 110;
      return 88;
    },
    overscan: 6,
  });

  // Search matches across all blocks
  const matchedIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as number[];
    const res: number[] = [];
    for (let i = 0; i < blocks.length; i += 1) {
      const b = blocks[i];
      const hay = `${b.content} ${b.rawLatex ?? ''} ${b.rawHtml ?? ''}`.toLowerCase();
      if (hay.includes(q)) {
        res.push(i);
      }
    }
    return res;
  }, [blocks, searchQuery]);

  const matchedIndexSet = useMemo(() => new Set(matchedIndices), [matchedIndices]);

  // Global Ctrl+F shortcut to open search bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setPreviewTab('rendered');
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setPreviewTab]);

  // Reset search cursor when query or task changes
  useEffect(() => {
    setSearchCursor(0);
  }, [searchQuery, activeTaskId]);

  const jumpToSearchMatch = (nextCursor: number) => {
    if (matchedIndices.length === 0) return;
    const normalized =
      ((nextCursor % matchedIndices.length) + matchedIndices.length) %
      matchedIndices.length;
    setSearchCursor(normalized);
    const blockIdx = matchedIndices[normalized];
    const targetBlock = blocks[blockIdx];
    if (!targetBlock) return;
    if (previewTab !== 'rendered') {
      setPreviewTab('rendered');
    }
    virtualizer.scrollToIndex(blockIdx, { align: 'center', behavior: 'smooth' });
    selectBlockFromPreview(targetBlock);
  };

  useEffect(() => {
    if (!exportOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [exportOpen]);

  // Center -> Right virtualized smooth scroll sync
  useEffect(() => {
    if (
      selectionSource !== 'canvas' ||
      !activeBlockId ||
      previewTab !== 'rendered'
    ) {
      return;
    }
    const idx = blocks.findIndex((b) => b.id === activeBlockId);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: 'center', behavior: 'smooth' });
    }
  }, [activeBlockId, selectionSource, selectionNonce, previewTab, blocks, virtualizer]);

  const handleCopyAll = async () => {
    if (!activeDoc) return;
    const content =
      previewTab === 'json'
        ? JSON.stringify(activeDoc.rawJson, null, 2)
        : activeDoc.fullMarkdown;
    await navigator.clipboard.writeText(content);
    showToast(
      previewTab === 'json' ? '已复制结构化 JSON' : '已复制全部解析内容',
    );
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExport = async (format: ExportFormat) => {
    setExportOpen(false);
    if (!activeTask || !activeDoc || !apiClient) {
      showToast('请先选择一个已解析完成的文档');
      return;
    }
    const stem = activeTask.fileName.replace(/\.[^.]+$/, '');
    try {
      const blob = await apiClient.downloadExport(activeTask.id, format);
      const filename =
        format === 'md'
          ? `${stem}.md`
          : format === 'md_embedded'
            ? `${stem}_self_contained.md`
            : format === 'bilingual_md'
              ? `${stem}_bilingual.md`
              : format === 'bilingual_html'
                ? `${stem}_bilingual.html`
                : format === 'docx'
                  ? `${stem}.docx`
                  : format === 'rag_jsonl'
                    ? `${stem}_rag.jsonl`
                    : format === 'json'
                      ? `${stem}.json`
                      : `${stem}_prismdoc.zip`;
      triggerBlobDownload(blob, filename);
      showToast(`已导出 ${filename}`);
    } catch (err) {
      showToast(
        `导出失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handlePublish = async (target: PublishTarget) => {
    setExportOpen(false);
    if (!activeTask || !activeDoc || !apiClient) {
      showToast('请先选择一个已解析完成的文档');
      return;
    }
    const cfg = useAppStore.getState().config;
    setPublishingTarget(target);
    try {
      const res = await apiClient.publishTask(activeTask.id, {
        target,
        includeBilingual: true,
        uploadImages: Boolean(cfg?.imageHostEnabled),
      });
      showToast(
        res.uploadedImages > 0
          ? `${res.message}（已上传 ${res.uploadedImages} 张图床图片）`
          : res.message,
      );
    } catch (err) {
      showToast(
        `推送失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setPublishingTarget(null);
    }
  };

  const handleOpenOutputDir = async () => {
    setExportOpen(false);
    if (!activeTask?.outputDir) {
      showToast('当前任务暂无输出目录');
      return;
    }
    try {
      await openInFileManager(activeTask.outputDir);
    } catch (err) {
      showToast(
        `打开目录失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const currentMatchedBlockIdx =
    matchedIndices.length > 0 ? matchedIndices[searchCursor] : -1;

  return (
    <section
      className="flex flex-col min-w-[280px] max-w-[600px] bg-white dark:bg-surface-panel"
      style={{ flex: `0 1 ${rightPaneWidthPercent}%` }}
    >
      {/* Top Tabs + Search, Copy & Export actions */}
      <div className="preview-pane-container h-11 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-gray-200 dark:border-surface-border min-w-0">
        <div className="flex items-center gap-0.5 bg-gray-100 dark:bg-white/5 p-0.5 rounded-lg border border-gray-200/60 dark:border-surface-border min-w-0">
          {TABS.map((t) => {
            const active = previewTab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setPreviewTab(t.key)}
                className={`px-2 py-1 rounded-md text-xs font-medium whitespace-nowrap transition ${
                  active
                    ? 'bg-white dark:bg-surface-elevated text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <span className="preview-tab-long">{t.label}</span>
                <span className="preview-tab-short">{t.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              const next = !bilingualMode;
              setBilingualMode(next);
              if (next && previewTab !== 'rendered') {
                setPreviewTab('rendered');
              }
            }}
            disabled={!activeDoc}
            className={`p-1.5 rounded-lg text-xs border transition disabled:opacity-40 ${
              bilingualMode
                ? 'bg-brand-500/15 border-brand-500/40 text-brand-600 dark:text-brand-400'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 border-gray-200 dark:border-surface-border'
            }`}
            title="Block 级双语对照翻译（保留原图 BBox 联动）"
          >
            <Languages className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => {
              const next = !searchOpen;
              setSearchOpen(next);
              if (next) {
                setPreviewTab('rendered');
                requestAnimationFrame(() => searchInputRef.current?.focus());
              }
            }}
            disabled={!activeDoc}
            className={`p-1.5 rounded-lg text-xs border transition disabled:opacity-40 ${
              searchOpen
                ? 'bg-brand-500/15 border-brand-500/40 text-brand-600 dark:text-brand-400'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 border-gray-200 dark:border-surface-border'
            }`}
            title="全文搜索 (Ctrl+F)"
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => void handleCopyAll()}
            disabled={!activeDoc}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 border border-gray-200 dark:border-surface-border disabled:opacity-40 transition"
            title="复制当前视图全文"
          >
            <Copy className="w-3.5 h-3.5 shrink-0" />
            <span className="preview-action-label">复制</span>
          </button>

          <div ref={menuRef} className="relative">
            <button
              onClick={() => setExportOpen((o) => !o)}
              disabled={!activeDoc}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-brand-500 hover:bg-brand-600 disabled:opacity-45 disabled:cursor-not-allowed text-white shadow-sm transition"
              title="导出解析结果"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="preview-action-label">导出</span>
              <ChevronDown className="w-3 h-3 opacity-80 shrink-0" />
            </button>

            {exportOpen && activeDoc && (
              <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border shadow-xl py-1.5 z-40 max-h-[75vh] overflow-y-auto">
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  导出文档
                </div>
                <button
                  onClick={() => void handleExport('md')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <FileText className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                  <span>导出 Markdown (.md)</span>
                </button>
                <button
                  onClick={() => void handleExport('md_embedded')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <FileCode className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>单文件自包含 MD (内联图片)</span>
                </button>
                <button
                  onClick={() => void handleExport('bilingual_md')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <Languages className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span>导出双语对照 MD (.md)</span>
                </button>
                <button
                  onClick={() => void handleExport('bilingual_html')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <Globe className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                  <span>导出双语网页 (.html)</span>
                </button>
                <button
                  onClick={() => void handleExport('docx')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <BookOpen className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span>导出 Word 文档 (.docx)</span>
                </button>
                <button
                  onClick={() => void handleExport('rag_jsonl')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>导出 RAG 切片 (.jsonl)</span>
                </button>
                <button
                  onClick={() => void handleExport('json')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <Braces className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>导出结构化 JSON</span>
                </button>
                <button
                  onClick={() => void handleExport('zip')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <FolderArchive className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                  <span>打包图片与 MD (.zip)</span>
                </button>

                <div className="my-1 border-t border-gray-100 dark:border-surface-border" />
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  直推笔记与知识库
                </div>
                <button
                  disabled={publishingTarget !== null}
                  onClick={() => void handlePublish('obsidian')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-50 flex items-center gap-2 transition"
                >
                  <Send className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>写入 Obsidian Vault</span>
                </button>
                <button
                  disabled={publishingTarget !== null}
                  onClick={() => void handlePublish('notion')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-50 flex items-center gap-2 transition"
                >
                  <Send className="w-3.5 h-3.5 text-gray-500 dark:text-gray-300 shrink-0" />
                  <span>发布至 Notion 页面</span>
                </button>
                <button
                  disabled={publishingTarget !== null}
                  onClick={() => void handlePublish('feishu')}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-50 flex items-center gap-2 transition"
                >
                  <Send className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>推送至飞书群机器人</span>
                </button>

                <div className="my-1 border-t border-gray-100 dark:border-surface-border" />
                <button
                  onClick={() => void handleOpenOutputDir()}
                  className="w-full px-3 py-1.5 text-left text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-2 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  <span>打开输出目录</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bilingual Block Translation Control Bar (preserves original BBox sync) */}
      {bilingualMode && previewTab === 'rendered' && activeDoc && (
        <div className="px-3 py-2 border-b border-gray-200 dark:border-surface-border bg-brand-500/[0.06] flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 font-semibold text-brand-600 dark:text-brand-400 shrink-0">
              <Languages className="w-3.5 h-3.5" />
              <span>双语对照</span>
            </span>
            <select
              value={bilingualTargetLang}
              disabled={isTranslating}
              onChange={(e) =>
                setBilingualTargetLang(e.target.value as 'zh' | 'en')
              }
              className="rounded-md bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-1.5 py-0.5 text-[11px] text-gray-700 dark:text-gray-200"
            >
              <option value="zh">译为中文</option>
              <option value="en">译为 English</option>
            </select>
            <span className="text-gray-500 dark:text-gray-400 font-mono tabular-nums shrink-0">
              已译 {bilingualStats.translated}/{bilingualStats.translatable}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isTranslating}
              onClick={() =>
                void translateDocumentBlocks(activeDoc.taskId, {
                  pageIndex: currentPage,
                })
              }
              className="px-2 py-1 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white font-medium flex items-center gap-1 transition"
              title={`仅翻译当前第 ${currentPage} 页（速度快）`}
            >
              {isTranslating ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>翻译当前页 P{currentPage}</span>
            </button>
            <button
              type="button"
              disabled={isTranslating}
              onClick={() => void translateDocumentBlocks(activeDoc.taskId)}
              className="px-2 py-1 rounded-md border border-brand-500/40 text-brand-600 dark:text-brand-400 hover:bg-brand-500/10 disabled:opacity-50 font-medium transition"
              title="批量翻译全文所有尚未翻译的区块"
            >
              翻译全文
            </button>
            <button
              type="button"
              onClick={() => setBilingualMode(false)}
              className="p-1 rounded hover:bg-gray-200/70 dark:hover:bg-white/10 text-gray-400 hover:text-gray-700 dark:hover:text-white transition"
              title="退出双语对照"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Ctrl+F Search Bar */}
      {searchOpen && activeDoc && (
        <div className="px-3 py-2 border-b border-gray-200 dark:border-surface-border bg-gray-50/80 dark:bg-black/20 flex items-center gap-2 shrink-0">
          <Search className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                jumpToSearchMatch(e.shiftKey ? searchCursor - 1 : searchCursor + 1);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSearchOpen(false);
              }
            }}
            placeholder="搜索全文并定位原图 BBox..."
            className="flex-1 min-w-0 bg-transparent text-xs text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none"
          />
          {searchQuery.trim() && (
            <span className="text-[11px] font-mono text-gray-500 dark:text-gray-400 shrink-0">
              {matchedIndices.length > 0
                ? `${searchCursor + 1} / ${matchedIndices.length}`
                : '0 / 0'}
            </span>
          )}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={matchedIndices.length === 0}
              onClick={() => jumpToSearchMatch(searchCursor - 1)}
              className="p-1 rounded hover:bg-gray-200 dark:hover:bg-white/10 disabled:opacity-30 text-gray-500 dark:text-gray-400"
              title="上一处 (Shift+Enter)"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={matchedIndices.length === 0}
              onClick={() => jumpToSearchMatch(searchCursor + 1)}
              className="p-1 rounded hover:bg-gray-200 dark:hover:bg-white/10 disabled:opacity-30 text-gray-500 dark:text-gray-400"
              title="下一处 (Enter)"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery('');
              }}
              className="p-1 rounded hover:bg-gray-200 dark:hover:bg-white/10 text-gray-400 hover:text-gray-700 dark:hover:text-white"
              title="关闭搜索 (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Result content viewport */}
      <div
        ref={scrollParentRef}
        className="flex-1 overflow-y-auto p-4 sm:p-5 selectable"
      >
        {isLoading ? (
          <div className="h-full flex flex-col items-center justify-center text-gray-400 dark:text-gray-500 gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
            <span className="text-xs">加载解析结果...</span>
          </div>
        ) : !activeDoc ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-gray-400 dark:text-gray-500 px-6">
            <FileSearch className="w-8 h-8 mb-2 opacity-50" />
            <p className="text-xs">解析完成后将在此展示结构化 Markdown 与 JSON</p>
          </div>
        ) : previewTab === 'markdown' ? (
          <CodeView markdown={activeDoc.fullMarkdown} />
        ) : previewTab === 'json' ? (
          <JsonView data={activeDoc.rawJson} />
        ) : previewTab === 'ai' ? (
          <AiAssistantView taskId={activeDoc.taskId} />
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((vItem) => {
              const block = blocks[vItem.index];
              if (!block) return null;
              return (
                <div
                  key={block.id}
                  data-index={vItem.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vItem.start}px)`,
                    paddingBottom: '12px',
                  }}
                >
                  <BlockRenderer
                    taskId={activeDoc.taskId}
                    block={block}
                    isSearchMatch={matchedIndexSet.has(vItem.index)}
                    isCurrentSearchMatch={vItem.index === currentMatchedBlockIdx}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
