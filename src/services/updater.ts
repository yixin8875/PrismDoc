import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { isTauriRuntime } from './tauri';

export const APP_VERSION = '0.4.0';

let pendingUpdate: Update | null = null;

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  body?: string;
  date?: string;
}

export async function checkAppUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) {
    return { available: false };
  }
  const update = await check();
  if (!update) {
    pendingUpdate = null;
    return { available: false };
  }
  pendingUpdate = update;
  return {
    available: true,
    version: update.version,
    body: update.body ?? undefined,
    date: update.date ?? undefined,
  };
}

export async function downloadAndInstallUpdate(
  onProgress?: (percent: number) => void,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const target = pendingUpdate ?? (await check());
  if (!target) {
    throw new Error('当前已是最新版本');
  }

  let totalBytes = 0;
  let downloadedBytes = 0;

  await target.downloadAndInstall((event) => {
    if (event.event === 'Started') {
      totalBytes = event.data.contentLength ?? 0;
      onProgress?.(0);
    } else if (event.event === 'Progress') {
      downloadedBytes += event.data.chunkLength;
      if (totalBytes > 0) {
        onProgress?.(Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)));
      }
    } else if (event.event === 'Finished') {
      onProgress?.(100);
    }
  });

  await relaunch();
}
