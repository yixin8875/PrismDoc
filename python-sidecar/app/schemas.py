from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

ParseTier = Literal["flash", "basic", "standard", "advanced"]
InferenceBackend = Literal["auto", "cuda", "mps", "cpu", "mineru_api", "remote_http"]
TaskStatus = Literal["queued", "processing", "completed", "failed", "cancelled"]
BlockType = Literal["title", "text", "formula", "table", "figure"]


class AiPromptTemplate(BaseModel):
    id: str
    name: str
    description: str = ""
    prompt: str
    output_format: Literal["markdown", "json"] = Field(
        default="markdown", alias="outputFormat"
    )

    model_config = {"populate_by_name": True}


def default_ai_templates() -> list[AiPromptTemplate]:
    return [
        AiPromptTemplate(
            id="paper-card",
            name="论文精读卡",
            description="研究背景、核心创新、方法架构与实验结论",
            outputFormat="markdown",
            prompt=(
                "请基于文档内容生成一份标准「论文精读卡」，包含：\n"
                "1. **研究问题与痛点**\n"
                "2. **核心创新点（3条以内）**\n"
                "3. **方法与核心公式拆解**\n"
                "4. **主要实验结果与对比指标**\n"
                "5. **局限性与可复现/落地启发**"
            ),
        ),
        AiPromptTemplate(
            id="finance-metrics",
            name="财报关键指标表",
            description="营收、利润、毛利率、增速与风险结构化抽取",
            outputFormat="json",
            prompt=(
                "请从文档中抽取核心财务与业务指标，仅输出合法 JSON 代码块（```json ... ```），包含字段：\n"
                "- `company_or_subject`: 主体名称\n"
                "- `period`: 报告期\n"
                "- `metrics`: 数组，每项含 `name`、`value`、`yoy_change`、`note`\n"
                "- `highlights`: 核心亮点数组\n"
                "- `risks`: 风险提示数组"
            ),
        ),
        AiPromptTemplate(
            id="contract-review",
            name="合同风险点审查",
            description="权利义务、付款违约、知识产权与隐性风险清单",
            outputFormat="markdown",
            prompt=(
                "请以法务审查视角梳理这份文档中的关键条款与潜在风险，输出：\n"
                "1. **签约主体与标的概要**\n"
                "2. **金额、付款节点与交付验收条件**\n"
                "3. **高风险条款清单（违约责任/单方解约/免责/管辖地）**\n"
                "4. **建议修改意见**"
            ),
        ),
    ]


class ParseConfig(BaseModel):
    tier: ParseTier = "standard"
    backend: InferenceBackend = "auto"
    remote_base_url: Optional[str] = Field(default=None, alias="remoteBaseUrl")
    remote_api_key: Optional[str] = Field(default=None, alias="remoteApiKey")
    api_chunk_max_pages: int = Field(default=200, alias="apiChunkMaxPages")
    api_concurrency: int = Field(default=2, alias="apiConcurrency")
    # Stage 2: Smart routing (local GPU vs remote MinerU API)
    smart_routing_enabled: bool = Field(default=False, alias="smartRoutingEnabled")
    smart_routing_page_threshold: int = Field(default=30, alias="smartRoutingPageThreshold")
    # Stage 2: Watch folder auto-ingestion
    watch_enabled: bool = Field(default=False, alias="watchEnabled")
    watch_dir: str = Field(default="", alias="watchDir")
    # Stage 3: OpenAI-compatible AI assistant settings
    ai_base_url: str = Field(default="https://api.openai.com/v1", alias="aiBaseUrl")
    ai_api_key: Optional[str] = Field(default=None, alias="aiApiKey")
    ai_model: str = Field(default="gpt-4o-mini", alias="aiModel")
    # v0.4.0: Custom Prompt Template Library & Automated Post-Processing Pipeline
    ai_templates: list[AiPromptTemplate] = Field(
        default_factory=default_ai_templates, alias="aiTemplates"
    )
    auto_pipeline_enabled: bool = Field(default=False, alias="autoPipelineEnabled")
    auto_pipeline_template_id: Optional[str] = Field(
        default=None, alias="autoPipelineTemplateId"
    )
    auto_pipeline_auto_export: Literal[
        "none", "md", "bilingual_md", "docx", "obsidian"
    ] = Field(default="none", alias="autoPipelineAutoExport")
    # v0.5.0: Local Hybrid Semantic Search (SQLite Vector Embeddings)
    embedding_enabled: bool = Field(default=False, alias="embeddingEnabled")
    embedding_base_url: str = Field(default="", alias="embeddingBaseUrl")
    embedding_api_key: Optional[str] = Field(default=None, alias="embeddingApiKey")
    embedding_model: str = Field(
        default="text-embedding-3-small", alias="embeddingModel"
    )
    # v0.5.0: Generic Webhook Callback (Dify / RAGFlow / FastGPT / n8n)
    webhook_enabled: bool = Field(default=False, alias="webhookEnabled")
    webhook_url: str = Field(default="", alias="webhookUrl")
    webhook_secret: Optional[str] = Field(default=None, alias="webhookSecret")
    webhook_header_name: str = Field(default="", alias="webhookHeaderName")
    webhook_header_value: Optional[str] = Field(default=None, alias="webhookHeaderValue")
    webhook_include_rag_chunks: bool = Field(
        default=True, alias="webhookIncludeRagChunks"
    )
    # v0.3.0: Knowledge base direct push & S3/R2/OSS image hosting
    obsidian_vault_dir: str = Field(default="", alias="obsidianVaultDir")
    obsidian_subfolder: str = Field(default="PrismDoc", alias="obsidianSubfolder")
    notion_api_key: Optional[str] = Field(default=None, alias="notionApiKey")
    notion_parent_page_id: Optional[str] = Field(default=None, alias="notionParentPageId")
    feishu_webhook_url: Optional[str] = Field(default=None, alias="feishuWebhookUrl")
    feishu_webhook_secret: Optional[str] = Field(default=None, alias="feishuWebhookSecret")
    image_host_enabled: bool = Field(default=False, alias="imageHostEnabled")
    image_host_endpoint: str = Field(default="", alias="imageHostEndpoint")
    image_host_bucket: str = Field(default="", alias="imageHostBucket")
    image_host_region: str = Field(default="auto", alias="imageHostRegion")
    image_host_access_key: Optional[str] = Field(default=None, alias="imageHostAccessKey")
    image_host_secret_key: Optional[str] = Field(default=None, alias="imageHostSecretKey")
    image_host_public_url: str = Field(default="", alias="imageHostPublicUrl")
    enable_formula: bool = Field(default=True, alias="enableFormula")
    enable_table: bool = Field(default=True, alias="enableTable")
    extract_images: bool = Field(default=True, alias="extractImages")
    ocr_lang: Literal["auto", "ch", "en", "multi"] = Field(default="auto", alias="ocrLang")
    output_dir: str = Field(default="", alias="outputDir")
    model_dir: str = Field(default="", alias="modelDir")

    model_config = {"populate_by_name": True}


class CreateTaskRequest(BaseModel):
    file_paths: list[str]
    config_override: Optional[dict[str, Any]] = None
    page_range: Optional[str] = Field(default=None, alias="pageRange")

    model_config = {"populate_by_name": True}


class RetryTaskRequest(BaseModel):
    page_range: Optional[str] = Field(default=None, alias="pageRange")
    resume_chunks: bool = Field(default=True, alias="resumeChunks")

    model_config = {"populate_by_name": True}


class UpdateBlockRequest(BaseModel):
    content: str
    translated_content: Optional[str] = Field(default=None, alias="translatedContent")
    raw_latex: Optional[str] = Field(default=None, alias="rawLatex")
    raw_html: Optional[str] = Field(default=None, alias="rawHtml")

    model_config = {"populate_by_name": True}


class TaskItem(BaseModel):
    id: str
    file_name: str = Field(alias="fileName")
    file_path: str = Field(alias="filePath")
    file_size_bytes: int = Field(alias="fileSizeBytes")
    page_count: int = Field(default=0, alias="pageCount")
    page_range: Optional[str] = Field(default=None, alias="pageRange")
    tier: ParseTier = "standard"
    status: TaskStatus = "queued"
    stage: Optional[str] = None
    progress: int = 0
    duration_ms: Optional[int] = Field(default=None, alias="durationMs")
    error_message: Optional[str] = Field(default=None, alias="errorMessage")
    output_dir: Optional[str] = Field(default=None, alias="outputDir")
    created_at: str = Field(alias="createdAt")

    model_config = {"populate_by_name": True}


class ParsedBlock(BaseModel):
    id: str
    page_index: int = Field(alias="pageIndex")  # 1-based
    type: BlockType
    bbox: tuple[float, float, float, float]  # normalized [x1, y1, x2, y2] in 0.0..1.0
    content: str
    translated_content: Optional[str] = Field(default=None, alias="translatedContent")
    raw_latex: Optional[str] = Field(default=None, alias="rawLatex")
    raw_html: Optional[str] = Field(default=None, alias="rawHtml")
    image_url: Optional[str] = Field(default=None, alias="imageUrl")

    model_config = {"populate_by_name": True}


class ParsedDocument(BaseModel):
    task_id: str = Field(alias="taskId")
    page_count: int = Field(alias="pageCount")
    full_markdown: str = Field(alias="fullMarkdown")
    blocks: list[ParsedBlock]
    raw_json: dict[str, Any] = Field(alias="rawJson")

    model_config = {"populate_by_name": True}


class SidecarHealth(BaseModel):
    status: Literal["ok", "error"] = "ok"
    mineru_version: str = Field(alias="mineruVersion")
    device: str
    device_name: str = Field(alias="deviceName")
    mode: Literal["mock", "real"]

    model_config = {"populate_by_name": True}


class ModelRepoStatus(BaseModel):
    name: str
    tier: str
    description: str
    installed: bool
    path: str
    size_mb: float = Field(alias="sizeMb")

    model_config = {"populate_by_name": True}


class ModelsStatusResponse(BaseModel):
    base_dir: str = Field(alias="baseDir")
    small_backend: str = Field(alias="smallBackend")
    vlm_engine: str = Field(alias="vlmEngine")
    downloading: bool = False
    download_progress: int = Field(default=0, alias="downloadProgress")
    downloaded_mb: float = Field(default=0.0, alias="downloadedMb")
    download_message: Optional[str] = Field(default=None, alias="downloadMessage")
    download_error: Optional[str] = Field(default=None, alias="downloadError")
    download_logs: list[str] = Field(default_factory=list, alias="downloadLogs")
    all_required_ready: bool = Field(default=False, alias="allRequiredReady")
    repos: list[ModelRepoStatus]

    model_config = {"populate_by_name": True}


class ModelDownloadRequest(BaseModel):
    tier: Literal["basic", "standard"] = "standard"
    source: Literal["modelscope", "huggingface", "auto"] = "modelscope"


class BatchExportRequest(BaseModel):
    task_ids: list[str] = Field(alias="taskIds")
    format: Literal["md", "md_embedded", "rag_jsonl", "json"] = "md"

    model_config = {"populate_by_name": True}


class GlobalSearchHit(BaseModel):
    task_id: str = Field(alias="taskId")
    file_name: str = Field(alias="fileName")
    block_id: str = Field(alias="blockId")
    page_index: int = Field(alias="pageIndex")
    block_type: BlockType = Field(alias="blockType")
    snippet: str
    score: Optional[float] = None
    match_type: Literal["keyword", "semantic", "hybrid"] = Field(
        default="keyword", alias="matchType"
    )

    model_config = {"populate_by_name": True}


class SemanticIndexStats(BaseModel):
    indexed_blocks: int = Field(alias="indexedBlocks")
    indexed_tasks: int = Field(alias="indexedTasks")
    model: Optional[str] = None

    model_config = {"populate_by_name": True}


class WatchStatusResponse(BaseModel):
    enabled: bool
    watch_dir: str = Field(alias="watchDir")
    tracked_files_count: int = Field(alias="trackedFilesCount")
    last_ingested_file: Optional[str] = Field(default=None, alias="lastIngestedFile")

    model_config = {"populate_by_name": True}


AiAction = Literal["summarize", "translate", "extract_json", "custom"]


class AiProcessRequest(BaseModel):
    action: AiAction = "summarize"
    prompt: Optional[str] = None
    target_lang: Optional[str] = Field(default="zh", alias="targetLang")

    model_config = {"populate_by_name": True}


class AiProcessResponse(BaseModel):
    action: AiAction
    model: str
    content: str
    truncated: bool = False

    model_config = {"populate_by_name": True}


class McpConfigResponse(BaseModel):
    python_path: str = Field(alias="pythonPath")
    server_script: str = Field(alias="serverScript")
    mcp_json: dict[str, Any] = Field(alias="mcpJson")

    model_config = {"populate_by_name": True}


class TranslateBlocksRequest(BaseModel):
    target_lang: str = Field(default="zh", alias="targetLang")
    page_index: Optional[int] = Field(default=None, alias="pageIndex")
    block_ids: Optional[list[str]] = Field(default=None, alias="blockIds")
    overwrite: bool = False

    model_config = {"populate_by_name": True}


class TranslateBlocksResponse(BaseModel):
    task_id: str = Field(alias="taskId")
    model: str
    target_lang: str = Field(alias="targetLang")
    translated_count: int = Field(alias="translatedCount")
    skipped_count: int = Field(alias="skippedCount")
    total_candidates: int = Field(alias="totalCandidates")
    blocks: list[ParsedBlock]

    model_config = {"populate_by_name": True}


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ChatCitation(BaseModel):
    block_id: str = Field(alias="blockId")
    page_index: int = Field(alias="pageIndex")
    block_type: BlockType = Field(alias="blockType")
    snippet: str

    model_config = {"populate_by_name": True}


class AiChatRequest(BaseModel):
    messages: list[ChatMessage]


class AiChatResponse(BaseModel):
    model: str
    reply: str
    citations: list[ChatCitation]
    truncated: bool = False


PublishTarget = Literal["obsidian", "notion", "feishu"]


class PublishRequest(BaseModel):
    target: PublishTarget
    include_bilingual: bool = Field(default=True, alias="includeBilingual")
    upload_images: bool = Field(default=False, alias="uploadImages")

    model_config = {"populate_by_name": True}


class PublishResponse(BaseModel):
    target: PublishTarget
    message: str
    url: Optional[str] = None
    file_path: Optional[str] = Field(default=None, alias="filePath")
    uploaded_images: int = Field(default=0, alias="uploadedImages")

    model_config = {"populate_by_name": True}


ReocrMode = Literal["auto", "formula", "table", "text"]


class RegionReocrRequest(BaseModel):
    page_index: int = Field(alias="pageIndex", ge=1)
    bbox: tuple[float, float, float, float]
    mode: ReocrMode = "auto"
    target_block_id: Optional[str] = Field(default=None, alias="targetBlockId")

    model_config = {"populate_by_name": True}


class RegionReocrResponse(BaseModel):
    task_id: str = Field(alias="taskId")
    block_id: str = Field(alias="blockId")
    engine: str
    block: ParsedBlock
    document: ParsedDocument

    model_config = {"populate_by_name": True}


class CollectionChatRequest(BaseModel):
    task_ids: list[str] = Field(alias="taskIds")
    messages: list[ChatMessage]

    model_config = {"populate_by_name": True}


class CollectionCitation(BaseModel):
    doc_ref: str = Field(alias="docRef")
    task_id: str = Field(alias="taskId")
    file_name: str = Field(alias="fileName")
    block_id: str = Field(alias="blockId")
    page_index: int = Field(alias="pageIndex")
    block_type: BlockType = Field(alias="blockType")
    snippet: str

    model_config = {"populate_by_name": True}


class CollectionChatResponse(BaseModel):
    model: str
    reply: str
    citations: list[CollectionCitation]
    truncated: bool = False


class WebhookTestResponse(BaseModel):
    ok: bool
    status_code: int = Field(alias="statusCode")
    message: str

    model_config = {"populate_by_name": True}


class ConnectivityCheckItem(BaseModel):
    name: str
    url: str
    status: Literal["ok", "error", "unconfigured"]
    latency_ms: Optional[int] = Field(default=None, alias="latencyMs")
    detail: str

    model_config = {"populate_by_name": True}


class DiagnosticsReport(BaseModel):
    app_version: str = Field(alias="appVersion")
    python_version: str = Field(alias="pythonVersion")
    python_executable: str = Field(alias="pythonExecutable")
    platform: str
    mineru_mode: Literal["mock", "real"] = Field(alias="mineruMode")
    mineru_version: str = Field(alias="mineruVersion")
    device: str
    device_name: str = Field(alias="deviceName")
    data_dir: str = Field(alias="dataDir")
    cache_dir: str = Field(alias="cacheDir")
    output_dir: str = Field(alias="outputDir")
    model_dir: str = Field(alias="modelDir")
    cache_size_mb: float = Field(alias="cacheSizeMb")
    outputs_size_mb: float = Field(alias="outputsSizeMb")
    models_size_mb: float = Field(alias="modelsSizeMb")
    db_size_mb: float = Field(alias="dbSizeMb")
    tasks_total: int = Field(alias="tasksTotal")
    tasks_completed: int = Field(alias="tasksCompleted")
    tasks_failed: int = Field(alias="tasksFailed")
    indexed_tasks: int = Field(alias="indexedTasks")
    indexed_blocks: int = Field(alias="indexedBlocks")
    recent_logs: list[str] = Field(alias="recentLogs")

    model_config = {"populate_by_name": True}


class CacheClearResponse(BaseModel):
    freed_mb: float = Field(alias="freedMb")
    removed_files: int = Field(alias="removedFiles")
    message: str

    model_config = {"populate_by_name": True}
