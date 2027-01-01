import { useMemo, useState } from 'react';
import { Check, Copy, Languages, Loader2, Pencil, Save, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { useAppStore } from '@/store/useAppStore';
import type { BlockType, ParsedBlock } from '@/types/types';

const BLOCK_LABELS: Record<BlockType, string> = {
  title: 'Title',
  text: 'Text',
  formula: 'Formula',
  table: 'Table',
  figure: 'Figure',
};

interface BlockRendererProps {
  taskId: string;
  block: ParsedBlock;
  isSearchMatch?: boolean;
  isCurrentSearchMatch?: boolean;
}

export function BlockRenderer({
  taskId,
  block,
  isSearchMatch = false,
  isCurrentSearchMatch = false,
}: BlockRendererProps) {
  const activeBlockId = useAppStore((s) => s.activeBlockId);
  const hoveredBlockId = useAppStore((s) => s.hoveredBlockId);
  const selectBlockFromPreview = useAppStore((s) => s.selectBlockFromPreview);
  const setHoveredBlockId = useAppStore((s) => s.setHoveredBlockId);
  const updateBlockContent = useAppStore((s) => s.updateBlockContent);
  const bilingualMode = useAppStore((s) => s.bilingualMode);
  const translatingTaskId = useAppStore((s) => s.translatingTaskId);
  const translateDocumentBlocks = useAppStore((s) => s.translateDocumentBlocks);
  const apiClient = useAppStore((s) => s.apiClient);
  const showToast = useAppStore((s) => s.showToast);

  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(block.content);
  const [saving, setSaving] = useState(false);
  const [translatingSelf, setTranslatingSelf] = useState(false);

  const isActive = activeBlockId === block.id;
  const isHovered = hoveredBlockId === block.id;
  const isTranslatable = block.type !== 'formula' && Boolean(block.content.trim());

  const markdownSource = useMemo(() => {
    if (block.type === 'formula') {
      const trimmed = block.content.trim();
      if (trimmed.startsWith('$$') && trimmed.endsWith('$$')) {
        return trimmed;
      }
      const latex = (block.rawLatex || trimmed)
        .replace(/^\$\$|\$\$$/g, '')
        .trim();
      return `$$\n${latex}\n$$`;
    }
    if (block.type === 'table' && block.rawHtml) {
      return block.rawHtml;
    }
    return block.content;
  }, [block]);

  const resolveImageSrc = (src?: string): string | undefined => {
    if (!src) return undefined;
    if (/^(https?:|data:|blob:)/i.test(src)) return src;
    if (!apiClient) return src;
    if (src.startsWith('/api/')) {
      return apiClient.resolveAssetUrl(src);
    }
    const cleanRel = src.replace(/^\.?\//, '');
    return apiClient.resolveAssetUrl(
      `/api/tasks/${encodeURIComponent(taskId)}/assets/${cleanRel}`,
    );
  };

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const cleanPayload =
      block.type === 'formula'
        ? block.rawLatex || block.content.replace(/^\$\$|\$\$$/g, '').trim()
        : block.type === 'table'
          ? block.rawHtml || block.content
          : block.content;

    await navigator.clipboard.writeText(cleanPayload);
    setCopied(true);
    showToast(`已复制 ${BLOCK_LABELS[block.type]} 区块`);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const startEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    const initial =
      block.type === 'formula'
        ? block.rawLatex || block.content.replace(/^\$\$|\$\$$/g, '').trim()
        : block.type === 'table'
          ? block.rawHtml || block.content
          : block.content;
    setDraft(initial);
    setEditing(true);
  };

  const handleTranslateBlock = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isTranslatable || translatingTaskId) return;
    setTranslatingSelf(true);
    try {
      await translateDocumentBlocks(taskId, {
        blockIds: [block.id],
        overwrite: Boolean(block.translatedContent),
      });
    } finally {
      setTranslatingSelf(false);
    }
  };

  const handleSaveEdit = async () => {
    setSaving(true);
    try {
      await updateBlockContent(taskId, block.id, draft);
      setEditing(false);
    } catch (err) {
      showToast(
        `保存失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const resolvedFallbackImg =
    block.type === 'figure' &&
    block.imageUrl &&
    !block.content.includes('![')
      ? resolveImageSrc(block.imageUrl)
      : undefined;

  return (
    <div
      id={`block-card-${block.id}`}
      data-id={block.id}
      onMouseEnter={() => setHoveredBlockId(block.id)}
      onMouseLeave={() => setHoveredBlockId(null)}
      onClick={() => {
        if (!editing) selectBlockFromPreview(block);
      }}
      onDoubleClick={(e) => {
        if (!editing) startEdit(e);
      }}
      className={`result-block type-${block.type} group relative rounded-xl p-3.5 cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.03] ${
        isActive
          ? 'is-active'
          : isCurrentSearchMatch
            ? 'ring-2 ring-amber-400 bg-amber-500/10'
            : isSearchMatch
              ? 'ring-1 ring-amber-400/50 bg-amber-500/[0.05]'
              : isHovered
                ? 'is-hovered'
                : ''
      }`}
    >
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-sans font-semibold uppercase tracking-wide tabular-nums px-2 py-0.5 rounded-md bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">
            {BLOCK_LABELS[block.type]} · P{block.pageIndex}
          </span>
          {isSearchMatch && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400">
              {isCurrentSearchMatch ? '当前匹配' : '命中搜索'}
            </span>
          )}
        </div>

        {!editing && (
          <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition">
            {isTranslatable && (
              <button
                type="button"
                disabled={Boolean(translatingTaskId)}
                onClick={(e) => void handleTranslateBlock(e)}
                className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-gray-500 hover:text-brand-600 dark:text-gray-400 dark:hover:text-brand-400 bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border shadow-sm disabled:opacity-40 transition"
                title={block.translatedContent ? '重新翻译此区块' : '双语翻译此区块'}
              >
                {translatingSelf ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Languages className="w-3 h-3" />
                )}
                <span>{block.translatedContent ? '重译' : '译'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={startEdit}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border shadow-sm transition"
              title="编辑此区块（也可双击区块）"
            >
              <Pencil className="w-3 h-3" />
              <span>编辑</span>
            </button>
            <button
              type="button"
              onClick={(e) => void handleCopy(e)}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border shadow-sm transition"
              title="复制此区块"
            >
              {copied ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copied ? '已复制' : '复制'}</span>
            </button>
          </div>
        )}
      </div>

      {editing ? (
        <div
          className="space-y-2"
          onClick={(e) => e.stopPropagation()}
        >
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSaveEdit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setEditing(false);
              }
            }}
            rows={Math.max(3, Math.min(12, draft.split('\n').length + 1))}
            autoFocus
            className="w-full rounded-lg bg-white dark:bg-black/35 border border-brand-500 px-3 py-2 font-mono text-xs leading-5 text-gray-900 dark:text-gray-100 focus:outline-none resize-y"
          />
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-gray-400">
              Ctrl + Enter 保存 · Esc 取消
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-2.5 py-1 rounded-md border border-gray-200 dark:border-surface-border text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 flex items-center gap-1 transition"
              >
                <X className="w-3 h-3" />
                <span>取消</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveEdit()}
                className="px-2.5 py-1 rounded-md bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white font-medium flex items-center gap-1 transition"
              >
                <Save className="w-3 h-3" />
                <span>{saving ? '保存中...' : '保存'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {resolvedFallbackImg && (
            <div className="mb-2">
              <img
                src={resolvedFallbackImg}
                alt="Extracted figure"
                loading="lazy"
                className="max-h-[340px] max-w-full w-auto rounded-lg border border-gray-200 dark:border-surface-border bg-white object-contain"
              />
            </div>
          )}

          <div
            className={`mineru-markdown text-[13.5px] leading-6 text-gray-800 dark:text-gray-100 ${
              block.type === 'formula'
                ? 'p-3.5 rounded-lg bg-gray-50 dark:bg-black/30 border border-gray-200/80 dark:border-surface-border text-violet-700 dark:text-violet-300 text-center overflow-x-auto'
                : ''
            }`}
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[
                rehypeRaw,
                [rehypeKatex, { strict: false, throwOnError: false }],
              ]}
              components={{
                h1: ({ children }) => (
                  <h1 className="text-[17px] font-bold text-gray-900 dark:text-white tracking-tight leading-snug mb-1">
                    {children}
                  </h1>
                ),
                h2: ({ children }) => (
                  <h2 className="text-[15.5px] font-bold text-gray-900 dark:text-white leading-snug mb-1">
                    {children}
                  </h2>
                ),
                h3: ({ children }) => (
                  <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white leading-snug mb-1">
                    {children}
                  </h3>
                ),
                p: ({ children }) => (
                  <p className="text-[13.5px] leading-6 text-gray-800 dark:text-gray-100 my-1 first:mt-0 last:mb-0">
                    {children}
                  </p>
                ),
                img: ({ src, alt }) => (
                  <img
                    src={resolveImageSrc(src)}
                    alt={alt || 'Extracted image'}
                    loading="lazy"
                    className="max-h-[340px] max-w-full w-auto rounded-lg border border-gray-200 dark:border-surface-border bg-white object-contain my-1.5"
                  />
                ),
                table: ({ children }) => (
                  <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-surface-border my-1">
                    <table className="w-full text-xs text-left border-collapse">
                      {children}
                    </table>
                  </div>
                ),
                thead: ({ children }) => (
                  <thead className="bg-gray-50 dark:bg-white/5 text-gray-600 dark:text-gray-300">
                    {children}
                  </thead>
                ),
                th: ({ children, ...props }) => (
                  <th
                    {...props}
                    className="px-3 py-2 font-semibold border-b border-gray-200 dark:border-surface-border"
                  >
                    {children}
                  </th>
                ),
                td: ({ children, ...props }) => (
                  <td
                    {...props}
                    className="px-3 py-2 border-t border-gray-200 dark:border-surface-border text-gray-700 dark:text-gray-300"
                  >
                    {children}
                  </td>
                ),
                code: ({ children, className }) => (
                  <code
                    className={`font-mono text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-white/10 ${className ?? ''}`}
                  >
                    {children}
                  </code>
                ),
                pre: ({ children }) => (
                  <pre className="font-mono text-xs p-3 rounded-lg bg-gray-50 dark:bg-black/30 border border-gray-200 dark:border-surface-border overflow-x-auto my-1.5">
                    {children}
                  </pre>
                ),
              }}
            >
              {markdownSource}
            </ReactMarkdown>
          </div>

          {bilingualMode && block.translatedContent && (
            <div className="mt-2.5 pl-3 pr-2.5 py-2 rounded-r-lg border-l-2 border-brand-500/75 bg-brand-500/[0.045] dark:bg-brand-500/[0.08]">
              <div className="flex items-center gap-1.5 mb-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                  双语译文 · BBox 同步
                </span>
              </div>
              <div className="mineru-markdown text-[13.5px] leading-6 text-gray-800 dark:text-gray-100">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[
                    rehypeRaw,
                    [rehypeKatex, { strict: false, throwOnError: false }],
                  ]}
                  components={{
                    h1: ({ children }) => (
                      <h1 className="text-[16.5px] font-bold text-gray-900 dark:text-white leading-snug mb-1">
                        {children}
                      </h1>
                    ),
                    h2: ({ children }) => (
                      <h2 className="text-[15px] font-bold text-gray-900 dark:text-white leading-snug mb-1">
                        {children}
                      </h2>
                    ),
                    h3: ({ children }) => (
                      <h3 className="text-[13.5px] font-semibold text-gray-900 dark:text-white leading-snug mb-1">
                        {children}
                      </h3>
                    ),
                    p: ({ children }) => (
                      <p className="text-[13.5px] leading-6 text-gray-800 dark:text-gray-100 my-1 first:mt-0 last:mb-0">
                        {children}
                      </p>
                    ),
                    table: ({ children }) => (
                      <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-surface-border my-1">
                        <table className="w-full text-xs text-left border-collapse">
                          {children}
                        </table>
                      </div>
                    ),
                    th: ({ children, ...props }) => (
                      <th
                        {...props}
                        className="px-2.5 py-1.5 font-semibold border-b border-gray-200 dark:border-surface-border bg-gray-50/70 dark:bg-white/5"
                      >
                        {children}
                      </th>
                    ),
                    td: ({ children, ...props }) => (
                      <td
                        {...props}
                        className="px-2.5 py-1.5 border-t border-gray-200 dark:border-surface-border text-gray-700 dark:text-gray-300"
                      >
                        {children}
                      </td>
                    ),
                  }}
                >
                  {block.translatedContent}
                </ReactMarkdown>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
