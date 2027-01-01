import { useRef } from 'react';
import { PageCanvas } from '@/components/canvas/PageCanvas';
import { PreviewPane } from '@/components/preview/PreviewPane';
import { TaskList } from '@/components/sidebar/TaskList';
import { useAppStore } from '@/store/useAppStore';

export function SplitWorkspace() {
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const setRightPaneWidthPercent = useAppStore(
    (s) => s.setRightPaneWidthPercent,
  );
  const mainRef = useRef<HTMLElement>(null);

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = mainRef.current;
    if (!container) return;

    const onMove = (moveEv: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const fromRight = rect.right - moveEv.clientX;
      const pct = (fromRight / rect.width) * 100;
      setRightPaneWidthPercent(pct);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };

    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <main ref={mainRef} className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
      {!sidebarCollapsed && <TaskList />}
      <PageCanvas />
      <div
        onMouseDown={handleResizeStart}
        className="w-1 cursor-col-resize bg-transparent hover:bg-brand-500/40 active:bg-brand-500/60 transition-colors shrink-0 -ml-0.5 z-10"
        title="拖拽调整右侧预览宽度"
      />
      <PreviewPane />
    </main>
  );
}
