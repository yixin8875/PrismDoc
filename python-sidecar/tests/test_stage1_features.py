from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from PIL import Image
from pypdf import PdfWriter

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.mineru_adapter import (  # noqa: E402
    MinerUError,
    MockMinerUAdapter,
    RemoteMinerUApiAdapter,
)
from app.model_manager import model_manager  # noqa: E402
from app.pdf_chunker import parse_page_range, split_pdf_into_chunks  # noqa: E402
from app.queue_manager import TaskQueueManager  # noqa: E402
from app.schemas import ParseConfig  # noqa: E402
from app.storage import TaskStorage  # noqa: E402


def _make_blank_pdf(path: Path, pages: int) -> None:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=595, height=842)
    with path.open("wb") as fp:
        writer.write(fp)


def _make_chunk_zip(tag: str) -> bytes:
    buf = io.BytesIO()
    content_list = [
        {
            "type": "text",
            "text": f"Title {tag}",
            "text_level": 1,
            "bbox": [80, 60, 920, 120],
            "page_idx": 0,
        },
        {
            "type": "text",
            "text": f"Body {tag}",
            "bbox": [80, 160, 920, 260],
            "page_idx": 1,
        },
    ]
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("full.md", f"# Title {tag}\n\nBody {tag}".encode("utf-8"))
        zf.writestr("doc_content_list.json", json.dumps(content_list).encode("utf-8"))
    return buf.getvalue()


class TestStage1Features(unittest.TestCase):
    def test_parse_page_range_and_chunk_mapping(self) -> None:
        self.assertEqual(parse_page_range("1-3, 7, 10-11", 20), [1, 2, 3, 7, 10, 11])
        self.assertEqual(parse_page_range("all", 5), [1, 2, 3, 4, 5])
        with self.assertRaises(ValueError):
            parse_page_range("abc", 10)

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf = root / "range_test.pdf"
            _make_blank_pdf(pdf, 20)
            total, chunks = split_pdf_into_chunks(
                pdf, max_pages=4, work_dir=root / "c", page_range="2-3, 8, 15-17"
            )
            self.assertEqual(total, 20)
            self.assertEqual(len(chunks), 2)
            self.assertEqual(chunks[0].page_map, [2, 3, 8, 15])
            self.assertEqual(chunks[1].page_map, [16, 17])
            self.assertEqual(chunks[0].map_page(3), 8)
            self.assertEqual(chunks[1].map_page(2), 17)

    def test_remote_api_concurrent_and_checkpoint_resume(self) -> None:
        uploaded_data_ids: list[str] = []
        fail_chunk2 = {"enabled": True}
        batches: dict[str, str] = {}
        lock = threading.Lock()
        seq = {"n": 0}

        class FlakyCloudHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                data_id = body["files"][0]["data_id"]
                with lock:
                    uploaded_data_ids.append(data_id)
                    seq["n"] += 1
                    bid = f"b_{seq['n']}"
                    batches[bid] = data_id
                host, port = self.server.server_address[:2]
                resp = {
                    "code": 0,
                    "data": {
                        "batch_id": bid,
                        "file_urls": [f"http://{host}:{port}/oss/put/{bid}"],
                    },
                }
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_PUT(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                self.send_response(200)
                self.end_headers()

            def do_GET(self) -> None:
                if self.path.startswith("/api/v4/extract-results/batch/"):
                    bid = self.path.rsplit("/", 1)[-1]
                    data_id = batches[bid]
                    host, port = self.server.server_address[:2]
                    if fail_chunk2["enabled"] and data_id.endswith("_c2"):
                        item = {"state": "failed", "err_msg": "simulated transient error on chunk 2"}
                    else:
                        item = {
                            "state": "done",
                            "full_zip_url": f"http://{host}:{port}/oss/zip/{bid}.zip",
                        }
                    raw = json.dumps({"code": 0, "data": {"extract_result": [item]}}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                elif self.path.startswith("/oss/zip/"):
                    bid = self.path.rsplit("/", 1)[-1].replace(".zip", "")
                    raw = _make_chunk_zip(batches[bid])
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                else:
                    self.send_response(404)
                    self.end_headers()

        server = HTTPServer(("127.0.0.1", 0), FlakyCloudHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                pdf = root / "long_450.pdf"
                _make_blank_pdf(pdf, 450)
                out_dir = root / "out"

                adapter = RemoteMinerUApiAdapter(poll_interval_sec=0.03)
                cfg = ParseConfig(
                    tier="standard",
                    backend="mineru_api",
                    remoteBaseUrl=f"http://127.0.0.1:{port}",
                    remoteApiKey="tok-resume",
                    apiChunkMaxPages=200,
                    apiConcurrency=2,
                )

                # Run 1: Chunk 2 fails, Chunks 1 & 3 succeed and get checkpointed
                with self.assertRaises(MinerUError):
                    adapter.parse("t_res", pdf, cfg, out_dir, lambda *_: None)

                # Wait briefly for any sibling concurrent thread to finish checkpointing
                self.assertGreaterEqual(len(uploaded_data_ids), 2)
                first_run_uploads = len(uploaded_data_ids)

                # Run 2: Chunk 2 now succeeds -> ONLY chunk 2 (and any unfinished chunk) should upload!
                fail_chunk2["enabled"] = False
                uploaded_data_ids.clear()
                doc = adapter.parse(
                    "t_res", pdf, cfg, out_dir, lambda *_: None, resume_chunks=True
                )

                self.assertLess(len(uploaded_data_ids), 3)
                self.assertIn("t_res_c2", uploaded_data_ids)
                self.assertEqual(doc.page_count, 450)
                self.assertEqual(
                    [b.page_index for b in doc.blocks],
                    [1, 2, 201, 202, 401, 402],
                )
                self.assertGreaterEqual(first_run_uploads, 2)
        finally:
            server.shutdown()
            server.server_close()

    def test_inline_block_edit_and_task_cancel(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            old_env = os.environ.get("MINERU_STUDIO_DATA_DIR")
            os.environ["MINERU_STUDIO_DATA_DIR"] = td
            try:
                pdf = Path(td) / "edit_demo.pdf"
                Image.new("RGB", (600, 800), "white").save(pdf)

                storage = TaskStorage(db_path=Path(td) / "tasks.db")
                qm = TaskQueueManager(adapter=MockMinerUAdapter(), storage=storage)
                try:
                    t = qm.create_tasks([str(pdf)], page_range="1")[0]
                    deadline = time.time() + 10
                    while time.time() < deadline:
                        cur = qm.get_task(t.id)
                        if cur and cur.status == "completed":
                            break
                        time.sleep(0.08)

                    doc = qm.get_result(t.id)
                    self.assertIsNotNone(doc)
                    first_id = doc.blocks[0].id  # type: ignore[union-attr]

                    updated = qm.update_block(t.id, first_id, "# Edited Heading Title")
                    self.assertIsNotNone(updated)
                    self.assertEqual(updated.blocks[0].content, "# Edited Heading Title")  # type: ignore[union-attr]
                    self.assertIn("# Edited Heading Title", updated.full_markdown)  # type: ignore[union-attr]

                    # Verify disk .md file was also updated
                    task_obj = qm.get_task(t.id)
                    assert task_obj and task_obj.output_dir
                    md_disk = (Path(task_obj.output_dir) / "edit_demo.md").read_text(encoding="utf-8")
                    self.assertIn("# Edited Heading Title", md_disk)

                    # Test cancel on a newly created task
                    t2 = qm.create_tasks([str(pdf)])[0]
                    cancelled = qm.cancel_task(t2.id)
                    self.assertIsNotNone(cancelled)
                    self.assertEqual(cancelled.status, "cancelled")  # type: ignore[union-attr]
                finally:
                    qm.shutdown()
            finally:
                if old_env is None:
                    os.environ.pop("MINERU_STUDIO_DATA_DIR", None)
                else:
                    os.environ["MINERU_STUDIO_DATA_DIR"] = old_env

    def test_model_manager_status(self) -> None:
        status = model_manager.get_status()
        self.assertGreaterEqual(len(status.repos), 2)
        names = [r.name for r in status.repos]
        self.assertIn("MinerU-4.5_models_onnx", names)
        self.assertIn("MinerU2.5-Pro-2605-1.2B-GGUF", names)


if __name__ == "__main__":
    unittest.main()
