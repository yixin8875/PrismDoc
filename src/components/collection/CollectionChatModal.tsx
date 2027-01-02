import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crosshair,
  GitCompare,
  Loader2,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { useAppStore } from '@/store/useAppStore';
import type { ChatMessage, CollectionCitation } from '@/types/types';

interface CollectionUiEntry extends ChatMessage {
  id: string;
  model?: string;
  citations?: CollectionCitation[];
  truncated?: boolean;
}

const COMPARE_PRESETS = [
  {
    label: '横向对比核心方法与结论',
    prompt:
      '请以 Markdown 对比表格横向比较所选文档的核心研究问题、方法架构、关键结论与各自优势，并在每处论断后标明 [D序号 · P页码 · #区块ID]。',
  },
  {
    label: '汇总实验指标与数据差异',
    prompt:
      '请汇总所有选中文档中的关键数值指标、实验成绩或财务数据，分析它们之间的差异，并逐条标注 [D序号 · P页码 · #区块ID]。',
  },
  {
    label: '提炼共识与关键分歧',
    prompt:
      '请归纳这些文档达成的共同结论与存在的关键分歧点或互补关系，并给出 [D序号 · P页码 · #区块ID] 原文出处。',
  },
];

export function CollectionChatModal() {
  const isOpen = useAppStore((s) => s.isCollectionChatOpen);
  const setOpen = useAppStore((s) => s.setCollectionChatOpen);
  const initialTaskIds = useAppStore((s) => s.collectionChatTaskIds);
  const tasks = useAppStore((s) => s.tasks);
  const apiClient = useAppStore((s) => s.apiClient);
  const config = useAppStore((s) => s.config);
  const jumpToSearchHit = useAppStore((s) => s.jumpToSearchHit);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const showToast = useAppStore((s) => s.showToast);

  const completedTasks = tasks.filter((t) => t.status === 'completed');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [entries, setEntries] = useState<CollectionUiEntry[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds(
        initialTaskIds.length > 0
          ? initialTaskIds
          : completedTasks.slice(0, 5).map((t) => t.id),
      );
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialTaskIds]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  if (!isOpen) return null;

  const toggleDoc = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || !apiClient || loading) return;
    if (selectedIds.length === 0) {
      setError('请先在上方勾选至少 1 篇已解析完成的文档');
      return;
    }

    const userEntry: CollectionUiEntry = {
      id: `cu_${Date.now()}`,
      role: 'user',
      content: clean,
    };
    const nextHistory = [...entries, userEntry];
    setEntries(nextHistory);
    setInput('');
    setLoading(true);
    setError(null);

    try {
      const payload: ChatMessage[] = nextHistory.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const res = await apiClient.chatWithCollection(selectedIds, payload);
      setEntries((prev) => [
        ...prev,
        {
          id: `ca_${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          model: res.model,
          citations: res.citations,
          truncated: res.truncated,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleJumpCitation = async (c: CollectionCitation) => {
    setOpen(false);
    await jumpToSearchHit({
      taskId: c.taskId,
      fileName: c.fileName,
      blockId: c.blockId,
      pageIndex: c.pageIndex,
      blockType: c.blockType,
      snippet: c.snippet,
    });
    showToast(`已跨文档定位：${c.fileName} · 第 ${c.pageIndex} 页`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-[820px] h-[min(660px,88vh)] rounded-2xl bg-white dark:bg-surface-panel border border-gray-200 dark:border-surface-border shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-gray-200 dark:border-surface-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 flex items-center justify-center shadow-sm">
              <GitCompare className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                多文档对比伴读（Chat with Collection）
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                结合混合语义召回横向对比多篇文档，点击引用胶囊可跨文档直达原图 PDF 红框
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {entries.length > 0 && (
              <button
                type="button"
                onClick={() => setEntries([])}
                className="px-2 py-1 rounded-lg text-[11px] text-gray-400 hover:text-rose-500 hover:bg-rose-500/10 flex items-center gap-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>清空</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Document selector strip */}
        <div className="px-5 py-2.5 border-b border-gray-200 dark:border-surface-border bg-gray-50/80 dark:bg-black/20 space-y-2 shrink-0">
          <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400">
            <span>
              参与对比的文档（已选 <strong>{selectedIds.length}</strong> /{' '}
              {completedTasks.length}）
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setSettingsOpen(true);
              }}
              className="text-brand-500 hover:underline flex items-center gap-1"
            >
              <Settings className="w-3 h-3" />
              <span>{config?.aiModel || 'gpt-4o-mini'}</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
            {completedTasks.map((t) => {
              const active = selectedIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggleDoc(t.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition truncate max-w-[220px] ${
                    active
                      ? 'bg-brand-500/15 border-brand-500/50 text-brand-700 dark:text-brand-300'
                      : 'bg-white dark:bg-surface-elevated border-gray-200 dark:border-surface-border text-gray-500 dark:text-gray-400 hover:border-gray-300'
                  }`}
                  title={t.fileName}
                >
                  {active ? '✓ ' : '+ '}
                  {t.fileName}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick compare presets */}
        <div className="px-5 py-2 border-b border-gray-100 dark:border-surface-border flex flex-wrap items-center gap-1.5 shrink-0">
          {COMPARE_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              disabled={loading || selectedIds.length === 0}
              onClick={() => void sendMessage(p.prompt)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-surface-border bg-gray-50 dark:bg-surface-elevated hover:border-brand-500/60 text-[11px] font-medium text-gray-700 dark:text-gray-200 disabled:opacity-45 transition"
            >
              <Sparkles className="w-3 h-3 text-brand-500" />
              <span>{p.label}</span>
            </button>
          ))}
        </div>

        {/* Chat feed */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {entries.length === 0 && !loading && (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center text-gray-400 px-6">
              <GitCompare className="w-8 h-8 mb-2 opacity-40" />
              <p className="text-xs font-medium text-gray-600 dark:text-gray-300">
                选择 2 篇及以上文档，开始跨文档横向对比研究
              </p>
              <p className="text-[11px] mt-1 max-w-md">
                若已在「设置 → AI 与双语伴读」开启语义向量索引，系统会自动召回最相关的跨文档片段作为上下文。
              </p>
            </div>
          )}

          {entries.map((entry) =>
            entry.role === 'user' ? (
              <div key={entry.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-gray-900 dark:bg-white text-white dark:text-gray-900 px-3.5 py-2 text-xs leading-5">
                  {entry.content}
                </div>
              </div>
            ) : (
              <div
                key={entry.id}
                className="rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/60 dark:bg-white/[0.025] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between border-b border-gray-200/70 dark:border-surface-border pb-1.5 text-[11px]">
                  <span className="font-mono px-1.5 py-0.5 rounded bg-brand-500/10 text-brand-600 dark:text-brand-400">
                    {entry.model || config?.aiModel || 'AI'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(entry.content);
                      setCopiedId(entry.id);
                      showToast('已复制多文档对比结果');
                      window.setTimeout(() => setCopiedId(null), 1500);
                    }}
                    className="flex items-center gap-1 text-gray-500 hover:text-brand-500"
                  >
                    {copiedId === entry.id ? (
                      <Check className="w-3 h-3 text-emerald-500" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedId === entry.id ? '已复制' : '复制'}</span>
                  </button>
                </div>

                <div className="mineru-markdown text-[13px] leading-6 text-gray-800 dark:text-gray-100 select-text">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkMath]}
                    rehypePlugins={[
                      rehypeRaw,
                      [rehypeKatex, { strict: false, throwOnError: false }],
                    ]}
                    components={{
                      table: ({ children }) => (
                        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-surface-border my-2">
                          <table className="w-full text-xs text-left border-collapse">
                            {children}
                          </table>
                        </div>
                      ),
                      th: ({ children, ...props }) => (
                        <th
                          {...props}
                          className="px-2.5 py-1.5 font-semibold border-b border-gray-200 dark:border-surface-border bg-gray-100/70 dark:bg-white/5"
                        >
                          {children}
                        </th>
                      ),
                      td: ({ children, ...props }) => (
                        <td
                          {...props}
                          className="px-2.5 py-1.5 border-t border-gray-200 dark:border-surface-border"
                        >
                          {children}
                        </td>
                      ),
                    }}
                  >
                    {entry.content}
                  </ReactMarkdown>
                </div>

                {entry.citations && entry.citations.length > 0 && (
                  <div className="pt-2 border-t border-gray-200/70 dark:border-surface-border space-y-1.5">
                    <div className="text-[10.5px] font-semibold text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Crosshair className="w-3 h-3 text-brand-500" />
                      <span>跨文档出处溯源（点击直接切换文档并高亮原图红框）</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {entry.citations.map((c) => (
                        <button
                          key={`${entry.id}-${c.taskId}-${c.blockId}`}
                          type="button"
                          onClick={() => void handleJumpCitation(c)}
                          title={`${c.fileName} (P${c.pageIndex}): ${c.snippet}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-brand-500/10 hover:bg-brand-500 hover:text-white text-brand-600 dark:text-brand-400 border border-brand-500/25 transition max-w-full"
                        >
                          <span className="font-mono shrink-0">
                            {c.docRef} · P{c.pageIndex}
                          </span>
                          <span className="truncate max-w-[180px] opacity-85">
                            {c.fileName}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ),
          )}

          {loading && (
            <div className="p-3.5 rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/50 dark:bg-white/[0.02] flex items-center gap-2 text-xs text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin text-brand-500 shrink-0" />
              <span>正在跨文档检索与横向对比推理...</span>
            </div>
          )}

          {error && !loading && (
            <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-500">
              {error}
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Input bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="px-5 py-3 border-t border-gray-200 dark:border-surface-border bg-gray-50/70 dark:bg-black/20 flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="输入跨文档对比问题（如：这几份报告对 2026 年营收预测有哪些差异？）..."
            className="flex-1 min-w-0 rounded-xl bg-white dark:bg-surface-elevated border border-gray-200 dark:border-surface-border px-3 py-2 text-xs text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:border-brand-500"
          />
          <button
            type="submit"
            disabled={loading || !input.trim() || selectedIds.length === 0}
            className="px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>发送</span>
          </button>
        </form>
      </div>
    </div>
  );
}
