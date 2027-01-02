import { useEffect } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { CollectionChatModal } from '@/components/collection/CollectionChatModal';
import { CommandPalette } from '@/components/command/CommandPalette';
import { SplitWorkspace } from '@/components/layout/SplitWorkspace';
import { StatusBanner } from '@/components/layout/StatusBanner';
import { TopBar } from '@/components/layout/TopBar';
import { OnboardingModal } from '@/components/onboarding/OnboardingModal';
import { SettingsDrawer } from '@/components/settings/SettingsDrawer';
import { useAppStore } from '@/store/useAppStore';

export function App() {
  const initSidecar = useAppStore((s) => s.initSidecar);
  const checkSidecarHealth = useAppStore((s) => s.checkSidecarHealth);
  const checkForUpdates = useAppStore((s) => s.checkForUpdates);
  const toastMessage = useAppStore((s) => s.toastMessage);

  useEffect(() => {
    void initSidecar();
    const healthTimer = window.setInterval(() => {
      void checkSidecarHealth();
    }, 10000);
    const updateTimer = window.setTimeout(() => {
      void checkForUpdates(true);
    }, 5000);
    return () => {
      window.clearInterval(healthTimer);
      window.clearTimeout(updateTimer);
    };
  }, [initSidecar, checkSidecarHealth, checkForUpdates]);

  return (
    <div className="h-screen w-screen flex flex-col bg-gray-50 text-gray-900 dark:bg-surface-dark dark:text-gray-100 overflow-hidden">
      <TopBar />
      <StatusBanner />
      <SplitWorkspace />
      <SettingsDrawer />
      <OnboardingModal />
      <CollectionChatModal />
      <CommandPalette />

      {/* Bottom-center pill Toast */}
      {toastMessage && (() => {
        const isErrorToast = /失败|错误|异常|未找到|HTTP\s*[45]\d\d/i.test(toastMessage);
        return (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-4 w-full flex justify-center">
            <div className="toast-enter flex items-start gap-2 px-4 py-2.5 rounded-2xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-medium shadow-xl max-w-[680px]">
              {isErrorToast ? (
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 text-rose-400 dark:text-rose-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 text-emerald-400 dark:text-emerald-600 shrink-0" />
              )}
              <span className="break-words whitespace-pre-wrap leading-relaxed line-clamp-3">
                {toastMessage}
              </span>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default App;
