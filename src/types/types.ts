export type ParseTier = 'flash' | 'basic' | 'standard' | 'advanced';

export type InferenceBackend =
  | 'auto'
  | 'cuda'
  | 'mps'
  | 'cpu'
  | 'mineru_api'
  | 'remote_http';

export type TaskStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type BlockType = 'title' | 'text' | 'formula' | 'table' | 'figure';

export interface AiPromptTemplate {
  id: string;
  name: string;
  description: string;
  prompt: string;
  outputFormat: 'markdown' | 'json';
}

export type ReocrMode = 'auto' | 'formula' | 'table' | 'text';

export interface RegionReocrResponse {
  taskId: string;
  blockId: string;
  engine: string;
  block: ParsedBlock;
  document: ParsedDocument;
}

export interface ParseConfig {
  tier: ParseTier;
  backend: InferenceBackend;
  remoteBaseUrl?: string;
  remoteApiKey?: string;
  apiChunkMaxPages?: number;
  apiConcurrency?: number;
  smartRoutingEnabled?: boolean;
  smartRoutingPageThreshold?: number;
  watchEnabled?: boolean;
  watchDir?: string;
  aiBaseUrl?: string;
  aiApiKey?: string;
  aiModel?: string;
  aiTemplates?: AiPromptTemplate[];
  autoPipelineEnabled?: boolean;
  autoPipelineTemplateId?: string | null;
  autoPipelineAutoExport?: 'none' | 'md' | 'bilingual_md' | 'docx' | 'obsidian';
  embeddingEnabled?: boolean;
  embeddingBaseUrl?: string;
  embeddingApiKey?: string;
  embeddingModel?: string;
  webhookEnabled?: boolean;
  webhookUrl?: string;
  webhookSecret?: string;
  webhookHeaderName?: string;
  webhookHeaderValue?: string;
  webhookIncludeRagChunks?: boolean;
  obsidianVaultDir?: string;
  obsidianSubfolder?: string;
  notionApiKey?: string;
  notionParentPageId?: string;
  feishuWebhookUrl?: string;
  feishuWebhookSecret?: string;
  imageHostEnabled?: boolean;
  imageHostEndpoint?: string;
  imageHostBucket?: string;
  imageHostRegion?: string;
  imageHostAccessKey?: string;
  imageHostSecretKey?: string;
  imageHostPublicUrl?: string;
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
  pageRange?: string;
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
  translatedContent?: string | null;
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

export interface SidecarInfo {
  baseUrl: string;
  status: 'starting' | 'ready' | 'needs_setup' | 'error';
  message?: string;
}

export interface ModelRepoStatus {
  name: string;
  tier: string;
  description: string;
  installed: boolean;
  path: string;
  sizeMb: number;
}

export interface ModelsStatusResponse {
  baseDir: string;
  smallBackend: string;
  vlmEngine: string;
  downloading: boolean;
  downloadProgress?: number;
  downloadedMb?: number;
  downloadMessage?: string;
  downloadError?: string;
  downloadLogs?: string[];
  allRequiredReady?: boolean;
  repos: ModelRepoStatus[];
}

export interface GlobalSearchHit {
  taskId: string;
  fileName: string;
  blockId: string;
  pageIndex: number;
  blockType: BlockType;
  snippet: string;
  score?: number;
  matchType?: 'keyword' | 'semantic' | 'hybrid';
}

export interface SemanticIndexStats {
  indexedBlocks: number;
  indexedTasks: number;
  model?: string | null;
}

export interface CollectionCitation {
  docRef: string;
  taskId: string;
  fileName: string;
  blockId: string;
  pageIndex: number;
  blockType: BlockType;
  snippet: string;
}

export interface CollectionChatResponse {
  model: string;
  reply: string;
  citations: CollectionCitation[];
  truncated: boolean;
}

export interface WebhookTestResponse {
  ok: boolean;
  statusCode: number;
  message: string;
}

export interface ConnectivityCheckItem {
  name: string;
  url: string;
  status: 'ok' | 'error' | 'unconfigured';
  latencyMs?: number;
  detail: string;
}

export interface DiagnosticsReport {
  appVersion: string;
  pythonVersion: string;
  pythonExecutable: string;
  platform: string;
  mineruMode: 'mock' | 'real';
  mineruVersion: string;
  device: string;
  deviceName: string;
  dataDir: string;
  cacheDir: string;
  outputDir: string;
  modelDir: string;
  cacheSizeMb: number;
  outputsSizeMb: number;
  modelsSizeMb: number;
  dbSizeMb: number;
  tasksTotal: number;
  tasksCompleted: number;
  tasksFailed: number;
  indexedTasks: number;
  indexedBlocks: number;
  recentLogs: string[];
}

export interface CacheClearResponse {
  freedMb: number;
  removedFiles: number;
  message: string;
}

export interface WatchStatusResponse {
  enabled: boolean;
  watchDir: string;
  trackedFilesCount: number;
  lastIngestedFile?: string;
}

export type AiAction = 'summarize' | 'translate' | 'extract_json' | 'custom';

export interface AiProcessResponse {
  action: AiAction;
  model: string;
  content: string;
  truncated: boolean;
}

export interface McpConfigResponse {
  pythonPath: string;
  serverScript: string;
  mcpJson: Record<string, unknown>;
}

export interface TranslateBlocksResponse {
  taskId: string;
  model: string;
  targetLang: string;
  translatedCount: number;
  skippedCount: number;
  totalCandidates: number;
  blocks: ParsedBlock[];
}

export interface RuntimeStatus {
  platform: string;
  sidecarScriptFound: boolean;
  sidecarDir: string;
  uvFound: boolean;
  uvPath?: string;
  pythonFound: boolean;
  pythonPath?: string;
  venvReady: boolean;
  mineruInstalled: boolean;
  managedVenvDir: string;
  defaultVenvDir: string;
  configuredModelDir: string;
  defaultModelDir: string;
  needsSetup: boolean;
}

export interface RuntimeBootstrapEvent {
  step: string;
  progress: number;
  log: string;
  done: boolean;
  error?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatCitation {
  blockId: string;
  pageIndex: number;
  blockType: BlockType;
  snippet: string;
}

export interface AiChatResponse {
  model: string;
  reply: string;
  citations: ChatCitation[];
  truncated: boolean;
}

export type PublishTarget = 'obsidian' | 'notion' | 'feishu';

export interface PublishResponse {
  target: PublishTarget;
  message: string;
  url?: string;
  filePath?: string;
  uploadedImages: number;
}
