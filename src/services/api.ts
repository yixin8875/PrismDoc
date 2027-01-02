import type {
  AiAction,
  AiChatResponse,
  AiProcessResponse,
  CacheClearResponse,
  ChatMessage,
  CollectionChatResponse,
  ConnectivityCheckItem,
  DiagnosticsReport,
  GlobalSearchHit,
  McpConfigResponse,
  ModelsStatusResponse,
  ParseConfig,
  ParsedDocument,
  PublishResponse,
  PublishTarget,
  RegionReocrResponse,
  ReocrMode,
  SemanticIndexStats,
  SidecarHealth,
  TaskItem,
  TaskStatus,
  TranslateBlocksResponse,
  WatchStatusResponse,
  WebhookTestResponse,
} from '@/types/types';

export type ExportFormat =
  | 'md'
  | 'md_embedded'
  | 'bilingual_md'
  | 'bilingual_html'
  | 'docx'
  | 'rag_jsonl'
  | 'json'
  | 'zip';
export type BatchExportFormat = 'md' | 'md_embedded' | 'rag_jsonl' | 'json';

export interface TaskProgressEvent {
  task_id: string;
  status: TaskStatus;
  stage: string;
  progress: number;
  message: string;
  page_count?: number;
  duration_ms?: number;
}

export class SidecarApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  setBaseUrl(baseUrl: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      ...init,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = (await res.json()) as { detail?: string };
        if (body.detail) detail = body.detail;
      } catch {
        const text = await res.text().catch(() => '');
        if (text) detail = text;
      }
      throw new Error(`HTTP ${res.status}: ${detail}`);
    }
    return (await res.json()) as T;
  }

  async getHealth(): Promise<SidecarHealth> {
    return this.request<SidecarHealth>('/api/health');
  }

  async getConfig(): Promise<ParseConfig> {
    return this.request<ParseConfig>('/api/config');
  }

  async updateConfig(config: ParseConfig): Promise<ParseConfig> {
    return this.request<ParseConfig>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  }

  async listTasks(): Promise<TaskItem[]> {
    return this.request<TaskItem[]>('/api/tasks');
  }

  async createTasks(
    filePaths: string[],
    configOverride?: Partial<ParseConfig>,
    pageRange?: string,
  ): Promise<TaskItem[]> {
    return this.request<TaskItem[]>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        file_paths: filePaths,
        config_override: configOverride ?? null,
        pageRange: pageRange?.trim() || null,
      }),
    });
  }

  async deleteTask(taskId: string): Promise<void> {
    await this.request<{ deleted: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'DELETE',
    });
  }

  async cancelTask(taskId: string): Promise<TaskItem> {
    return this.request<TaskItem>(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST',
    });
  }

  async retryTask(
    taskId: string,
    options?: { pageRange?: string; resumeChunks?: boolean },
  ): Promise<TaskItem> {
    return this.request<TaskItem>(`/api/tasks/${encodeURIComponent(taskId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({
        pageRange: options?.pageRange,
        resumeChunks: options?.resumeChunks ?? true,
      }),
    });
  }

  async updateBlock(
    taskId: string,
    blockId: string,
    content: string,
  ): Promise<ParsedDocument> {
    return this.request<ParsedDocument>(
      `/api/tasks/${encodeURIComponent(taskId)}/blocks/${encodeURIComponent(blockId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ content }),
      },
    );
  }

  async getModelsStatus(): Promise<ModelsStatusResponse> {
    return this.request<ModelsStatusResponse>('/api/models/status');
  }

  async downloadModels(
    tier: 'basic' | 'standard',
    source: 'modelscope' | 'huggingface' | 'auto',
  ): Promise<ModelsStatusResponse> {
    return this.request<ModelsStatusResponse>('/api/models/download', {
      method: 'POST',
      body: JSON.stringify({ tier, source }),
    });
  }

  async getTaskResult(taskId: string): Promise<ParsedDocument> {
    return this.request<ParsedDocument>(`/api/tasks/${encodeURIComponent(taskId)}/result`);
  }

  getPageImageUrl(taskId: string, pageIndex: number, thumbnail = false): string {
    const base = `${this.baseUrl}/api/tasks/${encodeURIComponent(taskId)}/pages/${pageIndex}/image`;
    return thumbnail ? `${base}?thumbnail=true` : base;
  }

  getExportUrl(taskId: string, format: ExportFormat): string {
    return `${this.baseUrl}/api/tasks/${encodeURIComponent(taskId)}/export?format=${format}`;
  }

  async downloadExport(taskId: string, format: ExportFormat): Promise<Blob> {
    const res = await fetch(this.getExportUrl(taskId, format));
    if (!res.ok) {
      throw new Error(`导出失败 (HTTP ${res.status})`);
    }
    return res.blob();
  }

  async batchExport(
    taskIds: string[],
    format: BatchExportFormat,
  ): Promise<Blob> {
    const res = await fetch(`${this.baseUrl}/api/tasks/batch-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskIds, format }),
    });
    if (!res.ok) {
      throw new Error(`批量导出失败 (HTTP ${res.status})`);
    }
    return res.blob();
  }

  async globalSearch(
    query: string,
    limit = 40,
    mode: 'keyword' | 'semantic' | 'hybrid' = 'hybrid',
  ): Promise<GlobalSearchHit[]> {
    const qs = new URLSearchParams({ q: query, limit: String(limit), mode });
    return this.request<GlobalSearchHit[]>(`/api/search?${qs.toString()}`);
  }

  async getSemanticIndexStats(): Promise<SemanticIndexStats> {
    return this.request<SemanticIndexStats>('/api/search/stats');
  }

  async reindexSemanticVectors(): Promise<SemanticIndexStats> {
    return this.request<SemanticIndexStats>('/api/search/reindex', {
      method: 'POST',
    });
  }

  async chatWithCollection(
    taskIds: string[],
    messages: ChatMessage[],
  ): Promise<CollectionChatResponse> {
    return this.request<CollectionChatResponse>('/api/collection/chat', {
      method: 'POST',
      body: JSON.stringify({ taskIds, messages }),
    });
  }

  async testWebhook(): Promise<WebhookTestResponse> {
    return this.request<WebhookTestResponse>('/api/webhook/test', {
      method: 'POST',
    });
  }

  async getDiagnostics(): Promise<DiagnosticsReport> {
    return this.request<DiagnosticsReport>('/api/diagnostics');
  }

  async clearRenderCache(): Promise<CacheClearResponse> {
    return this.request<CacheClearResponse>('/api/diagnostics/clear-cache', {
      method: 'POST',
    });
  }

  async checkConnectivity(): Promise<ConnectivityCheckItem[]> {
    return this.request<ConnectivityCheckItem[]>(
      '/api/diagnostics/check-connectivity',
      { method: 'POST' },
    );
  }

  async getWatchStatus(): Promise<WatchStatusResponse> {
    return this.request<WatchStatusResponse>('/api/watch/status');
  }

  async runTaskAi(
    taskId: string,
    payload: { action: AiAction; prompt?: string; targetLang?: string },
  ): Promise<AiProcessResponse> {
    return this.request<AiProcessResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/ai`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  async translateBlocks(
    taskId: string,
    payload: {
      targetLang?: string;
      pageIndex?: number;
      blockIds?: string[];
      overwrite?: boolean;
    },
  ): Promise<TranslateBlocksResponse> {
    return this.request<TranslateBlocksResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/translate-blocks`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  async chatWithTask(
    taskId: string,
    messages: ChatMessage[],
  ): Promise<AiChatResponse> {
    return this.request<AiChatResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ messages }),
      },
    );
  }

  async publishTask(
    taskId: string,
    payload: {
      target: PublishTarget;
      includeBilingual?: boolean;
      uploadImages?: boolean;
    },
  ): Promise<PublishResponse> {
    return this.request<PublishResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/publish`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  async reocrRegion(
    taskId: string,
    payload: {
      pageIndex: number;
      bbox: [number, number, number, number];
      mode: ReocrMode;
      targetBlockId?: string;
    },
  ): Promise<RegionReocrResponse> {
    return this.request<RegionReocrResponse>(
      `/api/tasks/${encodeURIComponent(taskId)}/reocr-region`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  }

  async getMcpConfig(): Promise<McpConfigResponse> {
    return this.request<McpConfigResponse>('/api/mcp/config');
  }

  resolveAssetUrl(relativeOrAbsolute: string): string {
    if (/^https?:\/\//i.test(relativeOrAbsolute)) {
      return relativeOrAbsolute;
    }
    const clean = relativeOrAbsolute.startsWith('/')
      ? relativeOrAbsolute
      : `/${relativeOrAbsolute}`;
    return `${this.baseUrl}${clean}`;
  }

  subscribeTaskEvents(
    taskId: string,
    onEvent: (event: TaskProgressEvent) => void,
    onError?: () => void,
  ): () => void {
    const url = `${this.baseUrl}/api/tasks/${encodeURIComponent(taskId)}/events`;
    const es = new EventSource(url);

    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as TaskProgressEvent;
        onEvent(parsed);
        if (
          parsed.status === 'completed' ||
          parsed.status === 'failed' ||
          parsed.status === 'cancelled'
        ) {
          es.close();
        }
      } catch {
        // Ignore malformed heartbeat
      }
    };

    es.onerror = () => {
      es.close();
      onError?.();
    };

    return () => {
      es.close();
    };
  }
}
