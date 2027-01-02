from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

from PIL import Image

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.pdf_renderer import render_page_thumbnail_to_jpeg  # noqa: E402
from app.queue_manager import TaskQueueManager  # noqa: E402
from app.reocr_service import reocr_page_region  # noqa: E402
from app.schemas import ParseConfig, ParsedBlock, ParsedDocument, TaskItem  # noqa: E402
from app.storage import TaskStorage  # noqa: E402


class TestV040ReocrThumbnailsAndPipeline(unittest.TestCase):
    def test_thumbnail_generation_and_region_reocr_replace_and_insert(self) -> None:
        vision_calls: list[dict] = []

        class MockVisionHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                vision_calls.append(body)
                if len(vision_calls) == 1:
                    content = "$$E = mc^2$$"
                else:
                    content = "<table><tr><th>Item</th><th>Score</th></tr><tr><td>A</td><td>99.2</td></tr></table>"
                raw = json.dumps(
                    {"choices": [{"message": {"role": "assistant", "content": content}}]}
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockVisionHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                src_img = root / "sample_page.png"
                Image.new("RGB", (800, 1000), color=(250, 250, 250)).save(src_img, format="PNG")

                # 1. Thumbnail generation
                thumb = render_page_thumbnail_to_jpeg("t_v040_thumb", src_img, 1, max_width=200)
                self.assertTrue(thumb.is_file())
                with Image.open(thumb) as im:
                    self.assertLessEqual(im.width, 200)

                # 2. Region Re-OCR replacing overlapping formula block
                task = TaskItem(
                    id="t_v040_reocr",
                    fileName="sample_page.png",
                    filePath=str(src_img),
                    fileSizeBytes=1024,
                    pageCount=1,
                    tier="standard",
                    status="completed",
                    progress=100,
                    createdAt="2027-01-02T00:00:00+00:00",
                )
                doc = ParsedDocument(
                    taskId="t_v040_reocr",
                    pageCount=1,
                    fullMarkdown="# Demo\n\nold formula",
                    blocks=[
                        ParsedBlock(
                            id="b_title",
                            pageIndex=1,
                            type="title",
                            bbox=(0.1, 0.05, 0.9, 0.12),
                            content="# Demo",
                        ),
                        ParsedBlock(
                            id="b_old_eq",
                            pageIndex=1,
                            type="text",
                            bbox=(0.2, 0.3, 0.8, 0.45),
                            content="old formula",
                        ),
                    ],
                    rawJson={},
                )
                cfg = ParseConfig(
                    aiBaseUrl=f"http://127.0.0.1:{port}/v1",
                    aiApiKey="sk-vision",
                    aiModel="gpt-4o",
                )

                updated_doc, updated_blk, engine = reocr_page_region(
                    task=task,
                    doc=doc,
                    config=cfg,
                    page_index=1,
                    bbox=(0.2, 0.3, 0.8, 0.45),
                    mode="formula",
                )
                self.assertEqual(engine, "VLM (gpt-4o)")
                self.assertEqual(updated_blk.id, "b_old_eq")
                self.assertEqual(updated_blk.type, "formula")
                self.assertEqual(updated_blk.raw_latex, "E = mc^2")
                self.assertEqual(len(updated_doc.blocks), 2)
                # Ensure Base64 PNG was sent in multimodal image_url payload
                msg_content = vision_calls[0]["messages"][0]["content"]
                self.assertTrue(
                    any(
                        part.get("type") == "image_url"
                        and str(part.get("image_url", {}).get("url", "")).startswith(
                            "data:image/png;base64,"
                        )
                        for part in msg_content
                    )
                )

                # 3. Region Re-OCR inserting a brand-new table block in non-overlapping region
                updated_doc2, new_blk, _ = reocr_page_region(
                    task=task,
                    doc=updated_doc,
                    config=cfg,
                    page_index=1,
                    bbox=(0.1, 0.6, 0.9, 0.85),
                    mode="table",
                )
                self.assertEqual(len(updated_doc2.blocks), 3)
                self.assertEqual(new_blk.type, "table")
                self.assertIn("<td>99.2</td>", new_blk.raw_html or "")
        finally:
            server.shutdown()
            server.server_close()

    def test_auto_post_pipeline_template_and_docx_export(self) -> None:
        class MockAiHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                raw = json.dumps(
                    {
                        "choices": [
                            {
                                "message": {
                                    "role": "assistant",
                                    "content": "## 论文精读卡\n- 核心创新：自注意力机制",
                                }
                            }
                        ]
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockAiHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                out_dir = root / "output"
                out_dir.mkdir()
                qm = TaskQueueManager(storage=TaskStorage(db_path=root / "tasks.db"))
                task = TaskItem(
                    id="t_pipe1",
                    fileName="demo_paper.pdf",
                    filePath=str(root / "demo_paper.pdf"),
                    fileSizeBytes=512,
                    pageCount=1,
                    tier="standard",
                    status="completed",
                    progress=100,
                    outputDir=str(out_dir),
                    createdAt="2027-01-02T00:00:00+00:00",
                )
                doc = ParsedDocument(
                    taskId="t_pipe1",
                    pageCount=1,
                    fullMarkdown="# Demo Paper\n\nSelf-attention is fast.",
                    blocks=[
                        ParsedBlock(
                            id="b1",
                            pageIndex=1,
                            type="title",
                            bbox=(0.1, 0.1, 0.9, 0.2),
                            content="# Demo Paper",
                        ),
                        ParsedBlock(
                            id="b2",
                            pageIndex=1,
                            type="text",
                            bbox=(0.1, 0.25, 0.9, 0.4),
                            content="Self-attention is fast.",
                        ),
                    ],
                    rawJson={},
                )
                cfg = ParseConfig(
                    aiBaseUrl=f"http://127.0.0.1:{port}/v1",
                    aiApiKey="sk-pipe",
                    aiModel="gpt-4o-mini",
                    autoPipelineEnabled=True,
                    autoPipelineTemplateId="paper-card",
                    autoPipelineAutoExport="docx",
                )

                note = qm._run_auto_post_pipeline(task, doc, cfg)
                self.assertIsNotNone(note)
                assert note is not None
                self.assertIn("论文精读卡", note)
                self.assertIn("Word", note)
                self.assertTrue((out_dir / "demo_paper_paper-card.md").is_file())
                self.assertTrue((out_dir / "demo_paper.docx").is_file())
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
