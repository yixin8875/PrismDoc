export type ParseTier = 'flash' | 'basic' | 'standard' | 'advanced';

export type InferenceBackend = 'auto' | 'cuda' | 'mps' | 'cpu' | 'remote_http';

export type TaskStatus = 'queued' | 'processing' | 'completed' | 'failed';

export type BlockType = 'title' | 'text' | 'formula' | 'table' | 'figure';

export interface ParseConfig {
  tier: ParseTier;
  backend: InferenceBackend;
  remoteBaseUrl?: string;
  remoteApiKey?: string;
  enableFormula: boolean;
  enableTable: boolean;
  extractImages: boolean;
  ocrLang: 'auto' | 'ch' | 'en' | 'multi';
  outputDir: string;
  modelDir: string;
}

export interface TaskItem {
  id: string;
  fileName: string;
  filePath: string;
  fileSizeBytes: number;
  pageCount: number;
  tier: ParseTier;
  status: TaskStatus;
  stage?: string;
  progress: number; // 0 - 100
  durationMs?: number;
  errorMessage?: string;
  outputDir?: string;
  createdAt: string;
}

export interface ParsedBlock {
  id: string;
  pageIndex: number; // 1-based
  type: BlockType;
  /** 归一化坐标 [x1, y1, x2, y2]，范围 0.0 ~ 1.0 */
  bbox: [number, number, number, number];
  content: string;
  rawLatex?: string;
  rawHtml?: string;
  imageUrl?: string;
}

export interface ParsedDocument {
  taskId: string;
  pageCount: number;
  fullMarkdown: string;
  blocks: ParsedBlock[];
  rawJson: Record<string, unknown>;
}

export interface SidecarHealth {
  status: 'ok' | 'error';
  mineruVersion: string;
  device: string;
  deviceName: string;
  mode: 'mock' | 'real';
}
