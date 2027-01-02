import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crosshair,
  FileJson2,
  Languages,
  Loader2,
  MessageSquare,
  Send,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { useAppStore } from '@/store/useAppStore';
import type { ChatCitation, ChatMessage } from '@/types/types';

interface AiAssistantViewProps {
  taskId: string;
}

interface UiChatEntry extends ChatMessage {
  id: string;
  model?: string;
  citations?: ChatCitation[];
  truncated?: boolean;
}

const QUICK_PROMPTS: {
  label: string;
  prompt: string;
  icon: typeof Sparkles;
}[] = [
  {
    label: '精读总结',
    prompt:
      '请为这份文档撰写一份结构化中文精读总结，涵盖核心结论、方法拆解与关键公式/数据，并在引用原文处标明 [P页码 · #区块ID]。',
    icon: Sparkles,
  },
  {
    label: '核心指标与表格',
    prompt:
      '请梳理文档中所有关键实验数据、表格结论或核心数值指标，逐条给出 [P页码 · #区块ID] 出处。',
    icon: FileJson2,
  },
  {
    label: '中英对照解读',
    prompt:
      '请用通俗中文解读文档的核心章节与专业术语，并在关键论断后标注 [P页码 · #区块ID] 方便对照原图。',
    icon: Languages,
  },
];

// Keep conversation history per task in memory across tab switches
const chatHistoryCache = new Map<string, UiChatEntry[]>();

export function AiAssistantView({ taskId }: AiAssistantViewProps) {
  const apiClient = useAppStore((s) => s.apiClient);
  const config = useAppStore((s) => s.config);
  const documents = useAppStore((s) => s.documents);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const selectBlockFromPreview = useAppStore((s) => s.selectBlockFromPreview);
  const setHoveredBlockId = useAppStore((s) => s.setHoveredBlockId);
  const showToast = useAppStore((s) => s.showToast);

  const [entries, setEntries] = useState<UiChatEntry[]>(
    () => chatHistoryCache.get(taskId) ?? [],
  );
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const activeDoc = documents[taskId];
  const templates = config?.aiTemplates ?? [];

  useEffect(() => {
    setEntries(chatHistoryCache.get(taskId) ?? []);
    setError(null);
  }, [taskId]);

  useEffect(() => {
    chatHistoryCache.set(taskId, entries);
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries, taskId]);

  const jumpToCitation = (citation: ChatCitation) => {
    const blk = activeDoc?.blocks.find((b) => b.id === citation.blockId);
    if (blk) {
      selectBlockFromPreview(blk);
      showToast(`已溯源定位至原图第 ${blk.pageIndex} 页`);
    } else {
      showToast(`未找到对应区块 #${citation.blockId}`);
    }
  };

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || !apiClient || loading) return;

    const userEntry: UiChatEntry = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: clean,
    };
    const nextHistory = [...entries, userEntry];
    setEntries(nextHistory);
    setInput('');
    setLoading(true);
    setError(null);

    try {
      const payloadMessages: ChatMessage[] = nextHistory.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const res = await apiClient.chatWithTask(taskId, payloadMessages);
      const assistantEntry: UiChatEntry = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        model: res.model,
        citations: res.citations,
        truncated: res.truncated,
      };
      setEntries((prev) => [...prev, assistantEntry]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (entry: UiChatEntry) => {
    await navigator.clipboard.writeText(entry.content);
    setCopiedId(entry.id);
    showToast('已复制 AI 回复');
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const handleClear = () => {
    setEntries([]);
    chatHistoryCache.delete(taskId);
    setError(null);
  };

  return (
    <div className="h-full flex flex-col gap-3">
      {/* Header bar: quick prompts + custom templates + clear + model */}
      <div className="space-y-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_PROMPTS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={loading}
                onClick={() => void sendMessage(item.prompt)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-surface-border bg-gray-50/80 dark:bg-surface-elevated/80 hover:border-brand-500/60 hover:bg-brand-500/[0.06] text-[11.5px] font-medium text-gray-800 dark:text-gray-200 disabled:opacity-50 transition"
              >
                <Icon className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={loading}
              onClick={() =>
                void sendMessage(
                  `${tpl.prompt}\n\n（请在引用文档原句或数据处标注 [P页码 · #区块ID]）`,
                )
              }
              title={tpl.description || tpl.name}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] hover:bg-emerald-500/15 text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300 disabled:opacity-50 transition"
            >
              <span>模板 · {tpl.name}</span>
            </button>
          ))}
          {entries.length > 0 && (
            <button
              type="button"
              disabled={loading}
              onClick={handleClear}
              className="ml-auto inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-gray-400 hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-40 transition"
              title="清空当前对话记录"
            >
              <Trash2 className="w-3 h-3" />
              <span>清空</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-gray-400 px-0.5">
          <span className="font-mono truncate">
            {config?.aiModel || 'gpt-4o-mini'} ·{' '}
            {config?.aiBaseUrl || 'https://api.openai.com/v1'}
          </span>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="text-brand-500 hover:underline flex items-center gap-1 shrink-0 ml-2"
          >
            <Settings className="w-3 h-3" />
            <span>配置模型</span>
          </button>
        </div>
      </div>

      {/* Chat message feed */}
      <div className="flex-1 overflow-y-auto space-y-3 pr-0.5 min-h-[200px]">
        {entries.length === 0 && !loading && (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6 py-8 rounded-xl border border-dashed border-gray-200 dark:border-surface-border text-gray-400 dark:text-gray-500">
            <MessageSquare className="w-7 h-7 mb-2 opacity-50" />
            <p className="text-xs font-medium text-gray-600 dark:text-gray-300">
              多轮 AI 伴读 · 原图 BBox 精准溯源
            </p>
            <p className="text-[11px] mt-1 leading-5 max-w-[300px]">
              点击上方快捷分析或自由提问；AI 回答中的每一处引用标签均可点击直接高亮原图红框。
            </p>
          </div>
        )}

        {entries.map((entry) =>
          entry.role === 'user' ? (
            <div key={entry.id} className="flex justify-end">
              <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-gray-900 dark:bg-white text-white dark:text-gray-900 px-3.5 py-2 text-xs leading-5 shadow-sm">
                {entry.content}
              </div>
            </div>
          ) : (
            <div
              key={entry.id}
              className="rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/60 dark:bg-white/[0.025] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between border-b border-gray-200/70 dark:border-surface-border pb-1.5">
                <div className="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                  <span className="font-mono px-1.5 py-0.5 rounded bg-brand-500/10 text-brand-600 dark:text-brand-400">
                    {entry.model || config?.aiModel || 'AI'}
                  </span>
                  {entry.truncated && (
                    <span className="text-amber-500">超长上下文已自动截断</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(entry)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded border border-gray-200 dark:border-surface-border text-[11px] text-gray-500 hover:text-brand-500 transition"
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
                    h1: ({ children }) => (
                      <h1 className="text-base font-bold text-gray-900 dark:text-white mt-2.5 mb-1 first:mt-0">
                        {children}
                      </h1>
                    ),
                    h2: ({ children }) => (
                      <h2 className="text-sm font-bold text-gray-900 dark:text-white mt-2.5 mb-1 first:mt-0">
                        {children}
                      </h2>
                    ),
                    h3: ({ children }) => (
                      <h3 className="text-[13px] font-semibold text-gray-900 dark:text-white mt-2 mb-1">
                        {children}
                      </h3>
                    ),
                    p: ({ children }) => <p className="my-1.5">{children}</p>,
                    ul: ({ children }) => (
                      <ul className="list-disc pl-5 my-1.5 space-y-1">
                        {children}
                      </ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="list-decimal pl-5 my-1.5 space-y-1">
                        {children}
                      </ol>
                    ),
                    pre: ({ children }) => (
                      <pre className="font-mono text-xs p-2.5 rounded-lg bg-gray-100 dark:bg-black/35 border border-gray-200 dark:border-surface-border overflow-x-auto my-2">
                        {children}
                      </pre>
                    ),
                    code: ({ children, className }) => (
                      <code
                        className={`font-mono text-xs px-1 py-0.5 rounded bg-gray-200/70 dark:bg-white/10 ${className ?? ''}`}
                      >
                        {children}
                      </code>
                    ),
                  }}
                >
                  {entry.content}
                </ReactMarkdown>
              </div>

              {/* Clickable BBox Citation Pills */}
              {entry.citations && entry.citations.length > 0 && (
                <div className="pt-2 border-t border-gray-200/70 dark:border-surface-border space-y-1.5">
                  <div className="text-[10.5px] font-semibold text-gray-500 dark:text-gray-400 flex items-center gap-1">
                    <Crosshair className="w-3 h-3 text-brand-500" />
                    <span>原图出处溯源（点击直达 PDF 红框）</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {entry.citations.map((c) => (
                      <button
                        key={`${entry.id}-${c.blockId}`}
                        type="button"
                        onMouseEnter={() => setHoveredBlockId(c.blockId)}
                        onMouseLeave={() => setHoveredBlockId(null)}
                        onClick={() => jumpToCitation(c)}
                        title={c.snippet}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-brand-500/10 hover:bg-brand-500 hover:text-white text-brand-600 dark:text-brand-400 border border-brand-500/25 transition max-w-full"
                      >
                        <span className="font-mono shrink-0">
                          P{c.pageIndex} · {c.blockType.toUpperCase()}
                        </span>
                        <span className="truncate max-w-[160px] opacity-80">
                          {c.snippet}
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
          <div className="p-3.5 rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/50 dark:bg-white/[0.02] flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <Loader2 className="w-4 h-4 animate-spin text-brand-500 shrink-0" />
            <span>正在结合文档区块索引推理并标注出处...</span>
          </div>
        )}

        {error && !loading && (
          <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-500 dark:text-rose-400 space-y-2">
            <div className="break-words">{error}</div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="px-2.5 py-1 rounded-md bg-rose-500 text-white text-[11px] font-medium hover:bg-rose-600 transition"
            >
              打开 AI 接口配置
            </button>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Bottom multi-turn input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="shrink-0 flex items-center gap-2 p-2 rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50 dark:bg-surface-elevated focus-within:border-brand-500 transition"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="继续追问文档细节（如：公式 2 中的分母起什么作用？）..."
          className="flex-1 min-w-0 bg-transparent px-1.5 text-xs text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="px-2.5 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-45 text-white text-xs font-medium flex items-center gap-1 shrink-0 transition"
        >
          <Send className="w-3 h-3" />
          <span>发送</span>
        </button>
      </form>
    </div>
  );
}
