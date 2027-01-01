from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

ParseTier = Literal["flash", "basic", "standard", "advanced"]
InferenceBackend = Literal["auto", "cuda", "mps", "cpu", "remote_http"]
TaskStatus = Literal["queued", "processing", "completed", "failed"]
BlockType = Literal["title", "text", "formula", "table", "figure"]


class ParseConfig(BaseModel):
    tier: ParseTier = "standard"
    backend: InferenceBackend = "auto"
    remote_base_url: Optional[str] = Field(default=None, alias="remoteBaseUrl")
    remote_api_key: Optional[str] = Field(default=None, alias="remoteApiKey")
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


class TaskItem(BaseModel):
    id: str
    file_name: str = Field(alias="fileName")
    file_path: str = Field(alias="filePath")
    file_size_bytes: int = Field(alias="fileSizeBytes")
    page_count: int = Field(default=0, alias="pageCount")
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
