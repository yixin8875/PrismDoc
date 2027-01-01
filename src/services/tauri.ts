import { invoke } from '@tauri-apps/api/core';
import type { SidecarInfo } from '@/types/types';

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
