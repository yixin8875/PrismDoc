import { useState } from 'react';
import { AlertTriangle, Info, RefreshCw, Wrench, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

export function StatusBanner() {
  const sidecarInfo = useAppStore((s) => s.sidecarInfo);
  const health = useAppStore((s) => s.health);
  const handleRestartSidecar = useAppStore((s) => s.handleRestartSidecar);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const [dismissedMockHint, setDismissedMockHint] = useState(false);

  if (sidecarInfo.status === 'error') {
    return (
      <div className="bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 flex items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex items-center gap-2 text-rose-400 min-w-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="truncate">
            Python Sidecar 连接异常：{sidecarInfo.message || '后端进程已停止响应'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setOnboardingOpen(true)}
            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-rose-200 border border-rose-400/30 font-medium flex items-center gap-1.5 transition"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>环境引导</span>
          </button>
          <button
            onClick={() => void handleRestartSidecar()}
            className="px-2.5 py-1 rounded bg-rose-500 hover:bg-rose-600 text-white font-medium flex items-center gap-1.5 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>一键重启 Sidecar</span>
          </button>
        </div>
      </div>
    );
  }

  if (health?.mode === 'mock' && !dismissedMockHint) {
    return (
      <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-1.5 flex items-center justify-between gap-3 text-[11px] shrink-0">
        <div className="flex items-center gap-2 text-amber-500 dark:text-amber-400 min-w-0">
          <Info className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            当前运行于 Mock 演示模式（本地未检测到 <code className="font-mono">mineru</code> CLI）。安装 <code className="font-mono">pip install -U &quot;mineru[core]&quot;</code> 后重启 Sidecar 即可自动切换真实 MinerU 引擎。
          </span>
        </div>
        <button
          onClick={() => setDismissedMockHint(true)}
          className="p-0.5 rounded hover:bg-amber-500/15 text-amber-400 shrink-0"
          title="关闭提示"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return null;
}
