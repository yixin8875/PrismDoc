import { useState } from 'react';
import {
  Check,
  Copy,
  FileJson2,
  Languages,
  Loader2,
  Send,
  Settings,
  Sparkles,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { useAppStore } from '@/store/useAppStore';
import type { AiAction, AiProcessResponse } from '@/types/types';

interface AiAssistantViewProps {
  taskId: string;
}

const PRESET_ACTIONS: {
  key: Exclude<AiAction, 'custom'>;
  label: string;
  desc: string;
  icon: typeof Sparkles;
}[] = [
  {
    key: 'summarize',
    label: '精读总结',
    desc: '核心结论、方法与公式拆解',
    icon: Sparkles,
  },
  {
    key: 'translate',
    label: '专业翻译',
    desc: '保留 Markdown 与 LaTeX 公式',
    icon: Languages,
  },
  {
    key: 'extract_json',
    label: '结构化抽取',
    desc: '提取标题、实体与核心指标 JSON',
    icon: FileJson2,
  },
];

export function AiAssistantView({ taskId }: AiAssistantViewProps) {
  const apiClient = useAppStore((s) => s.apiClient);
  const config = useAppStore((s) => s.config);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [loading, setLoading] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [result, setResult] = useState<AiProcessResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const runAction = async (action: AiAction, promptText?: string) => {
    if (!apiClient) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.runTaskAi(taskId, {
        action,
        prompt: promptText,
        targetLang: 'zh',
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.content);
    setCopied(true);
    showToast('已复制 AI 分析结果');
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-4">
      {/* Quick AI actions */}
      <div className="grid grid-cols-3 gap-2">
        {PRESET_ACTIONS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              disabled={loading}
              onClick={() => void runAction(item.key)}
              className="text-left p-2.5 rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/70 dark:bg-surface-elevated/70 hover:border-brand-500/60 hover:bg-brand-500/[0.04] disabled:opacity-50 transition"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                <Icon className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                <span>{item.label}</span>
              </div>
              <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-1 leading-4">
                {item.desc}
              </p>
            </button>
          );
        })}
      </div>

      {/* Custom prompt input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (customPrompt.trim() && !loading) {
            void runAction('custom', customPrompt.trim());
          }
        }}
        className="flex items-center gap-2 p-2 rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50 dark:bg-surface-elevated focus-within:border-brand-500 transition"
      >
        <input
          type="text"
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          placeholder="基于当前文档自由提问（如：列出所有核心指标与结论）..."
          className="flex-1 min-w-0 bg-transparent px-1.5 text-xs text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !customPrompt.trim()}
          className="px-2.5 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-45 text-white text-xs font-medium flex items-center gap-1 shrink-0 transition"
        >
          <Send className="w-3 h-3" />
          <span>发送</span>
        </button>
      </form>

      {/* Current model bar */}
      <div className="flex items-center justify-between text-[11px] text-gray-400 px-0.5">
        <span className="font-mono truncate">
          模型：{config?.aiModel || 'gpt-4o-mini'} ·{' '}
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

      {/* Loading */}
      {loading && (
        <div className="p-8 rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/50 dark:bg-white/[0.02] flex flex-col items-center justify-center gap-2 text-gray-500 dark:text-gray-400">
          <Loader2 className="w-5 h-5 animate-spin text-brand-500" />
          <span className="text-xs">AI 正在深度分析当前文档内容...</span>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-500 dark:text-rose-400 space-y-2">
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

      {/* Rendered result */}
      {result && !loading && (
        <div className="rounded-xl border border-gray-200 dark:border-surface-border bg-gray-50/50 dark:bg-white/[0.02] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-gray-200 dark:border-surface-border pb-2">
            <div className="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
              <span className="font-mono px-1.5 py-0.5 rounded bg-brand-500/10 text-brand-600 dark:text-brand-400">
                {result.model}
              </span>
              {result.truncated && (
                <span className="text-amber-500">超长文档已智能截断首尾上下文</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="flex items-center gap-1 px-2 py-0.5 rounded-md border border-gray-200 dark:border-surface-border text-[11px] text-gray-600 dark:text-gray-300 hover:text-brand-500 transition"
            >
              {copied ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copied ? '已复制' : '复制结果'}</span>
            </button>
          </div>

          <div className="mineru-markdown text-[13.5px] leading-6 text-gray-800 dark:text-gray-100 select-text">
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[
                rehypeRaw,
                [rehypeKatex, { strict: false, throwOnError: false }],
              ]}
              components={{
                h1: ({ children }) => (
                  <h1 className="text-base font-bold text-gray-900 dark:text-white mt-3 mb-1.5 first:mt-0">
                    {children}
                  </h1>
                ),
                h2: ({ children }) => (
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white mt-3 mb-1.5 first:mt-0">
                    {children}
                  </h2>
                ),
                h3: ({ children }) => (
                  <h3 className="text-[13.5px] font-semibold text-gray-900 dark:text-white mt-2.5 mb-1">
                    {children}
                  </h3>
                ),
                p: ({ children }) => <p className="my-1.5">{children}</p>,
                ul: ({ children }) => (
                  <ul className="list-disc pl-5 my-1.5 space-y-1">{children}</ul>
                ),
                ol: ({ children }) => (
                  <ol className="list-decimal pl-5 my-1.5 space-y-1">{children}</ol>
                ),
                pre: ({ children }) => (
                  <pre className="font-mono text-xs p-3 rounded-lg bg-gray-100 dark:bg-black/35 border border-gray-200 dark:border-surface-border overflow-x-auto my-2">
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
              {result.content}
            </ReactMarkdown>
          </div>
        </div>
      )}
    </div>
  );
}
