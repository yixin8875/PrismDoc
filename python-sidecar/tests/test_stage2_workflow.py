import io
import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from PIL import Image
from pypdf import PdfWriter

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.config import save_config  # noqa: E402
from app.exporters import (  # noqa: E402
    build_batch_export_zip,
    build_rag_chunks,
    embed_images_as_base64,
    serialize_rag_jsonl,
)
from app.mineru_adapter import (  # noqa: E402
    BaseMinerUAdapter,
    CompositeMinerUAdapter,
)
from app.schemas import ParseConfig, ParsedBlock, ParsedDocument, TaskItem  # noqa: E402
from app.storage import TaskStorage  # noqa: E402
from app.watch_folder import WatchFolderService  # noqa: E402


def _sample_task_and_doc(task_id: str, out_dir: Path) -> tuple[TaskItem, ParsedDocument]:
    img_dir = out_dir / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (40, 30), "blue").save(img_dir / "chart.webp", format="WEBP")

    task = TaskItem(
        id=task_id,
        fileName="research_notes.pdf",
        filePath=str(out_dir / "research_notes.pdf"),
        fileSizeBytes=1024,
        pageCount=3,
        tier="standard",
        status="completed",
        progress=100,
        outputDir=str(out_dir),
        createdAt="2027-01-01T00:00:00+00:00",
    )
    blocks = [
        ParsedBlock(
            id="b_1",
            pageIndex=1,
            type="title",
            bbox=(0.1, 0.05, 0.9, 0.12),
            content="# Chapter 1: 市场周期",
        ),
        ParsedBlock(
            id="b_2",
            pageIndex=1,
            type="text",
            bbox=(0.1, 0.15, 0.9, 0.30),
            content="实体部分大，影线小，也就是大阳线收在高位。",
        ),
        ParsedBlock(
            id="b_3",
            pageIndex=2,
            type="title",
            bbox=(0.1, 0.05, 0.9, 0.12),
            content="## 1.1 Attention Mechanism",
        ),
        ParsedBlock(
            id="b_4",
            pageIndex=2,
            type="formula",
            bbox=(0.1, 0.20, 0.9, 0.32),
            content="$$\\text{Attention}(Q,K,V)=\\text{softmax}(QK^T/\\sqrt{d_k})V$$",
            rawLatex="\\text{Attention}(Q,K,V)=\\text{softmax}(QK^T/\\sqrt{d_k})V",
        ),
        ParsedBlock(
            id="b_5",
            pageIndex=3,
            type="figure",
            bbox=(0.1, 0.10, 0.9, 0.50),
            content="![走势图](images/chart.webp)",
            imageUrl=f"/api/tasks/{task_id}/assets/images/chart.webp",
        ),
    ]
    doc = ParsedDocument(
        taskId=task_id,
        pageCount=3,
        fullMarkdown="\n\n".join(b.content for b in blocks),
        blocks=blocks,
        rawJson={"engine": "test"},
    )
    return task, doc


class _StubAdapter(BaseMinerUAdapter):
    def __init__(self, tag: str) -> None:
        self.tag = tag
        self.calls: list[str] = []
        self.mode = "real"

    def parse(
        self,
        task_id,
        file_path,
        config,
        output_dir,
        on_progress,
        page_range=None,
        cancel_event=None,
        resume_chunks=True,
    ) -> ParsedDocument:
        self.calls.append(task_id)
        return ParsedDocument(
            taskId=task_id,
            pageCount=1,
            fullMarkdown=self.tag,
            blocks=[],
            rawJson={"routed_to": self.tag},
        )


class TestStage2Workflow(unittest.TestCase):
    def test_rag_chunks_embedded_md_and_batch_zip(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "task1"
            task, doc = _sample_task_and_doc("t_rag1", out_dir)

            chunks = build_rag_chunks(task, doc, max_chars=200)
            self.assertGreaterEqual(len(chunks), 2)
            self.assertEqual(chunks[0]["section_path"], ["Chapter 1: 市场周期"])
            self.assertEqual(
                chunks[1]["section_path"],
                ["Chapter 1: 市场周期", "1.1 Attention Mechanism"],
            )
            self.assertEqual(chunks[1]["page_start"], 2)
            jsonl = serialize_rag_jsonl(task, doc)
            parsed_lines = [json.loads(ln) for ln in jsonl.splitlines() if ln.strip()]
            self.assertEqual(len(parsed_lines), len(build_rag_chunks(task, doc)))

            embedded = embed_images_as_base64(doc.full_markdown, out_dir)
            self.assertIn("data:image/webp;base64,", embedded)
            self.assertNotIn("(images/chart.webp)", embedded)

            zip_bytes = build_batch_export_zip([(task, doc)], "rag_jsonl")
            with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
                names = zf.namelist()
                self.assertEqual(names, ["research_notes_rag.jsonl"])

    def test_global_cross_document_search_zh_and_en(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "t1"
            task, doc = _sample_task_and_doc("t_search1", out_dir)
            storage = TaskStorage(db_path=Path(td) / "tasks.db")
            storage.upsert_task(task)
            storage.save_result(doc)

            # 2-char Chinese substring match
            hits_zh = storage.search_blocks("阳线")
            self.assertEqual(len(hits_zh), 1)
            self.assertEqual(hits_zh[0].task_id, "t_search1")
            self.assertEqual(hits_zh[0].block_id, "b_2")
            self.assertEqual(hits_zh[0].page_index, 1)

            # Case-insensitive English match
            hits_en = storage.search_blocks("attention")
            self.assertGreaterEqual(len(hits_en), 2)

    def test_smart_routing_by_page_threshold(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            small_pdf = root / "small.pdf"
            large_pdf = root / "large.pdf"

            w1 = PdfWriter()
            for _ in range(5):
                w1.add_blank_page(595, 842)
            with small_pdf.open("wb") as f:
                w1.write(f)

            w2 = PdfWriter()
            for _ in range(45):
                w2.add_blank_page(595, 842)
            with large_pdf.open("wb") as f:
                w2.write(f)

            local_stub = _StubAdapter("local")
            remote_stub = _StubAdapter("remote")
            router = CompositeMinerUAdapter(
                local_adapter=local_stub,
                remote_api_adapter=remote_stub,  # type: ignore[arg-type]
            )
            cfg = ParseConfig(
                tier="standard",
                backend="auto",
                smartRoutingEnabled=True,
                smartRoutingPageThreshold=30,
                remoteApiKey="tok-123",
            )

            r_small = router.parse("t_s", small_pdf, cfg, root / "o1", lambda *_: None)
            self.assertEqual(r_small.full_markdown, "local")
            self.assertEqual(local_stub.calls, ["t_s"])
            self.assertEqual(remote_stub.calls, [])

            r_large = router.parse("t_l", large_pdf, cfg, root / "o2", lambda *_: None)
            self.assertEqual(r_large.full_markdown, "remote")
            self.assertEqual(remote_stub.calls, ["t_l"])

    def test_watch_folder_detects_only_new_stable_files(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            old_env = os.environ.get("MINERU_STUDIO_DATA_DIR")
            os.environ["MINERU_STUDIO_DATA_DIR"] = td
            try:
                watch_dir = Path(td) / "inbox"
                watch_dir.mkdir()
                existing = watch_dir / "old.pdf"
                existing.write_bytes(b"%PDF-1.4 old")

                save_config(
                    ParseConfig(watchEnabled=True, watchDir=str(watch_dir))
                )

                ingested: list[str] = []
                svc = WatchFolderService(on_new_files=lambda ps: ingested.extend(ps))

                # Scan 1 snapshots existing files without ingesting them
                self.assertEqual(svc.scan_once(), [])
                self.assertEqual(ingested, [])

                # Drop a new file
                new_pdf = watch_dir / "incoming.pdf"
                new_pdf.write_bytes(b"%PDF-1.4 incoming data")

                # Scan 2 records pending size (waits 1 cycle for write stability)
                self.assertEqual(svc.scan_once(), [])
                # Scan 3 sees stable size -> ingests!
                found = svc.scan_once()
                self.assertEqual(len(found), 1)
                self.assertTrue(found[0].endswith("incoming.pdf"))
                self.assertEqual(len(ingested), 1)

                # Scan 4 must NOT duplicate
                self.assertEqual(svc.scan_once(), [])
                self.assertEqual(len(ingested), 1)
            finally:
                if old_env is None:
                    os.environ.pop("MINERU_STUDIO_DATA_DIR", None)
                else:
                    os.environ["MINERU_STUDIO_DATA_DIR"] = old_env


if __name__ == "__main__":
    unittest.main()
