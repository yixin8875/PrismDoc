import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Loader2,
  RefreshCw,
  Rocket,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  bootstrapPythonEnv,
  getRuntimeStatus,
  isTauriRuntime,
  listenRuntimeBootstrap,
} from '@/services/tauri';
import { useAppStore } from '@/store/useAppStore';
import type { RuntimeStatus } from '@/types/types';

export function OnboardingModal() {
  const isOpen = useAppStore((s) => s.isOnboardingOpen);
  const setOpen = useAppStore((s) => s.setOnboardingOpen);
  const initSidecar = useAppStore((s) => s.initSidecar);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [mode, setMode] = useState<'cloud' | 'local'>('cloud');
  const [mirror, setMirror] = useState<'cn' | 'pypi'>('cn');
  const [running, setRunning] = useState(false);
  const [stepLabel, setStepLabel] = useState('');
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  const logEndRef = useRef<HTMLDivElement>(null);

  const refreshStatus = async () => {
    setChecking(true);
    try {
      const next = await getRuntimeStatus();
      setStatus(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void refreshStatus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let unlisten: (() => void) | undefined;
    void listenRuntimeBootstrap((ev) => {
      setStepLabel(ev.step);
      setProgress(ev.progress);
      if (ev.log) {
        setLogs((prev) => [...prev.slice(-180), ev.log]);
      }
      if (ev.error) {
        setErrorMsg(ev.error);
      }
      if (ev.done) {
        setRunning(false);
        if (!ev.error) {
          setSucceeded(true);
        }
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [isOpen]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  if (!isOpen) return null;

  const handleBootstrap = async () => {
    if (!isTauriRuntime()) {
      showToast('仅 PrismDoc 桌面端支持一键环境初始化');
      return;
    }
    setRunning(true);
    setErrorMsg(null);
    setSucceeded(false);
    setProgress(5);
    setStepLabel('准备初始化...');
    setLogs([
      `[PrismDoc] 开始初始化 (${mode === 'local' ? '完整本地 GPU 模式' : '极速云端模式'}, 源: ${mirror === 'cn' ? '清华 PyPI 镜像' : '官方 PyPI'})`,
    ]);

    try {
      const next = await bootstrapPythonEnv(mode === 'local', mirror);
      setStatus(next);
      setSucceeded(true);
      setProgress(100);
      await initSidecar();
      showToast('Python Sidecar 运行环境已就绪');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const StatusBadge = ({ ok, label }: { ok: boolean; label: string }) => (
    <div
      className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
        ok
          ? 'bg-emerald-500/[0.06] border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
          : 'bg-gray-50 dark:bg-white/[0.03] border-gray-200 dark:border-surface-border text-gray-600 dark:text-gray-400'
      }`}
    >
      <span className="font-medium">{label}</span>
      {ok ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5" />
          已就绪
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
          <XCircle className="w-3.5 h-3.5" />
          待配置
        </span>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-[600px] rounded-2xl bg-white dark:bg-surface-panel border border-gray-200 dark:border-surface-border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-200 dark:border-surface-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 flex items-center justify-center shadow-sm">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                PrismDoc 运行环境向导（uv 零配置引导）
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                自动创建隔离的 Python 3.12 环境，不污染系统 Python
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={running}
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-800 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-30 transition"
            title="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Diagnostics grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                本机运行环境自检
              </span>
              <button
                type="button"
                disabled={checking || running}
                onClick={() => void refreshStatus()}
                className="text-[11px] text-gray-500 hover:text-brand-500 flex items-center gap-1 disabled:opacity-40 transition"
              >
                <RefreshCw
                  className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`}
                />
                <span>重新检测</span>
              </button>
            </div>

            {status ? (
              <div className="grid grid-cols-2 gap-2">
                <StatusBadge ok={status.uvFound} label="uv 包管理器" />
                <StatusBadge
                  ok={status.venvReady}
                  label="Python 3.12 Sidecar 核心"
                />
                <StatusBadge
                  ok={status.sidecarScriptFound}
                  label="内置 Sidecar 服务端脚本"
                />
                <StatusBadge
                  ok={status.mineruInstalled}
                  label="本地 MinerU GPU 引擎（可选）"
                />
              </div>
            ) : (
              <div className="text-xs text-gray-400 py-2 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>正在扫描本机运行环境...</span>
              </div>
            )}

            {status?.managedVenvDir && (
              <div className="text-[11px] text-gray-400 font-mono truncate">
                隔离环境路径：{status.managedVenvDir}
              </div>
            )}
          </div>

          {/* Mode selector */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
              选择初始化模式
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={running}
                onClick={() => setMode('cloud')}
                className={`p-3 rounded-xl border text-left transition ${
                  mode === 'cloud'
                    ? 'border-brand-500 bg-brand-500/[0.08]'
                    : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                  <Cloud className="w-3.5 h-3.5 text-brand-500" />
                  <span>极速云端模式</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-500/15 text-brand-600 dark:text-brand-400">
                    推荐
                  </span>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                  约 30 秒完成。仅安装轻量 Sidecar，搭配 MinerU 官方云端 API 使用，不占显卡显存。
                </p>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => setMode('local')}
                className={`p-3 rounded-xl border text-left transition ${
                  mode === 'local'
                    ? 'border-brand-500 bg-brand-500/[0.08]'
                    : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                  <Cpu className="w-3.5 h-3.5 text-emerald-500" />
                  <span>完整本地 GPU 模式</span>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                  同时安装本地 <code className="font-mono">mineru</code> 推理引擎，完全离线解析（安装后可在设置下载模型）。
                </p>
              </button>
            </div>
          </div>

          {/* Mirror selector */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border">
            <span className="text-xs text-gray-700 dark:text-gray-300">
              PyPI 依赖下载源
            </span>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'cn', label: '清华镜像（国内加速）' },
                  { id: 'pypi', label: '官方 PyPI' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={running}
                  onClick={() => setMirror(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                    mirror === opt.id
                      ? 'bg-brand-500 text-white'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200/60 dark:hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Progress & live terminal log */}
          {(running || logs.length > 0) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-brand-500" />
                  <span>{stepLabel || '执行日志'}</span>
                </span>
                <span className="font-mono text-gray-500">{progress}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    errorMsg
                      ? 'bg-rose-500'
                      : succeeded
                        ? 'bg-emerald-500'
                        : 'bg-brand-500'
                  }`}
                  style={{ width: `${Math.max(4, progress)}%` }}
                />
              </div>
              <div className="h-36 overflow-y-auto rounded-xl bg-gray-950 text-gray-200 p-3 font-mono text-[11px] leading-relaxed border border-gray-800">
                {logs.map((line, i) => (
                  <div key={`${i}-${line.slice(0, 12)}`} className="break-all">
                    {line}
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-500 break-words">
              {errorMsg}
            </div>
          )}

          {succeeded && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
              <span>
                环境已就绪！如需配置云端 API Token 或下载本地模型，可直接前往「解析配置」。
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setSettingsOpen(true);
                }}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium transition"
              >
                去配置引擎
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-gray-200 dark:border-surface-border flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={running}
            onClick={() => setOpen(false)}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-40 transition"
          >
            {succeeded ? '开始使用' : '稍后配置'}
          </button>

          <button
            type="button"
            disabled={running}
            onClick={() => void handleBootstrap()}
            className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
          >
            {running ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>正在自动配置...</span>
              </>
            ) : (
              <>
                <Rocket className="w-3.5 h-3.5" />
                <span>
                  {status?.venvReady
                    ? mode === 'local' && !status.mineruInstalled
                      ? '补充安装本地 MinerU'
                      : '重新验证 / 修复环境'
                    : '一键自动初始化环境'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
