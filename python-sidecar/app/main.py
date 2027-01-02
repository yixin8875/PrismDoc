import asyncio
from contextlib import asynccontextmanager
import importlib.metadata
import io
import json
from pathlib import Path
import platform
import shutil
import subprocess
import sys
from typing import Literal, Optional
from urllib.parse import quote
import zipfile

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse

from .ai_service import (
    run_ai_analysis,
    run_ai_chat,
    run_collection_chat,
    translate_document_blocks,
)
from .config import load_config, save_config
from .diagnostics import (
    build_diagnostics_report,
    check_endpoints_connectivity,
    clear_render_cache,
    install_diagnostics_logging,
)
from .exporters import (
    build_batch_export_zip,
    build_bilingual_html,
    build_bilingual_markdown,
    build_docx_bytes,
    embed_images_as_base64,
    serialize_rag_jsonl,
)
from .publisher import publish_document
from .model_manager import model_manager
from .pdf_renderer import render_page_thumbnail_to_jpeg, render_page_to_png
from .queue_manager import TaskQueueManager
from .reocr_service import reocr_page_region
from .semantic_service import hybrid_search, reindex_all_documents
from .webhook_service import send_test_webhook
from .schemas import (
    AiChatRequest,
    AiChatResponse,
    AiProcessRequest,
    AiProcessResponse,
    BatchExportRequest,
    CacheClearResponse,
    CollectionChatRequest,
    CollectionChatResponse,
    ConnectivityCheckItem,
    CreateTaskRequest,
    DiagnosticsReport,
    GlobalSearchHit,
    McpConfigResponse,
    ModelDownloadRequest,
    ModelsStatusResponse,
    ParseConfig,
    ParsedDocument,
    PublishRequest,
    PublishResponse,
    RegionReocrRequest,
    RegionReocrResponse,
    RetryTaskRequest,
    SemanticIndexStats,
    SidecarHealth,
    TaskItem,
    TranslateBlocksRequest,
    TranslateBlocksResponse,
    UpdateBlockRequest,
    WatchStatusResponse,
    WebhookTestResponse,
)
from .watch_folder import WatchFolderService

queue_manager = TaskQueueManager()
watch_service = WatchFolderService(
    on_new_files=lambda paths: queue_manager.create_tasks(file_paths=paths)
)


def detect_hardware() -> tuple[str, str]:
    """Detect available hardware accelerator (CUDA / MPS / CPU)."""
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            name = torch.cuda.get_device_name(0)
            return "cuda", name
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return "mps", "Apple Silicon MPS"
    except Exception:
        pass

    if shutil.which("nvidia-smi"):
        try:
            out = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
            ).strip()
            if out:
                first_gpu = out.splitlines()[0].strip()
                return "cuda", first_gpu
        except Exception:
            pass

    if platform.system() == "Darwin" and platform.machine() == "arm64":
        return "mps", "Apple Silicon"

    cpu_name = platform.processor() or platform.machine() or "CPU"
    return "cpu", cpu_name


def detect_mineru_version() -> tuple[str, Literal["mock", "real"]]:
    mode = queue_manager.adapter.mode
    try:
        ver = importlib.metadata.version("mineru")
        return ver, mode
    except importlib.metadata.PackageNotFoundError:
        pass

    if shutil.which("mineru"):
        try:
            out = subprocess.check_output(
                ["mineru", "--version"],
                stderr=subprocess.STDOUT,
                text=True,
                timeout=3,
            ).strip()
            ver = out.split()[-1] if out else "cli"
            return ver, mode
        except Exception:
            return "cli", mode

    return "mock-0.1.0", mode


@asynccontextmanager
async def lifespan(_: FastAPI):
    install_diagnostics_logging()
    watch_service.start()
    yield
    watch_service.stop()
    queue_manager.shutdown()


app = FastAPI(
    title="PrismDoc Sidecar",
    version="1.0.3",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health", response_model=SidecarHealth)
def health() -> SidecarHealth:
    device, device_name = detect_hardware()
    mineru_version, mode = detect_mineru_version()
    return SidecarHealth(
        status="ok",
        mineruVersion=mineru_version,
        device=device,
        deviceName=device_name,
        mode=mode,
    )


@app.get("/api/config", response_model=ParseConfig)
def get_config() -> ParseConfig:
    return load_config()


@app.put("/api/config", response_model=ParseConfig)
def put_config(config: ParseConfig) -> ParseConfig:
    return save_config(config)


@app.post("/api/tasks", response_model=list[TaskItem])
def create_tasks(payload: CreateTaskRequest) -> list[TaskItem]:
    if not payload.file_paths:
        raise HTTPException(status_code=400, detail="file_paths 不能为空")
    return queue_manager.create_tasks(
        file_paths=payload.file_paths,
        config_override=payload.config_override,
        page_range=payload.page_range,
    )


@app.get("/api/tasks", response_model=list[TaskItem])
def list_tasks() -> list[TaskItem]:
    return queue_manager.list_tasks()


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: str) -> dict[str, bool]:
    deleted = queue_manager.delete_task(task_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="任务不存在")
    return {"deleted": True}


@app.post("/api/tasks/{task_id}/cancel", response_model=TaskItem)
def cancel_task(task_id: str) -> TaskItem:
    task = queue_manager.cancel_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task


@app.post("/api/tasks/{task_id}/retry", response_model=TaskItem)
def retry_task(
    task_id: str,
    payload: Optional[RetryTaskRequest] = Body(default=None),
) -> TaskItem:
    task = queue_manager.retry_task(
        task_id,
        page_range=payload.page_range if payload is not None else None,
        resume_chunks=payload.resume_chunks if payload is not None else True,
    )
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task


@app.patch("/api/tasks/{task_id}/blocks/{block_id}", response_model=ParsedDocument)
def update_block(
    task_id: str,
    block_id: str,
    payload: UpdateBlockRequest,
) -> ParsedDocument:
    doc = queue_manager.update_block(
        task_id=task_id,
        block_id=block_id,
        content=payload.content,
        raw_latex=payload.raw_latex,
        raw_html=payload.raw_html,
    )
    if not doc:
        raise HTTPException(status_code=404, detail="任务或内容块不存在")
    return doc


@app.get("/api/models/status", response_model=ModelsStatusResponse)
def get_models_status() -> ModelsStatusResponse:
    return model_manager.get_status()


@app.post("/api/models/download", response_model=ModelsStatusResponse)
def trigger_models_download(payload: ModelDownloadRequest) -> ModelsStatusResponse:
    return model_manager.start_download(tier=payload.tier, source=payload.source)


@app.get("/api/tasks/{task_id}/events")
async def task_events(task_id: str) -> StreamingResponse:
    if not queue_manager.get_task(task_id):
        raise HTTPException(status_code=404, detail="任务不存在")
    return StreamingResponse(
        queue_manager.subscribe_events(task_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/tasks/{task_id}/pages/{page_index}/image")
def get_page_image(
    task_id: str,
    page_index: int,
    thumbnail: bool = Query(default=False),
) -> FileResponse:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    if page_index < 1:
        raise HTTPException(status_code=400, detail="page_index 必须 >= 1")
    file_path = Path(task.file_path)
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="源文档不存在")
    try:
        if thumbnail:
            jpg_path = render_page_thumbnail_to_jpeg(task_id, file_path, page_index)
            return FileResponse(jpg_path, media_type="image/jpeg")
        png_path = render_page_to_png(task_id, file_path, page_index)
    except IndexError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"页面渲染失败: {exc}") from exc
    return FileResponse(png_path, media_type="image/png")


ASSET_MIME_TYPES: dict[str, str] = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
}


@app.get("/api/tasks/{task_id}/assets/{asset_path:path}")
def get_task_asset(task_id: str, asset_path: str) -> FileResponse:
    task = queue_manager.get_task(task_id)
    if not task or not task.output_dir:
        raise HTTPException(status_code=404, detail="任务不存在")
    base = Path(task.output_dir).resolve()
    target = (base / asset_path).resolve()
    if not str(target).startswith(str(base)) or not target.is_file():
        raise HTTPException(status_code=404, detail="资源文件不存在")
    media_type = ASSET_MIME_TYPES.get(target.suffix.lower())
    return FileResponse(target, media_type=media_type)


@app.get("/api/tasks/{task_id}/result", response_model=ParsedDocument)
def get_task_result(task_id: str) -> ParsedDocument:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")
    return doc


@app.get("/api/tasks/{task_id}/export")
def export_task(
    task_id: str,
    format: Literal[
        "md",
        "md_embedded",
        "bilingual_md",
        "bilingual_html",
        "docx",
        "rag_jsonl",
        "json",
        "zip",
    ] = Query(default="md"),
) -> Response:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")

    stem = Path(task.file_name).stem or task_id
    out_dir = Path(task.output_dir) if task.output_dir else None

    if format == "md":
        filename = f"{stem}.md"
        return Response(
            content=doc.full_markdown.encode("utf-8"),
            media_type="text/markdown; charset=utf-8",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    if format == "md_embedded":
        filename = f"{stem}_self_contained.md"
        embedded = embed_images_as_base64(doc.full_markdown, out_dir)
        return Response(
            content=embedded.encode("utf-8"),
            media_type="text/markdown; charset=utf-8",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    if format == "bilingual_md":
        filename = f"{stem}_bilingual.md"
        bi_md = build_bilingual_markdown(task, doc, out_dir, embed_images=True)
        return Response(
            content=bi_md.encode("utf-8"),
            media_type="text/markdown; charset=utf-8",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    if format == "bilingual_html":
        filename = f"{stem}_bilingual.html"
        bi_html = build_bilingual_html(task, doc, out_dir)
        return Response(
            content=bi_html.encode("utf-8"),
            media_type="text/html; charset=utf-8",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    if format == "docx":
        filename = f"{stem}.docx"
        docx_bytes = build_docx_bytes(task, doc, out_dir, include_bilingual=True)
        return Response(
            content=docx_bytes,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    if format == "rag_jsonl":
        filename = f"{stem}_rag.jsonl"
        jsonl = serialize_rag_jsonl(task, doc)
        return Response(
            content=jsonl.encode("utf-8"),
            media_type="application/x-ndjson; charset=utf-8",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    if format == "json":
        filename = f"{stem}.json"
        payload = json.dumps(
            doc.model_dump(by_alias=True), ensure_ascii=False, indent=2
        ).encode("utf-8")
        return Response(
            content=payload,
            media_type="application/json; charset=utf-8",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
            },
        )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"{stem}.md", doc.full_markdown.encode("utf-8"))
        zf.writestr(
            f"{stem}.json",
            json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2).encode("utf-8"),
        )
        if out_dir:
            images_dir = out_dir / "images"
            if images_dir.is_dir():
                for img_file in images_dir.rglob("*"):
                    if img_file.is_file():
                        rel = img_file.relative_to(out_dir).as_posix()
                        zf.write(img_file, arcname=rel)

    zip_filename = f"{stem}_prismdoc.zip"
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(zip_filename)}"
        },
    )


@app.post("/api/tasks/batch-export")
def batch_export_tasks(payload: BatchExportRequest) -> Response:
    if not payload.task_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个已完成的任务")
    items: list[tuple[TaskItem, ParsedDocument]] = []
    for tid in payload.task_ids:
        t = queue_manager.get_task(tid)
        d = queue_manager.get_result(tid)
        if t and d:
            items.append((t, d))
    if not items:
        raise HTTPException(status_code=404, detail="所选任务均尚未解析完成")
    zip_bytes = build_batch_export_zip(items, payload.format)
    filename = f"prismdoc_batch_{payload.format}_{len(items)}docs.zip"
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"
        },
    )


@app.get("/api/search", response_model=list[GlobalSearchHit])
async def global_search(
    q: str = Query(default="", min_length=1),
    limit: int = Query(default=40, ge=1, le=100),
    mode: Literal["keyword", "semantic", "hybrid"] = Query(default="hybrid"),
) -> list[GlobalSearchHit]:
    if mode == "keyword":
        return queue_manager.search_blocks(q, limit=limit)
    cfg = load_config()
    return await asyncio.to_thread(
        hybrid_search,
        queue_manager.get_storage(),
        q,
        cfg,
        limit,
        mode,
    )


@app.get("/api/search/stats", response_model=SemanticIndexStats)
def get_semantic_index_stats() -> SemanticIndexStats:
    return queue_manager.get_storage().get_embedding_stats()


@app.post("/api/search/reindex", response_model=SemanticIndexStats)
async def reindex_semantic_vectors() -> SemanticIndexStats:
    cfg = load_config()
    try:
        return await asyncio.to_thread(
            reindex_all_documents, queue_manager.get_storage(), cfg
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"重建语义向量索引失败：{exc}") from exc


@app.post("/api/collection/chat", response_model=CollectionChatResponse)
async def chat_with_collection(
    payload: CollectionChatRequest,
) -> CollectionChatResponse:
    if not payload.task_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 篇已完成文档")
    items: list[tuple[TaskItem, ParsedDocument]] = []
    for tid in payload.task_ids:
        t = queue_manager.get_task(tid)
        d = queue_manager.get_result(tid)
        if t and d:
            items.append((t, d))
    if not items:
        raise HTTPException(status_code=404, detail="所选文档尚未解析完成")
    cfg = load_config()
    try:
        return await asyncio.to_thread(
            run_collection_chat,
            items,
            queue_manager.get_storage(),
            cfg,
            payload.messages,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"多文档对比伴读异常：{exc}") from exc


@app.post("/api/webhook/test", response_model=WebhookTestResponse)
async def test_webhook() -> WebhookTestResponse:
    cfg = load_config()
    try:
        return await asyncio.to_thread(send_test_webhook, cfg)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Webhook 测试失败：{exc}") from exc


@app.get("/api/diagnostics", response_model=DiagnosticsReport)
def get_diagnostics() -> DiagnosticsReport:
    cfg = load_config()
    health_data = health()
    return build_diagnostics_report(queue_manager.get_storage(), cfg, health_data)


@app.post("/api/diagnostics/clear-cache", response_model=CacheClearResponse)
def post_clear_cache() -> CacheClearResponse:
    return clear_render_cache()


@app.post(
    "/api/diagnostics/check-connectivity",
    response_model=list[ConnectivityCheckItem],
)
async def post_check_connectivity() -> list[ConnectivityCheckItem]:
    cfg = load_config()
    return await asyncio.to_thread(check_endpoints_connectivity, cfg)


@app.get("/api/watch/status", response_model=WatchStatusResponse)
def get_watch_status() -> WatchStatusResponse:
    return watch_service.get_status()


@app.post("/api/tasks/{task_id}/ai", response_model=AiProcessResponse)
async def run_task_ai(task_id: str, payload: AiProcessRequest) -> AiProcessResponse:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")
    cfg = load_config()
    try:
        return await asyncio.to_thread(
            run_ai_analysis,
            task,
            doc,
            cfg,
            payload.action,
            payload.prompt,
            payload.target_lang,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 服务调用异常：{exc}") from exc


@app.post("/api/tasks/{task_id}/translate-blocks", response_model=TranslateBlocksResponse)
async def translate_task_blocks(
    task_id: str,
    payload: TranslateBlocksRequest,
) -> TranslateBlocksResponse:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")
    cfg = load_config()
    try:
        translations, translated_count, skipped_count, total_candidates, model = (
            await asyncio.to_thread(
                translate_document_blocks,
                task,
                doc,
                cfg,
                payload.target_lang,
                payload.page_index,
                payload.block_ids,
                payload.overwrite,
            )
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"双语翻译调用异常：{exc}") from exc

    updated_doc = (
        queue_manager.save_block_translations(task_id, translations)
        if translations
        else doc
    ) or doc

    return TranslateBlocksResponse(
        taskId=task_id,
        model=model,
        targetLang=payload.target_lang,
        translatedCount=translated_count,
        skippedCount=skipped_count,
        totalCandidates=total_candidates,
        blocks=updated_doc.blocks,
    )


@app.post("/api/tasks/{task_id}/chat", response_model=AiChatResponse)
async def chat_with_task(
    task_id: str,
    payload: AiChatRequest,
) -> AiChatResponse:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")
    cfg = load_config()
    try:
        return await asyncio.to_thread(run_ai_chat, task, doc, cfg, payload.messages)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 伴读对话异常：{exc}") from exc


@app.post("/api/tasks/{task_id}/publish", response_model=PublishResponse)
async def publish_task_to_kb(
    task_id: str,
    payload: PublishRequest,
) -> PublishResponse:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")
    cfg = load_config()
    try:
        return await asyncio.to_thread(
            publish_document,
            task,
            doc,
            cfg,
            payload.target,
            payload.include_bilingual,
            payload.upload_images,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"知识库推送异常：{exc}") from exc


@app.post("/api/tasks/{task_id}/reocr-region", response_model=RegionReocrResponse)
async def reocr_task_region(
    task_id: str,
    payload: RegionReocrRequest,
) -> RegionReocrResponse:
    task = queue_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    doc = queue_manager.get_result(task_id)
    if not doc:
        raise HTTPException(status_code=409, detail="任务尚未解析完成")
    cfg = load_config()
    try:
        updated_doc, updated_block, engine = await asyncio.to_thread(
            reocr_page_region,
            task,
            doc,
            cfg,
            payload.page_index,
            payload.bbox,
            payload.mode,
            payload.target_block_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"局部框选重识失败：{exc}") from exc

    saved_doc = queue_manager.replace_document(task_id, updated_doc) or updated_doc
    return RegionReocrResponse(
        taskId=task_id,
        blockId=updated_block.id,
        engine=engine,
        block=updated_block,
        document=saved_doc,
    )


@app.get("/api/mcp/config", response_model=McpConfigResponse)
def get_mcp_config() -> McpConfigResponse:
    python_path = str(Path(sys.executable).resolve())
    server_script = str((Path(__file__).resolve().parents[1] / "mcp_server.py").resolve())
    return McpConfigResponse(
        pythonPath=python_path,
        serverScript=server_script,
        mcpJson={
            "mcpServers": {
                "prismdoc": {
                    "command": python_path,
                    "args": [server_script],
                }
            }
        },
    )
