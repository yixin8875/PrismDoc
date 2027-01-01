import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface JsonNodeProps {
  name?: string;
  value: unknown;
  depth: number;
}

function JsonNode({ name, value, depth }: JsonNodeProps) {
  const [collapsed, setCollapsed] = useState(depth >= 2);

  if (value === null || typeof value !== 'object') {
    const valClass =
      typeof value === 'string'
        ? 'code-str'
        : typeof value === 'number'
          ? 'code-num'
          : typeof value === 'boolean'
            ? 'code-md-math'
            : 'text-gray-400';

    return (
      <div className="leading-5 pl-4">
        {name !== undefined && <span className="code-key">&quot;{name}&quot;: </span>}
        <span className={valClass}>{JSON.stringify(value)}</span>
      </div>
    );
  }

  const isArray = Array.isArray(value);
  const entries = isArray
    ? value.map((item, idx) => [String(idx), item] as const)
    : Object.entries(value as Record<string, unknown>);
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  return (
    <div className="leading-5">
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="inline-flex items-center gap-0.5 hover:text-brand-500 transition text-left"
      >
        {collapsed ? (
          <ChevronRight className="w-3 h-3 shrink-0 text-gray-400" />
        ) : (
          <ChevronDown className="w-3 h-3 shrink-0 text-gray-400" />
        )}
        {name !== undefined && <span className="code-key">&quot;{name}&quot;: </span>}
        <span className="text-gray-400">
          {collapsed
            ? `${openBracket} ${entries.length} ${isArray ? 'items' : 'keys'} ${closeBracket}`
            : openBracket}
        </span>
      </button>

      {!collapsed && (
        <div className="pl-4 border-l border-gray-200 dark:border-surface-border ml-1.5">
          {entries.map(([k, v]) => (
            <JsonNode
              key={k}
              name={isArray ? undefined : k}
              value={v}
              depth={depth + 1}
            />
          ))}
          <div className="text-gray-400">{closeBracket}</div>
        </div>
      )}
    </div>
  );
}

interface JsonViewProps {
  data: Record<string, unknown>;
}

export function JsonView({ data }: JsonViewProps) {
  const [rawMode, setRawMode] = useState(false);

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setRawMode((r) => !r)}
          className="text-[11px] px-2 py-0.5 rounded-md border border-gray-200 dark:border-surface-border text-gray-500 dark:text-gray-400 hover:text-brand-500 hover:bg-gray-50 dark:hover:bg-white/5 transition"
        >
          {rawMode ? '切换折叠树视图' : '切换纯文本 JSON'}
        </button>
      </div>

      {rawMode ? (
        <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-gray-800 dark:text-gray-200 bg-gray-50 dark:bg-black/30 p-4 rounded-xl border border-gray-200 dark:border-surface-border select-text">
          {JSON.stringify(data, null, 2)}
        </pre>
      ) : (
        <div className="font-mono text-xs p-4 rounded-xl bg-gray-50 dark:bg-black/30 border border-gray-200 dark:border-surface-border overflow-x-auto select-text">
          <JsonNode value={data} depth={0} />
        </div>
      )}
    </div>
  );
}
