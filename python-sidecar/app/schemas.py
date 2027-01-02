from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

ParseTier = Literal["flash", "basic", "standard", "advanced"]
InferenceBackend = Literal["auto", "cuda", "mps", "cpu", "mineru_api", "remote_http"]
TaskStatus = Literal["queued", "processing", "completed", "failed", "cancelled"]
BlockType = Literal["title", "text", "formula", "table", "figure"]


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
    download_message: Optional[str] = Field(default=None, alias="downloadMessage")
    download_error: Optional[str] = Field(default=None, alias="downloadError")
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
