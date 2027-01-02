import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  RuntimeBootstrapEvent,
  RuntimeStatus,
  SidecarInfo,
} from '@/types/types';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const FALLBACK_DEV_URL =
  import.meta.env.VITE_SIDECAR_URL || 'http://127.0.0.1:8765';

export async function getSidecarInfo(): Promise<SidecarInfo> {
  if (!isTauriRuntime()) {
    return {
      baseUrl: FALLBACK_DEV_URL,
      status: 'ready',
      message: 'Browser dev fallback',
    };
  }
  return invoke<SidecarInfo>('get_sidecar_info');
}

export async function restartSidecar(): Promise<SidecarInfo> {
  if (!isTauriRuntime()) {
    return {
      baseUrl: FALLBACK_DEV_URL,
      status: 'ready',
    };
  }
  return invoke<SidecarInfo>('restart_sidecar');
}

export async function getRuntimeStatus(): Promise<RuntimeStatus> {
  if (!isTauriRuntime()) {
    return {
      platform: 'browser',
      sidecarScriptFound: true,
      sidecarDir: 'python-sidecar',
      uvFound: true,
      pythonFound: true,
      venvReady: true,
      mineruInstalled: true,
      managedVenvDir: 'C:\\Users\\user\\.prismdoc\\.venv',
      defaultVenvDir: 'C:\\Users\\user\\.prismdoc\\.venv',
      configuredModelDir: 'C:\\Users\\user\\.mineru\\models',
      defaultModelDir: 'C:\\Users\\user\\.mineru\\models',
      needsSetup: false,
    };
  }
  return invoke<RuntimeStatus>('get_runtime_status');
}

export async function bootstrapPythonEnv(
  installMineru: boolean,
  mirror: 'cn' | 'pypi' = 'cn',
  options?: { venvDir?: string; modelDir?: string },
): Promise<RuntimeStatus> {
  if (!isTauriRuntime()) {
    throw new Error('仅 Tauri 桌面客户端支持自动初始化本地 Python 环境');
  }
  return invoke<RuntimeStatus>('bootstrap_python_env', {
    installMineru,
    mirror,
    venvDir: options?.venvDir?.trim() || null,
    modelDir: options?.modelDir?.trim() || null,
  });
}

export async function listenRuntimeBootstrap(
  handler: (event: RuntimeBootstrapEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<RuntimeBootstrapEvent>('runtime-bootstrap-event', (e) => {
    handler(e.payload);
  });
}

export async function pickDocuments(): Promise<string[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<string[]>('pick_documents');
}

export async function pickDirectory(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<string | null>('pick_directory');
}

export async function openInFileManager(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  return invoke<void>('open_in_file_manager', { path });
}
