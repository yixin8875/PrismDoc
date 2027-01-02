import { useState } from 'react';
import { AlertTriangle, RefreshCw, Rocket, Sparkles, Wrench, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

export function StatusBanner() {
  const sidecarInfo = useAppStore((s) => s.sidecarInfo);
  const health = useAppStore((s) => s.health);
  const config = useAppStore((s) => s.config);
  const handleRestartSidecar = useAppStore((s) => s.handleRestartSidecar);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const [dismissedGuideHint, setDismissedGuideHint] = useState(false);

  if (sidecarInfo.status === 'needs_setup') {
    return (
      <div className="bg-brand-500/12 border-b border-brand-500/25 px-4 py-2 flex items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex items-center gap-2 text-brand-700 dark:text-brand-300 min-w-0">
          <Rocket className="w-4 h-4 shrink-0 text-brand-500" />
          <span className="truncate">
            首次使用 PrismDoc：需 30 秒自动初始化轻量 Python 环境，随后可填入 MinerU 云端 API Token 或安装本地 GPU 引擎。
          </span>
        </div>
        <button
          onClick={() => setOnboardingOpen(true)}
          className="px-3 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-medium flex items-center gap-1.5 shrink-0 shadow-sm transition"
        >
          <Wrench className="w-3.5 h-3.5" />
          <span>立即开始新手引导</span>
        </button>
      </div>
    );
  }

  if (sidecarInfo.status === 'error') {
    return (
      <div className="bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 flex items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex items-center gap-2 text-rose-500 dark:text-rose-400 min-w-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="truncate">
            本地服务连接异常：{sidecarInfo.message || '后端进程已停止响应'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setOnboardingOpen(true)}
            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-rose-600 dark:text-rose-200 border border-rose-400/30 font-medium flex items-center gap-1.5 transition"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>环境引导</span>
          </button>
          <button
            onClick={() => void handleRestartSidecar()}
            className="px-2.5 py-1 rounded bg-rose-500 hover:bg-rose-600 text-white font-medium flex items-center gap-1.5 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>一键重启</span>
          </button>
        </div>
      </div>
    );
  }

  const isCloudConfigured =
    config?.backend === 'mineru_api' && Boolean(config.remoteApiKey?.trim());
  const isRemoteSelfHosted =
    config?.backend === 'remote_http' && Boolean(config.remoteBaseUrl?.trim());

  if (
    sidecarInfo.status === 'ready' &&
    health?.mode === 'mock' &&
    !isCloudConfigured &&
    !isRemoteSelfHosted &&
    !dismissedGuideHint
  ) {
    return (
      <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-1.5 flex items-center justify-between gap-3 text-[11px] shrink-0">
        <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 min-w-0">
          <Sparkles className="w-3.5 h-3.5 shrink-0 text-amber-500" />
          <span className="truncate">
            尚未配置真实解析引擎：可填入 <strong>MinerU 官方云端 API Token</strong>（免装本地模型）或一键安装本地 GPU 引擎。
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setOnboardingOpen(true)}
            className="px-2.5 py-0.5 rounded-md bg-amber-500 hover:bg-amber-600 text-white font-medium transition"
          >
            快速配置
          </button>
          <button
            onClick={() => setDismissedGuideHint(true)}
            className="p-0.5 rounded hover:bg-amber-500/15 text-amber-500"
            title="关闭提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return null;
}
