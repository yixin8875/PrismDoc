import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
from threading import Event, Lock
import time
from typing import Any, AsyncGenerator, Optional
import uuid

from .config import get_default_cache_dir, load_config
from .mineru_adapter import BaseMinerUAdapter, TaskCancelledError, create_default_adapter
from .pdf_renderer import get_page_count
from .schemas import GlobalSearchHit, ParseConfig, ParsedDocument, TaskItem
from .storage import TaskStorage


class TaskQueueManager:
    def __init__(
        self,
        adapter: Optional[BaseMinerUAdapter] = None,
        storage: Optional[TaskStorage] = None,
    ) -> None:
        self._adapter: BaseMinerUAdapter = adapter or create_default_adapter()
        self._storage: TaskStorage = storage or TaskStorage()
        self._lock = Lock()
        loaded_tasks, loaded_configs = self._storage.load_all_tasks()
        self._tasks: dict[str, TaskItem] = loaded_tasks
        self._task_configs: dict[str, ParseConfig] = loaded_configs
        self._results: dict[str, ParsedDocument] = {}
        self._cancel_events: dict[str, Event] = {}
        self._resume_flags: dict[str, bool] = {}
        self._subscribers: dict[
            str, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]]
        ] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=2, thread_name_prefix="mineru-worker"
        )

    @property
    def adapter(self) -> BaseMinerUAdapter:
        return self._adapter

    def set_adapter(self, adapter: BaseMinerUAdapter) -> None:
        self._adapter = adapter

    def list_tasks(self) -> list[TaskItem]:
        with self._lock:
            items = list(self._tasks.values())
        items.sort(key=lambda t: t.created_at, reverse=True)
        return items

    def get_task(self, task_id: str) -> Optional[TaskItem]:
        with self._lock:
            return self._tasks.get(task_id)

    def search_blocks(self, query: str, limit: int = 40) -> list[GlobalSearchHit]:
        return self._storage.search_blocks(query, limit=limit)

    def get_result(self, task_id: str) -> Optional[ParsedDocument]:
        with self._lock:
            cached = self._results.get(task_id)
            if cached is not None:
                return cached
            task = self._tasks.get(task_id)

        persisted = self._storage.load_result(task_id)
        if persisted is not None:
            with self._lock:
                self._results[task_id] = persisted
            return persisted

        if task and task.output_dir:
            json_path = Path(task.output_dir) / f"{Path(task.file_name).stem}.json"
            if json_path.is_file():
                try:
                    doc = ParsedDocument.model_validate(
                        json.loads(json_path.read_text(encoding="utf-8"))
                    )
                    with self._lock:
                        self._results[task_id] = doc
                    self._storage.save_result(doc)
                    return doc
                except Exception:
                    pass
        return None

    def create_tasks(
        self,
        file_paths: list[str],
        config_override: Optional[dict[str, Any]] = None,
        page_range: Optional[str] = None,
    ) -> list[TaskItem]:
        base_config = load_config()
        merged_dict = base_config.model_dump(by_alias=True)
        if config_override:
            merged_dict.update(config_override)
        effective_config = ParseConfig.model_validate(merged_dict)
        clean_range = page_range.strip() if page_range and page_range.strip() else None

        created: list[TaskItem] = []
        for raw_path in file_paths:
            path = Path(raw_path)
            task_id = f"t_{uuid.uuid4().hex[:10]}"
            file_size = path.stat().st_size if path.is_file() else 0
            page_count = 0
            if path.is_file():
                try:
                    page_count = get_page_count(path)
                except Exception:
                    page_count = 0

            task_output_dir = (
                Path(effective_config.output_dir) / f"{path.stem}_{task_id}"
            )
            task = TaskItem(
                id=task_id,
                fileName=path.name,
                filePath=str(path),
                fileSizeBytes=file_size,
                pageCount=page_count,
                pageRange=clean_range,
                tier=effective_config.tier,
                status="queued",
                stage="等待解析...",
                progress=0,
                outputDir=str(task_output_dir),
                createdAt=datetime.now(timezone.utc).isoformat(),
            )

            with self._lock:
                self._tasks[task_id] = task
                self._task_configs[task_id] = effective_config
                self._cancel_events[task_id] = Event()
                self._resume_flags[task_id] = True

            self._storage.upsert_task(task, effective_config)
            created.append(task)
            self._executor.submit(self._run_task, task_id)

        return created

    def cancel_task(self, task_id: str) -> Optional[TaskItem]:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return None
            ev = self._cancel_events.get(task_id)
            if ev:
                ev.set()
            if task.status in ("queued", "processing"):
                task.status = "cancelled"
                task.stage = "已取消"
                task.error_message = "用户已手动中止解析任务"
                snapshot = task.model_copy()
            else:
                snapshot = task.model_copy()

        self._storage.upsert_task(snapshot)
        self._publish(
            task_id,
            {
                "task_id": task_id,
                "status": "cancelled",
                "stage": "cancelled",
                "progress": snapshot.progress,
                "message": "任务已中止",
            },
        )
        return snapshot

    def retry_task(
        self,
        task_id: str,
        page_range: Optional[str] = None,
        resume_chunks: bool = True,
    ) -> Optional[TaskItem]:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return None
            base_config = load_config()
            if page_range is not None:
                cleaned = page_range.strip()
                task.page_range = cleaned if cleaned else None
            task.status = "queued"
            task.stage = "重新排队..."
            task.progress = 0
            task.error_message = None
            task.duration_ms = None
            task.tier = base_config.tier
            self._task_configs[task_id] = base_config
            self._results.pop(task_id, None)
            self._cancel_events[task_id] = Event()
            self._resume_flags[task_id] = resume_chunks
            snapshot = task.model_copy()

        self._storage.delete_result(task_id)
        self._storage.upsert_task(snapshot, base_config)
        self._publish(
            task_id,
            {
                "task_id": task_id,
                "status": "queued",
                "stage": "queued",
                "progress": 0,
                "message": "已重新加入解析队列",
            },
        )
        self._executor.submit(self._run_task, task_id)
        return snapshot

    def update_block(
        self,
        task_id: str,
        block_id: str,
        content: str,
        raw_latex: Optional[str] = None,
        raw_html: Optional[str] = None,
    ) -> Optional[ParsedDocument]:
        doc = self.get_result(task_id)
        task = self.get_task(task_id)
        if not doc or not task:
            return None

        found = False
        for blk in doc.blocks:
            if blk.id == block_id:
                found = True
                if blk.type == "formula":
                    cleaned = re.sub(r"^\$\$|\$\$$", "", (raw_latex or content).strip()).strip()
                    blk.raw_latex = cleaned
                    blk.content = f"$${cleaned}$$" if cleaned else ""
                elif blk.type == "table":
                    blk.content = content
                    blk.raw_html = raw_html if raw_html is not None else content
                else:
                    blk.content = content
                break

        if not found:
            return None

        doc.full_markdown = "\n\n".join(b.content for b in doc.blocks)
        with self._lock:
            self._results[task_id] = doc
        self._storage.save_result(doc)

        if task.output_dir:
            out_dir = Path(task.output_dir)
            if out_dir.is_dir():
                stem = Path(task.file_name).stem
                (out_dir / f"{stem}.md").write_text(doc.full_markdown, encoding="utf-8")
                (out_dir / f"{stem}.json").write_text(
                    json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
        return doc

    def save_block_translations(
        self,
        task_id: str,
        translations: dict[str, str],
    ) -> Optional[ParsedDocument]:
        task = self.get_task(task_id)
        doc = self.get_result(task_id)
        if not task or not doc:
            return None

        changed = False
        for blk in doc.blocks:
            if blk.id in translations:
                blk.translated_content = translations[blk.id]
                changed = True

        if not changed:
            return doc

        with self._lock:
            self._results[task_id] = doc
        self._storage.save_result(doc)

        if task.output_dir:
            out_dir = Path(task.output_dir)
            if out_dir.is_dir():
                stem = Path(task.file_name).stem
                (out_dir / f"{stem}.json").write_text(
                    json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
        return doc

    def replace_document(self, task_id: str, doc: ParsedDocument) -> Optional[ParsedDocument]:
        task = self.get_task(task_id)
        if not task:
            return None
        with self._lock:
            self._results[task_id] = doc
        self._storage.save_result(doc)
        if task.output_dir:
            out_dir = Path(task.output_dir)
            if out_dir.is_dir():
                stem = Path(task.file_name).stem
                (out_dir / f"{stem}.md").write_text(doc.full_markdown, encoding="utf-8")
                (out_dir / f"{stem}.json").write_text(
                    json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
        return doc

    def get_storage(self) -> TaskStorage:
        return self._storage

    def _run_auto_post_pipeline(
        self,
        task: TaskItem,
        doc: ParsedDocument,
        config: ParseConfig,
    ) -> Optional[str]:
        notes: list[str] = []
        out_dir = Path(task.output_dir) if task.output_dir else None
        stem = Path(task.file_name).stem or task.id

        # 0. Optional Semantic Vector Indexing (v0.5.0)
        if config.embedding_enabled:
            try:
                from .semantic_service import index_document_embeddings

                indexed_n = index_document_embeddings(self._storage, doc, config)
                if indexed_n > 0:
                    notes.append(f"语义索引 {indexed_n} 块")
            except Exception as exc:
                notes.append(f"语义索引跳过({str(exc)[:32]})")

        if config.auto_pipeline_enabled:
            # 1. Optional AI Prompt Template execution
            tpl_id = (config.auto_pipeline_template_id or "").strip()
            if tpl_id and out_dir and out_dir.is_dir():
                tpl = next((t for t in config.ai_templates if t.id == tpl_id), None)
                if tpl:
                    try:
                        from .ai_service import run_ai_analysis

                        res = run_ai_analysis(
                            task=task,
                            doc=doc,
                            config=config,
                            action="extract_json" if tpl.output_format == "json" else "custom",
                            prompt=tpl.prompt,
                        )
                        ext = "json" if tpl.output_format == "json" else "md"
                        (out_dir / f"{stem}_{tpl.id}.{ext}").write_text(
                            res.content, encoding="utf-8"
                        )
                        notes.append(f"模板「{tpl.name}」已归档")
                    except Exception as exc:
                        notes.append(f"模板未执行({str(exc)[:40]})")

            # 2. Optional automated export / Obsidian direct push
            auto_exp = config.auto_pipeline_auto_export
            if auto_exp != "none" and out_dir and out_dir.is_dir():
                try:
                    from .exporters import build_bilingual_markdown, build_docx_bytes
                    from .publisher import publish_to_obsidian

                    if auto_exp == "docx":
                        (out_dir / f"{stem}.docx").write_bytes(
                            build_docx_bytes(task, doc, out_dir, include_bilingual=True)
                        )
                        notes.append("自动导出 Word")
                    elif auto_exp == "bilingual_md":
                        (out_dir / f"{stem}_bilingual.md").write_text(
                            build_bilingual_markdown(task, doc, out_dir, embed_images=True),
                            encoding="utf-8",
                        )
                        notes.append("自动导出双语 MD")
                    elif auto_exp == "obsidian":
                        publish_to_obsidian(
                            task,
                            doc,
                            config,
                            include_bilingual=True,
                            upload_images=bool(config.image_host_enabled),
                        )
                        notes.append("已写入 Obsidian")
                except Exception as exc:
                    notes.append(f"自动导出跳过({str(exc)[:36]})")

        # 3. Optional Generic Webhook Callback (v0.5.0: Dify / RAGFlow / FastGPT / n8n)
        if config.webhook_enabled and (config.webhook_url or "").strip():
            try:
                from .webhook_service import send_document_webhook

                code = send_document_webhook(task, doc, config)
                notes.append(f"Webhook 已回调({code})")
            except Exception as exc:
                notes.append(f"Webhook 失败({str(exc)[:32]})")

        return " · ".join(notes) if notes else None

    def delete_task(self, task_id: str) -> bool:
        with self._lock:
            ev = self._cancel_events.pop(task_id, None)
            if ev:
                ev.set()
            task = self._tasks.pop(task_id, None)
            self._task_configs.pop(task_id, None)
            self._results.pop(task_id, None)
            self._resume_flags.pop(task_id, None)
            self._subscribers.pop(task_id, None)

        if not task:
            return False

        self._storage.delete_task(task_id)
        cache_dir = get_default_cache_dir() / task_id
        if cache_dir.exists():
            shutil.rmtree(cache_dir, ignore_errors=True)
        return True

    def _run_task(self, task_id: str) -> None:
        with self._lock:
            task = self._tasks.get(task_id)
            config = self._task_configs.get(task_id) or load_config()
            cancel_event = self._cancel_events.get(task_id) or Event()
            resume_chunks = self._resume_flags.get(task_id, True)
            page_range = task.page_range if task else None
        if not task:
            return
        if cancel_event.is_set() or task.status == "cancelled":
            return

        file_path = Path(task.file_path)
        if not file_path.is_file():
            self._fail_task(task_id, f"文件不存在或无法读取: {task.file_path}")
            return

        start_ts = time.perf_counter()
        self._update_task(task_id, status="processing", stage="准备解析...", progress=5)
        self._publish(
            task_id,
            {
                "task_id": task_id,
                "status": "processing",
                "stage": "init",
                "progress": 5,
                "message": "开始解析文档...",
            },
        )

        def on_progress(stage: str, progress: int, message: str) -> None:
            if cancel_event.is_set():
                return
            clamped = max(0, min(99, progress))
            self._update_task(
                task_id, status="processing", stage=message, progress=clamped
            )
            self._publish(
                task_id,
                {
                    "task_id": task_id,
                    "status": "processing",
                    "stage": stage,
                    "progress": clamped,
                    "message": message,
                },
            )

        try:
            output_dir = Path(
                task.output_dir
                or (Path(config.output_dir) / f"{file_path.stem}_{task_id}")
            )
            doc = self._adapter.parse(
                task_id=task_id,
                file_path=file_path,
                config=config,
                output_dir=output_dir,
                on_progress=on_progress,
                page_range=page_range,
                cancel_event=cancel_event,
                resume_chunks=resume_chunks,
            )
            if cancel_event.is_set():
                raise TaskCancelledError("任务已被用户取消")

            elapsed_ms = int((time.perf_counter() - start_ts) * 1000)
            with self._lock:
                self._results[task_id] = doc
                t = self._tasks.get(task_id)
                if t:
                    t.status = "completed"
                    t.stage = "解析完成"
                    t.progress = 100
                    t.page_count = doc.page_count
                    t.duration_ms = elapsed_ms
                    t.output_dir = str(output_dir)
                    completed_snapshot = t.model_copy()
                else:
                    completed_snapshot = None

            if completed_snapshot is not None:
                self._storage.upsert_task(completed_snapshot)
                self._storage.save_result(doc)

            pipeline_note = (
                self._run_auto_post_pipeline(completed_snapshot, doc, config)
                if completed_snapshot is not None
                else None
            )
            final_stage = f"解析完成 · {pipeline_note}" if pipeline_note else "解析完成"
            if pipeline_note:
                self._update_task(task_id, stage=final_stage)

            self._publish(
                task_id,
                {
                    "task_id": task_id,
                    "status": "completed",
                    "stage": "completed",
                    "progress": 100,
                    "message": final_stage,
                    "page_count": doc.page_count,
                    "duration_ms": elapsed_ms,
                },
            )
        except TaskCancelledError:
            self.cancel_task(task_id)
        except Exception as exc:
            if cancel_event.is_set():
                self.cancel_task(task_id)
            else:
                self._fail_task(task_id, str(exc))

    def _update_task(
        self,
        task_id: str,
        *,
        status: Optional[str] = None,
        stage: Optional[str] = None,
        progress: Optional[int] = None,
    ) -> None:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task or task.status == "cancelled":
                return
            if status is not None:
                task.status = status  # type: ignore[assignment]
            if stage is not None:
                task.stage = stage
            if progress is not None:
                task.progress = progress
            snapshot = task.model_copy()
        self._storage.upsert_task(snapshot)

    def _fail_task(self, task_id: str, error_message: str) -> None:
        with self._lock:
            task = self._tasks.get(task_id)
            if task:
                task.status = "failed"
                task.stage = "解析失败"
                task.error_message = error_message
                snapshot = task.model_copy()
            else:
                snapshot = None

        if snapshot is not None:
            self._storage.upsert_task(snapshot)

        self._publish(
            task_id,
            {
                "task_id": task_id,
                "status": "failed",
                "stage": "failed",
                "progress": 0,
                "message": error_message,
            },
        )

    def _publish(self, task_id: str, payload: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers.get(task_id, []))
        for loop, queue in subs:
            if not loop.is_closed():
                loop.call_soon_threadsafe(queue.put_nowait, payload)

    async def subscribe_events(self, task_id: str) -> AsyncGenerator[str, None]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()

        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                yield f"data: {json.dumps({'task_id': task_id, 'status': 'failed', 'stage': 'error', 'progress': 0, 'message': '任务不存在'}, ensure_ascii=False)}\n\n"
                return
            snapshot = {
                "task_id": task.id,
                "status": task.status,
                "stage": task.stage or task.status,
                "progress": task.progress,
                "message": task.error_message if task.status in ("failed", "cancelled") else (task.stage or ""),
                "page_count": task.page_count,
                "duration_ms": task.duration_ms,
            }
            if task.status not in ("completed", "failed", "cancelled"):
                self._subscribers.setdefault(task_id, []).append((loop, queue))

        yield f"data: {json.dumps(snapshot, ensure_ascii=False)}\n\n"
        if snapshot["status"] in ("completed", "failed", "cancelled"):
            return

        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("status") in ("completed", "failed", "cancelled"):
                        break
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            with self._lock:
                subs = self._subscribers.get(task_id)
                if subs:
                    self._subscribers[task_id] = [
                        pair for pair in subs if pair[1] is not queue
                    ]
                    if not self._subscribers[task_id]:
                        self._subscribers.pop(task_id, None)

    def shutdown(self) -> None:
        with self._lock:
            for ev in self._cancel_events.values():
                ev.set()
        self._executor.shutdown(wait=False, cancel_futures=True)
