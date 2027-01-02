import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Cloud,
  CloudDownload,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Rocket,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import {
  bootstrapPythonEnv,
  getRuntimeStatus,
  isTauriRuntime,
  listenRuntimeBootstrap,
  pickDirectory,
} from '@/services/tauri';
import { useAppStore } from '@/store/useAppStore';
import type {
  ModelsStatusResponse,
  ParseConfig,
  RuntimeStatus,
} from '@/types/types';
import { PrismDocLogo } from '../layout/PrismDocLogo';

const ONBOARDED_KEY = 'prismdoc-onboarded-v1';

export function OnboardingModal() {
  const isOpen = useAppStore((s) => s.isOnboardingOpen);
  const setOpen = useAppStore((s) => s.setOnboardingOpen);
  const sidecarInfo = useAppStore((s) => s.sidecarInfo);
  const health = useAppStore((s) => s.health);
  const config = useAppStore((s) => s.config);
  const apiClient = useAppStore((s) => s.apiClient);
  const initSidecar = useAppStore((s) => s.initSidecar);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [step, setStep] = useState<1 | 2>(1);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [checking, setChecking] = useState(false);

  // Step 1: uv runtime bootstrap + custom storage paths (default C: drive)
  const [installLocalOnBootstrap, setInstallLocalOnBootstrap] = useState(false);
  const [mirror, setMirror] = useState<'cn' | 'pypi'>('cn');
  const [venvDirInput, setVenvDirInput] = useState('');
  const [modelDirInput, setModelDirInput] = useState('');
  const [bootstrapping, setBootstrapping] = useState(false);
  const [stepLabel, setStepLabel] = useState('');
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Step 2: Engine setup (Cloud API Token OR Local GPU)
  const [engineChoice, setEngineChoice] = useState<'cloud' | 'local'>('cloud');
  const [apiToken, setApiToken] = useState('');
  const [savingEngine, setSavingEngine] = useState(false);
  const [downloadingModels, setDownloadingModels] = useState(false);
  const [modelSource, setModelSource] = useState<'modelscope' | 'huggingface'>(
    'modelscope',
  );
  const [modelsStatus, setModelsStatus] = useState<ModelsStatusResponse | null>(
    null,
  );
  const wasDownloadingRef = useRef(false);

  const logEndRef = useRef<HTMLDivElement>(null);
  const modelLogEndRef = useRef<HTMLDivElement>(null);

  const isSidecarReady = sidecarInfo.status === 'ready' && Boolean(apiClient);

  const refreshStatus = async () => {
    setChecking(true);
    try {
      const next = await getRuntimeStatus();
      setStatus(next);
      setVenvDirInput((prev) => prev || next.managedVenvDir || next.defaultVenvDir);
      setModelDirInput(
        (prev) =>
          prev ||
          config?.modelDir ||
          next.configuredModelDir ||
          next.defaultModelDir,
      );
      if (next.venvReady && sidecarInfo.status === 'ready') {
        setStep(2);
      } else if (!next.venvReady) {
        setStep(1);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setApiToken(config?.remoteApiKey ?? '');
    if (health?.mode === 'real' && !config?.remoteApiKey) {
      setEngineChoice('local');
    } else {
      setEngineChoice('cloud');
    }
    void refreshStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        setBootstrapping(false);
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

  useEffect(() => {
    modelLogEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [modelsStatus?.downloadLogs]);

  // Fetch model weights status whenever Step 2 + local engine is active
  useEffect(() => {
    if (!isOpen || !apiClient || step !== 2) return;
    let cancelled = false;
    const loadModels = async () => {
      try {
        const st = await apiClient.getModelsStatus();
        if (!cancelled) {
          setModelsStatus(st);
        }
      } catch {
        // Ignore if sidecar restarting
      }
    };
    void loadModels();
    return () => {
      cancelled = true;
    };
  }, [isOpen, apiClient, step, engineChoice]);

  // Poll model download progress every 1.2s while downloading
  useEffect(() => {
    if (!isOpen || !apiClient || !modelsStatus?.downloading) return;
    wasDownloadingRef.current = true;
    const timer = window.setInterval(async () => {
      try {
        const next = await apiClient.getModelsStatus();
        setModelsStatus(next);
        if (!next.downloading && wasDownloadingRef.current) {
          wasDownloadingRef.current = false;
          if (next.downloadError) {
            setErrorMsg(next.downloadError);
            showToast('模型下载失败，请查看错误提示');
          } else {
            showToast(
              next.downloadMessage || '本地模型权重已准备就绪，可以开始离线解析！',
            );
          }
        }
      } catch {
        // Ignore transient poll error
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [isOpen, apiClient, modelsStatus?.downloading, showToast]);

  if (!isOpen) return null;

  const markOnboardedAndClose = () => {
    try {
      window.localStorage.setItem(ONBOARDED_KEY, '1');
    } catch {
      // Ignore storage error
    }
    setOpen(false);
  };

  const handleBootstrap = async (withLocalMineru: boolean) => {
    if (!isTauriRuntime()) {
      showToast('仅 PrismDoc 桌面客户端支持自动初始化本地环境');
      return;
    }
    setBootstrapping(true);
    setErrorMsg(null);
    setProgress(5);
    setStepLabel('准备初始化...');
    setLogs([
      `[PrismDoc] 正在自动准备 Python 3.12 隔离环境（${withLocalMineru ? '含本地 MinerU 引擎' : '轻量云端核心'}，源：${mirror === 'cn' ? '国内加速源（阿里/腾讯自动切换）' : '官方 PyPI（失败自动回退）'}）...`,
    ]);

    try {
      const next = await bootstrapPythonEnv(withLocalMineru, mirror, {
        venvDir: venvDirInput.trim() || undefined,
        modelDir: modelDirInput.trim() || undefined,
      });
      setStatus(next);
      await initSidecar();

      if (withLocalMineru && !next.mineruInstalled) {
        const msg =
          '本地 MinerU 引擎未能完成安装，请查看上方日志或切换 PyPI 下载源后重试（轻量核心环境已可用，可先点击「下一步」使用云端 API）。';
        setErrorMsg(msg);
        showToast('本地 MinerU 安装未完成，请查看错误提示');
        return;
      }

      setProgress(100);
      showToast(
        withLocalMineru
          ? '本地 MinerU 引擎与运行环境已安装就绪！'
          : '基础运行环境已就绪，请配置解析引擎',
      );
      setStep(2);
      if (withLocalMineru) {
        setEngineChoice('local');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      try {
        const latest = await getRuntimeStatus();
        setStatus(latest);
        await initSidecar();
      } catch {
        // Ignore secondary refresh error
      }
    } finally {
      setBootstrapping(false);
    }
  };

  const handleSaveCloudEngine = async () => {
    if (!config) {
      showToast('请先完成第 1 步基础运行环境初始化');
      setStep(1);
      return;
    }
    const cleanToken = apiToken.trim();
    if (!cleanToken) {
      setErrorMsg('请粘贴你的 MinerU 官方 API Token（可在 mineru.net 免费申请）');
      return;
    }
    setSavingEngine(true);
    setErrorMsg(null);
    try {
      const nextCfg: ParseConfig = {
        ...config,
        backend: 'mineru_api',
        remoteBaseUrl: config.remoteBaseUrl || 'https://mineru.net/api/v4',
        remoteApiKey: cleanToken,
      };
      await saveConfig(nextCfg);
      markOnboardedAndClose();
      showToast('已启用 MinerU 云端 API，拖入 PDF 即可开始解析！');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEngine(false);
    }
  };

  const handleUseLocalEngine = async () => {
    if (!config) {
      setStep(1);
      return;
    }
    setSavingEngine(true);
    setErrorMsg(null);
    try {
      await saveConfig({ ...config, backend: 'auto' });
      markOnboardedAndClose();
      showToast('已切换本地 GPU/CPU 解析引擎');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEngine(false);
    }
  };

  const handleTriggerLocalModels = async () => {
    if (!apiClient) return;
    setDownloadingModels(true);
    setErrorMsg(null);
    try {
      const next = await apiClient.downloadModels('standard', modelSource);
      wasDownloadingRef.current = true;
      setModelsStatus(next);
      showToast(
        `已开始从 ${modelSource === 'modelscope' ? 'ModelScope' : 'HuggingFace'} 下载 Standard 模型权重`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingModels(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[3px] p-4">
      <div className="w-full max-w-[640px] rounded-2xl bg-white dark:bg-surface-panel border border-gray-200 dark:border-surface-border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-surface-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <PrismDocLogo className="w-8 h-8 rounded-lg shadow-sm" />
            <div>
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                欢迎使用 PrismDoc · 新手快速引导
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                两步完成环境与解析引擎配置，支持云端 API 免装模型或本地 GPU 离线解析
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={bootstrapping}
            onClick={markOnboardedAndClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-800 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/5 disabled:opacity-30 transition"
            title="稍后配置"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper bar */}
        <div className="px-6 py-2.5 bg-gray-50/80 dark:bg-black/20 border-b border-gray-200 dark:border-surface-border flex items-center gap-3 text-xs">
          <button
            type="button"
            disabled={bootstrapping}
            onClick={() => setStep(1)}
            className={`flex items-center gap-2 font-medium transition ${
              step === 1
                ? 'text-gray-900 dark:text-white'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center ${
                isSidecarReady
                  ? 'bg-emerald-500 text-white'
                  : step === 1
                    ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900'
                    : 'bg-gray-200 dark:bg-white/10 text-gray-500'
              }`}
            >
              {isSidecarReady ? '✓' : '1'}
            </span>
            <span>基础运行环境（~30 秒）</span>
          </button>

          <ArrowRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />

          <button
            type="button"
            disabled={bootstrapping || !isSidecarReady}
            onClick={() => setStep(2)}
            className={`flex items-center gap-2 font-medium disabled:opacity-45 transition ${
              step === 2
                ? 'text-gray-900 dark:text-white'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center ${
                step === 2
                  ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900'
                  : 'bg-gray-200 dark:bg-white/10 text-gray-500'
              }`}
            >
              2
            </span>
            <span>配置解析引擎（云端 API / 本地 GPU）</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4">
          {step === 1 ? (
            <>
              {/* Diagnostics summary */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    第 1 步：准备隔离的轻量 Python 3.12 本地服务
                  </span>
                  <button
                    type="button"
                    disabled={checking || bootstrapping}
                    onClick={() => void refreshStatus()}
                    className="text-[11px] text-gray-500 hover:text-brand-500 flex items-center gap-1 disabled:opacity-40 transition"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`}
                    />
                    <span>重新检测</span>
                  </button>
                </div>

                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  无论使用<strong>云端 MinerU API</strong> 还是<strong>本地 GPU 解析</strong>，都需要先初始化一个隔离在{' '}
                  <code className="font-mono text-[11px]">~/.prismdoc/.venv</code> 的轻量本地服务（负责 PDF 渲染、200 页自动拆片、双语与 Word 导出），不会污染系统环境。
                </p>

                {status && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {[
                      { ok: status.uvFound, label: 'uv 环境管理器' },
                      { ok: status.venvReady, label: 'Python 3.12 Sidecar 核心' },
                      { ok: status.sidecarScriptFound, label: '内置服务端脚本' },
                      { ok: status.mineruInstalled, label: '本地 MinerU 引擎（可选）' },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
                          item.ok
                            ? 'bg-emerald-500/[0.06] border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                            : 'bg-gray-50 dark:bg-white/[0.03] border-gray-200 dark:border-surface-border text-gray-600 dark:text-gray-400'
                        }`}
                      >
                        <span className="font-medium">{item.label}</span>
                        {item.ok ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            就绪
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                            <XCircle className="w-3.5 h-3.5" />
                            待安装
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Install mode options */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={bootstrapping}
                  onClick={() => setInstallLocalOnBootstrap(false)}
                  className={`p-3 rounded-xl border text-left transition ${
                    !installLocalOnBootstrap
                      ? 'border-brand-500 bg-brand-500/[0.08]'
                      : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                    <Cloud className="w-3.5 h-3.5 text-brand-500" />
                    <span>极速云端核心</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-500/15 text-brand-600 dark:text-brand-400">
                      推荐 · ~25秒
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                    仅安装轻量依赖（~25MB），完成后直接填入 MinerU API Token 即可使用。
                  </p>
                </button>

                <button
                  type="button"
                  disabled={bootstrapping}
                  onClick={() => setInstallLocalOnBootstrap(true)}
                  className={`p-3 rounded-xl border text-left transition ${
                    installLocalOnBootstrap
                      ? 'border-brand-500 bg-brand-500/[0.08]'
                      : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                    <Cpu className="w-3.5 h-3.5 text-emerald-500" />
                    <span>完整本地 GPU 环境</span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
                    同时安装本地 <code className="font-mono">mineru</code> 引擎包（适合 RTX / Mac 离线免费解析）。
                  </p>
                </button>
              </div>

              {/* Custom storage paths (default C: drive, optional D:/E: drive) */}
              <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                    环境与模型存放路径（默认 C 盘，可改至其他盘）
                  </span>
                  {status && (
                    <button
                      type="button"
                      disabled={bootstrapping}
                      onClick={() => {
                        setVenvDirInput(status.defaultVenvDir);
                        setModelDirInput(status.defaultModelDir);
                      }}
                      className="text-[11px] text-gray-400 hover:text-brand-500 transition"
                    >
                      恢复默认
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] text-gray-500 dark:text-gray-400">
                    Python 隔离环境路径（.venv）
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      disabled={bootstrapping}
                      value={venvDirInput}
                      onChange={(e) => setVenvDirInput(e.target.value)}
                      placeholder={status?.defaultVenvDir || 'C:\\Users\\...\\.prismdoc\\.venv'}
                      className="flex-1 min-w-0 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-[11.5px] font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                    <button
                      type="button"
                      disabled={bootstrapping}
                      onClick={async () => {
                        const picked = await pickDirectory();
                        if (picked) {
                          const sep = picked.includes('\\') ? '\\' : '/';
                          const clean = picked.replace(/[\\/]+$/, '');
                          setVenvDirInput(
                            clean.endsWith('.venv')
                              ? clean
                              : `${clean}${sep}.venv`,
                          );
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 border border-gray-200 dark:border-surface-border shrink-0 transition"
                    >
                      浏览
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] text-gray-500 dark:text-gray-400">
                    本地模型权重存放目录（约 1–3 GB，建议选空间充裕磁盘）
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      disabled={bootstrapping}
                      value={modelDirInput}
                      onChange={(e) => setModelDirInput(e.target.value)}
                      placeholder={status?.defaultModelDir || 'C:\\Users\\...\\.mineru\\models'}
                      className="flex-1 min-w-0 rounded-lg bg-white dark:bg-black/25 border border-gray-200 dark:border-surface-border px-2.5 py-1.5 text-[11.5px] font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                    />
                    <button
                      type="button"
                      disabled={bootstrapping}
                      onClick={async () => {
                        const picked = await pickDirectory();
                        if (picked) setModelDirInput(picked);
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 border border-gray-200 dark:border-surface-border shrink-0 transition"
                    >
                      浏览
                    </button>
                  </div>
                </div>
              </div>

              {/* Mirror selector */}
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200/80 dark:border-surface-border">
                <span className="text-xs text-gray-700 dark:text-gray-300">
                  PyPI 下载源
                </span>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'cn', label: '国内镜像（自动回退）' },
                      { id: 'pypi', label: '官方 PyPI' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={bootstrapping}
                      onClick={() => setMirror(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                        mirror === opt.id
                          ? 'bg-gray-900 dark:bg-white text-white dark:text-gray-900'
                          : 'text-gray-600 dark:text-gray-400 hover:bg-gray-200/60 dark:hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live progress & terminal */}
              {(bootstrapping || logs.length > 0) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-brand-500" />
                      <span>{stepLabel || '安装进度'}</span>
                    </span>
                    <span className="font-mono text-gray-500">{progress}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        errorMsg ? 'bg-rose-500' : 'bg-brand-500'
                      }`}
                      style={{ width: `${Math.max(4, progress)}%` }}
                    />
                  </div>
                  <div className="h-32 overflow-y-auto rounded-xl bg-gray-950 text-gray-200 p-3 font-mono text-[11px] leading-relaxed border border-gray-800">
                    {logs.map((line, i) => (
                      <div key={`${i}-${line.slice(0, 12)}`} className="break-all">
                        {line}
                      </div>
                    ))}
                    <div ref={logEndRef} />
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Step 2: Choose Cloud API Token OR Local GPU */
            <div className="space-y-4">
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                <span>
                  基础运行环境已就绪！请选择你偏好的解析方式，保存后即可拖入 PDF 开始解析：
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEngineChoice('cloud');
                    setErrorMsg(null);
                  }}
                  className={`p-3.5 rounded-xl border text-left transition ${
                    engineChoice === 'cloud'
                      ? 'border-brand-500 bg-brand-500/[0.08]'
                      : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                    <Cloud className="w-4 h-4 text-brand-500" />
                    <span>云端 MinerU API</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-500/15 text-brand-600 dark:text-brand-400">
                      最省心
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 leading-relaxed">
                    填入官方 Token 立即使用，免下载本地大模型，自动并发处理 200+ 页超长文档。
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setEngineChoice('local');
                    setErrorMsg(null);
                  }}
                  className={`p-3.5 rounded-xl border text-left transition ${
                    engineChoice === 'local'
                      ? 'border-brand-500 bg-brand-500/[0.08]'
                      : 'border-gray-200 dark:border-surface-border hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900 dark:text-white">
                    <Cpu className="w-4 h-4 text-emerald-500" />
                    <span>本地 GPU 离线解析</span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 leading-relaxed">
                    数据完全不出本机，免费无页数额度限制（推荐独立显卡或 Apple Silicon）。
                  </p>
                </button>
              </div>

              {engineChoice === 'cloud' ? (
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-brand-500" />
                      <span>MinerU 官方 API Token</span>
                    </label>
                    <a
                      href="https://mineru.net/apiManage/token"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-brand-600 dark:text-brand-400 hover:underline inline-flex items-center gap-1"
                    >
                      <span>前往 mineru.net 免费申请 Token</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <input
                    type="password"
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                    placeholder="粘贴你的 MinerU API Bearer Token（eyJ...）"
                    className="w-full rounded-xl bg-white dark:bg-black/30 border border-gray-200 dark:border-surface-border px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-brand-500"
                  />
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    Token 仅保存在本机配置文件 <code className="font-mono">~/.mineru-studio/config.json</code> 中，绝不上传至任何第三方服务器。
                  </p>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-gray-50 dark:bg-surface-elevated border border-gray-200 dark:border-surface-border space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      本地 MinerU 4.5 引擎状态
                    </span>
                    <span
                      className={`font-mono text-[11px] px-2 py-0.5 rounded ${
                        health?.mode === 'real' || status?.mineruInstalled
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {health?.mode === 'real' || status?.mineruInstalled
                        ? '已安装'
                        : '尚未安装 mineru 包'}
                    </span>
                  </div>

                  {!(health?.mode === 'real' || status?.mineruInstalled) ? (
                    <div className="space-y-2">
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        当前仅安装了轻量核心。点击下方按钮将通过 <code className="font-mono">uv</code> 自动安装本地 <code className="font-mono">mineru</code> 推理引擎：
                      </p>
                      <button
                        type="button"
                        disabled={bootstrapping}
                        onClick={() => {
                          setStep(1);
                          setInstallLocalOnBootstrap(true);
                          void handleBootstrap(true);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
                      >
                        <Rocket className="w-3.5 h-3.5" />
                        <span>一键安装本地 MinerU 引擎</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3 pt-1">
                      {/* Per-repo readiness list */}
                      {modelsStatus && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-gray-700 dark:text-gray-300">
                              本地模型权重状态
                            </span>
                            {modelsStatus.allRequiredReady ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>已全部准备就绪（{modelsStatus.downloadedMb ?? 0} MB）</span>
                              </span>
                            ) : modelsStatus.downloading ? (
                              <span className="inline-flex items-center gap-1 text-brand-600 dark:text-brand-400 font-medium">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>
                                  正在下载 · {modelsStatus.downloadProgress ?? 0}%（已下{' '}
                                  {modelsStatus.downloadedMb ?? 0} MB）
                                </span>
                              </span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400">
                                尚未下载模型权重（首次离线解析前需下载）
                              </span>
                            )}
                          </div>

                          <div className="space-y-1">
                            {modelsStatus.repos.slice(0, 2).map((repo) => (
                              <div
                                key={repo.name}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-black/25 border border-gray-200/70 dark:border-surface-border text-[11px]"
                              >
                                <span className="font-mono text-gray-700 dark:text-gray-300 truncate">
                                  {repo.name}
                                </span>
                                {repo.installed ? (
                                  <span className="shrink-0 inline-flex items-center gap-1 font-mono text-emerald-600 dark:text-emerald-400">
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>已就绪 ({repo.sizeMb} MB)</span>
                                  </span>
                                ) : (
                                  <span className="shrink-0 font-mono text-gray-400">
                                    {modelsStatus.downloading && repo.sizeMb > 0
                                      ? `下载中 (${repo.sizeMb} MB)`
                                      : '未下载'}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Real-time progress bar & terminal logs */}
                      {modelsStatus &&
                        (modelsStatus.downloading ||
                          modelsStatus.downloadError ||
                          (modelsStatus.downloadMessage &&
                            (modelsStatus.downloadLogs?.length ?? 0) > 0)) && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-gray-700 dark:text-gray-200 truncate pr-2">
                                {modelsStatus.downloadMessage ||
                                  (modelsStatus.downloading
                                    ? '正在拉取模型权重...'
                                    : '下载任务状态')}
                              </span>
                              <span className="font-mono text-gray-500 shrink-0">
                                {modelsStatus.downloadProgress ?? 0}% ·{' '}
                                {modelsStatus.downloadedMb ?? 0} MB
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
                              <div
                                className={`h-full transition-all duration-300 ${
                                  modelsStatus.downloadError
                                    ? 'bg-rose-500'
                                    : modelsStatus.allRequiredReady &&
                                        !modelsStatus.downloading
                                      ? 'bg-emerald-500'
                                      : 'bg-brand-500'
                                }`}
                                style={{
                                  width: `${Math.max(4, modelsStatus.downloadProgress ?? 0)}%`,
                                }}
                              />
                            </div>
                            {(modelsStatus.downloadLogs?.length ?? 0) > 0 && (
                              <div className="h-24 overflow-y-auto rounded-lg bg-gray-950 text-gray-200 p-2.5 font-mono text-[10.5px] leading-relaxed border border-gray-800">
                                {modelsStatus.downloadLogs!.map((line, i) => (
                                  <div
                                    key={`${i}-${line.slice(0, 10)}`}
                                    className="break-all"
                                  >
                                    {line}
                                  </div>
                                ))}
                                <div ref={modelLogEndRef} />
                              </div>
                            )}
                          </div>
                        )}

                      <div className="flex items-center gap-2 pt-0.5">
                        <select
                          disabled={
                            downloadingModels || Boolean(modelsStatus?.downloading)
                          }
                          value={modelSource}
                          onChange={(e) =>
                            setModelSource(
                              e.target.value as 'modelscope' | 'huggingface',
                            )
                          }
                          className="rounded-lg bg-white dark:bg-black/30 border border-gray-200 dark:border-surface-border px-2 py-1.5 text-[11px] text-gray-700 dark:text-gray-200"
                        >
                          <option value="modelscope">ModelScope (国内快)</option>
                          <option value="huggingface">HuggingFace</option>
                        </select>
                        <button
                          type="button"
                          disabled={
                            downloadingModels || Boolean(modelsStatus?.downloading)
                          }
                          onClick={() => void handleTriggerLocalModels()}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 transition"
                        >
                          {downloadingModels || modelsStatus?.downloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CloudDownload className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {modelsStatus?.downloading
                              ? `正在下载模型 (${modelsStatus.downloadProgress ?? 0}%)...`
                              : modelsStatus?.allRequiredReady
                                ? '校验 / 重新下载 Standard 模型'
                                : '一键下载 Standard 本地模型'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-500 break-words">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-gray-200 dark:border-surface-border flex items-center justify-between gap-3 bg-gray-50/70 dark:bg-black/20">
          <button
            type="button"
            disabled={bootstrapping}
            onClick={markOnboardedAndClose}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-white/5 disabled:opacity-40 transition"
          >
            先随便看看（跳过引导）
          </button>

          {step === 1 ? (
            <div className="flex items-center gap-2">
              {isSidecarReady && (
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-3.5 py-2 rounded-xl border border-gray-200 dark:border-surface-border text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5 transition"
                >
                  下一步：配置引擎
                </button>
              )}
              <button
                type="button"
                disabled={bootstrapping}
                onClick={() => void handleBootstrap(installLocalOnBootstrap)}
                className="px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 dark:bg-white dark:hover:bg-gray-200 disabled:opacity-50 text-white dark:text-gray-900 text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
              >
                {bootstrapping ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>正在自动初始化...</span>
                  </>
                ) : (
                  <>
                    <Rocket className="w-3.5 h-3.5" />
                    <span>
                      {isSidecarReady ? '重新验证 / 补装环境' : '一键自动初始化环境'}
                    </span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={savingEngine || bootstrapping}
              onClick={() =>
                engineChoice === 'cloud'
                  ? void handleSaveCloudEngine()
                  : void handleUseLocalEngine()
              }
              className="px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 dark:bg-white dark:hover:bg-gray-200 disabled:opacity-50 text-white dark:text-gray-900 text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
            >
              {savingEngine ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>
                {engineChoice === 'cloud'
                  ? '保存 Token 并开始使用'
                  : '启用本地引擎并开始使用'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
