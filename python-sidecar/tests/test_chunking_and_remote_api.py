from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from PIL import Image
from pypdf import PdfWriter

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.mineru_adapter import RemoteMinerUApiAdapter  # noqa: E402
from app.pdf_chunker import split_pdf_into_chunks  # noqa: E402
from app.schemas import ParseConfig  # noqa: E402


def _make_blank_multipage_pdf(path: Path, page_count: int) -> None:
    writer = PdfWriter()
    for _ in range(page_count):
        writer.add_blank_page(width=595, height=842)
    with path.open("wb") as fp:
        writer.write(fp)


def _make_result_zip(chunk_tag: str) -> bytes:
    buf = io.BytesIO()
    img_buf = io.BytesIO()
    Image.new("RGB", (64, 48), "green").save(img_buf, format="PNG")
    content_list = [
        {
            "type": "text",
            "text": f"Heading {chunk_tag}",
            "text_level": 1,
            "bbox": [80, 60, 920, 130],
            "page_idx": 0,
        },
        {
            "type": "image",
            "img_path": "images/fig1.png",
            "image_caption": [f"Figure {chunk_tag}"],
            "bbox": [100, 200, 900, 500],
            "page_idx": 1,
        },
    ]
    md = f"# Heading {chunk_tag}\n\n![Figure {chunk_tag}](images/fig1.png)"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("full.md", md.encode("utf-8"))
        zf.writestr("doc_content_list.json", json.dumps(content_list).encode("utf-8"))
        zf.writestr("images/fig1.png", img_buf.getvalue())
    return buf.getvalue()


class TestPdfChunkingAndRemoteApi(unittest.TestCase):
    def test_split_450_pages_into_200_page_chunks(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf = root / "book_450.pdf"
            _make_blank_multipage_pdf(pdf, 450)

            total, chunks = split_pdf_into_chunks(pdf, 200, root / "chunks")
            self.assertEqual(total, 450)
            self.assertEqual(len(chunks), 3)
            self.assertEqual((chunks[0].start_page, chunks[0].end_page, chunks[0].page_offset), (1, 200, 0))
            self.assertEqual((chunks[1].start_page, chunks[1].end_page, chunks[1].page_offset), (201, 400, 200))
            self.assertEqual((chunks[2].start_page, chunks[2].end_page, chunks[2].page_offset), (401, 450, 400))

    def test_remote_mineru_api_450_page_end_to_end_chunk_merge(self) -> None:
        recorded_put_content_types: list[str | None] = []
        batches: dict[str, str] = {}
        counter = {"n": 0}

        class MockMinerUCloudHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                _ = json.loads(self.rfile.read(length).decode("utf-8"))
                assert self.headers.get("Authorization") == "Bearer test-token-123"
                counter["n"] += 1
                bid = f"batch_{counter['n']}"
                batches[bid] = f"chunk_{counter['n']}"
                host, port = self.server.server_address[:2]
                resp = {
                    "code": 0,
                    "msg": "ok",
                    "data": {
                        "batch_id": bid,
                        "file_urls": [f"http://{host}:{port}/oss/upload/{bid}"],
                    },
                }
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_PUT(self) -> None:
                recorded_put_content_types.append(self.headers.get("Content-Type"))
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                self.send_response(200)
                self.end_headers()

            def do_GET(self) -> None:
                if self.path.startswith("/api/v4/extract-results/batch/"):
                    bid = self.path.rsplit("/", 1)[-1]
                    host, port = self.server.server_address[:2]
                    resp = {
                        "code": 0,
                        "msg": "ok",
                        "data": {
                            "batch_id": bid,
                            "extract_result": [
                                {
                                    "state": "done",
                                    "full_zip_url": f"http://{host}:{port}/oss/result/{bid}.zip",
                                }
                            ],
                        },
                    }
                    raw = json.dumps(resp).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                elif self.path.startswith("/oss/result/"):
                    bid = self.path.rsplit("/", 1)[-1].replace(".zip", "")
                    raw = _make_result_zip(batches[bid])
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                else:
                    self.send_response(404)
                    self.end_headers()

        server = HTTPServer(("127.0.0.1", 0), MockMinerUCloudHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        try:
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                pdf = root / "big_thesis.pdf"
                _make_blank_multipage_pdf(pdf, 450)
                out_dir = root / "out"

                adapter = RemoteMinerUApiAdapter(poll_interval_sec=0.05)
                cfg = ParseConfig(
                    tier="standard",
                    backend="mineru_api",
                    remoteBaseUrl=f"http://127.0.0.1:{port}",
                    remoteApiKey="test-token-123",
                    apiChunkMaxPages=200,
                )
                progress_msgs: list[str] = []
                doc = adapter.parse(
                    task_id="t_cloud_450",
                    file_path=pdf,
                    config=cfg,
                    output_dir=out_dir,
                    on_progress=lambda _st, _p, msg: progress_msgs.append(msg),
                )

                # Verify 3 chunks uploaded with NO Content-Type header on PUT
                self.assertEqual(len(recorded_put_content_types), 3)
                self.assertTrue(all(ct is None for ct in recorded_put_content_types))

                # Verify merged page count & shifted global page indices (1,2 -> 201,202 -> 401,402)
                self.assertEqual(doc.page_count, 450)
                self.assertEqual(len(doc.blocks), 6)
                self.assertEqual(
                    [b.page_index for b in doc.blocks],
                    [1, 2, 201, 202, 401, 402],
                )

                # Verify image collision safety across chunks
                self.assertTrue((out_dir / "images" / "c1_fig1.png").is_file())
                self.assertTrue((out_dir / "images" / "c2_fig1.png").is_file())
                self.assertTrue((out_dir / "images" / "c3_fig1.png").is_file())
                self.assertIn("images/c2_fig1.png", doc.full_markdown)
                self.assertEqual(
                    doc.blocks[3].image_url,
                    "/api/tasks/t_cloud_450/assets/images/c2_fig1.png",
                )
                self.assertFalse((out_dir / "_tmp_chunks").exists())
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
