import {
  ArrowUpCircle,
  Command,
  FileText,
  Globe,
  Moon,
  PanelLeft,
  Settings,
  Sun,
} from 'lucide-react';
import { t } from '@/i18n';
import { APP_VERSION } from '@/services/updater';
import { useAppStore } from '@/store/useAppStore';
import { PrismDocLogo } from './PrismDocLogo';

function formatDuration(ms?: number): string {
  if (!ms) return '';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function TopBar() {
  const {
    theme,
    toggleTheme,
    locale,
    toggleLocale,
    sidebarCollapsed,
    setSidebarCollapsed,
    sidecarInfo,
    health,
    config,
    setSettingsOpen,
    setOnboardingOpen,
    setCommandPaletteOpen,
    activeTaskId,
    tasks,
    updateAvailableVersion,
    updateInstalling,
    updateProgress,
    installAppUpdate,
  } = useAppStore();

  const activeTask = tasks.find((t) => t.id === activeTaskId);

  const engineBadge =
    sidecarInfo.status === 'starting'
      ? `v${APP_VERSION}`
      : sidecarInfo.status === 'needs_setup' || sidecarInfo.status === 'error'
        ? t(locale, 'needsSetup')
        : config?.backend === 'mineru_api'
          ? 'Cloud API'
          : config?.backend === 'remote_http'
            ? 'Remote API'
            : health?.mode === 'real'
              ? `MinerU ${health.mineruVersion}`
              : t(locale, 'noEngine');

  const needsSetupBadge =
    sidecarInfo.status === 'needs_setup' ||
    sidecarInfo.status === 'error' ||
    engineBadge === t(locale, 'noEngine');

  const statusMeta = !activeTask
    ? t(locale, 'dropHint')
    : activeTask.status === 'completed'
      ? `${activeTask.pageCount || 1} 页 · 解析完成${activeTask.durationMs ? ` (${formatDuration(activeTask.durationMs)})` : ''}`
      : activeTask.status === 'processing'
        ? `${activeTask.pageCount || 1} 页 · 解析中 ${activeTask.progress}%`
        : activeTask.status === 'failed'
          ? '解析失败'
          : '队列等待中';

  return (
    <header
      data-tauri-drag-region
      className="h-12 shrink-0 flex items-center justify-between gap-3 px-4 bg-white/90 dark:bg-surface-panel/95 backdrop-blur-md border-b border-gray-200 dark:border-surface-border z-30"
    >
      {/* Left: sidebar toggle + logo */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          className="p-1.5 rounded-md text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-100 dark:hover:bg-white/5 transition"
          title={sidebarCollapsed ? '展开左侧队列' : '收起左侧队列'}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="h-4 w-px bg-gray-200 dark:bg-surface-border" />

        <div className="flex items-center gap-2.5">
          <PrismDocLogo className="w-6 h-6 shrink-0 shadow-sm shadow-brand-500/20 rounded-md" />
          <span className="font-semibold text-sm tracking-tight text-gray-900 dark:text-white">
            PrismDoc
          </span>
          <button
            type="button"
            onClick={() =>
              needsSetupBadge ? setOnboardingOpen(true) : setSettingsOpen(true)
            }
            className={`text-[11px] font-medium px-1.5 py-0.5 rounded border transition ${
              needsSetupBadge
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/25'
                : 'bg-gray-100 text-gray-600 dark:bg-white/5 dark:text-gray-300 border-gray-200/80 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20'
            }`}
            title={needsSetupBadge ? '点击打开新手引导完成配置' : '点击打开设置'}
          >
            {engineBadge}
          </button>
        </div>
      </div>

      {/* Center: active document breadcrumb pill */}
      <div className="hidden lg:flex items-center gap-2 min-w-0 max-w-[420px] text-xs text-gray-500 dark:text-gray-400 bg-gray-100/70 dark:bg-white/[0.03] px-3 py-1 rounded-full border border-gray-200/70 dark:border-surface-border">
        <FileText className="w-3.5 h-3.5 text-brand-500 shrink-0" />
        <span className="font-medium text-gray-700 dark:text-gray-200 truncate">
          {activeTask ? activeTask.fileName : t(locale, 'noDoc')}
        </span>
        <span className="text-gray-300 dark:text-gray-600 shrink-0">•</span>
        <span className="shrink-0 whitespace-nowrap">{statusMeta}</span>
      </div>

      {/* Right: Ctrl+K palette + optional update pill + locale + theme + settings */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white bg-gray-100/80 dark:bg-white/[0.04] hover:bg-gray-200/70 dark:hover:bg-white/10 border border-gray-200/70 dark:border-surface-border transition"
          title="打开命令面板 (Ctrl+K)"
        >
          <Command className="w-3 h-3" />
          <span className="font-mono text-[11px]">Ctrl+K</span>
        </button>

        {updateAvailableVersion && (
          <button
            onClick={() => void installAppUpdate()}
            disabled={updateInstalling}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500 hover:text-white border border-emerald-500/30 transition"
            title={`点击下载并安装 PrismDoc v${updateAvailableVersion}`}
          >
            <ArrowUpCircle className="w-3.5 h-3.5" />
            <span>
              {updateInstalling
                ? `${t(locale, 'updatingPrefix')}${updateProgress}%`
                : `${t(locale, 'upgradePrefix')}${updateAvailableVersion}`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={toggleLocale}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-white/5 border border-transparent hover:border-gray-200 dark:hover:border-surface-border transition"
          title="切换界面语言 (中文 / English)"
        >
          <Globe className="w-3.5 h-3.5" />
          <span className="font-mono text-[11px]">
            {locale === 'zh' ? 'EN' : '中'}
          </span>
        </button>

        <button
          onClick={toggleTheme}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-300 dark:hover:text-white dark:hover:bg-white/5 border border-transparent hover:border-gray-200 dark:hover:border-surface-border transition"
          title="切换深浅色主题"
        >
          {theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
          <span className="hidden sm:inline">
            {theme === 'dark'
              ? t(locale, 'lightMode')
              : t(locale, 'darkMode')}
          </span>
        </button>

        <button
          onClick={() => setSettingsOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-900 text-white hover:bg-gray-800 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white border border-transparent dark:border-white/10 shadow-sm transition"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>{t(locale, 'settings')}</span>
        </button>
      </div>
    </header>
  );
}
