from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

from docx import Document
from PIL import Image

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.ai_service import run_ai_chat  # noqa: E402
from app.exporters import (  # noqa: E402
    build_bilingual_html,
    build_bilingual_markdown,
    build_docx_bytes,
)
from app.publisher import (  # noqa: E402
    publish_to_feishu,
    publish_to_obsidian,
    upload_markdown_images_to_s3,
)
from app.schemas import ChatMessage, ParseConfig, ParsedBlock, ParsedDocument, TaskItem  # noqa: E402


def _make_sample_task_and_doc(out_dir: Path) -> tuple[TaskItem, ParsedDocument]:
    images_dir = out_dir / "images"
    images_dir.mkdir(parents=True, exist_ok=True)
    img_file = images_dir / "fig1.webp"
    Image.new("RGB", (64, 48), color=(30, 120, 210)).save(img_file, format="WEBP")

    task = TaskItem(
        id="t_v030",
        fileName="transformer_paper.pdf",
        filePath=str(out_dir / "transformer_paper.pdf"),
        fileSizeBytes=2048,
        pageCount=2,
        tier="standard",
        status="completed",
        progress=100,
        outputDir=str(out_dir),
        createdAt="2027-01-02T00:00:00+00:00",
    )
    doc = ParsedDocument(
        taskId="t_v030",
        pageCount=2,
        fullMarkdown=(
            "# Attention Is All You Need\n\n"
            "We propose the Transformer architecture.\n\n"
            "$$\\mathrm{Attention}(Q,K,V)$$\n\n"
            "![Figure 1](images/fig1.webp)\nModel overview.\n\n"
            "| Model | BLEU |\n| --- | --- |\n| Transformer | 28.4 |"
        ),
        blocks=[
            ParsedBlock(
                id="b_title",
                pageIndex=1,
                type="title",
                bbox=(0.1, 0.05, 0.9, 0.12),
                content="# Attention Is All You Need",
                translatedContent="# 注意力机制就是你所需要的全部",
            ),
            ParsedBlock(
                id="b_text",
                pageIndex=1,
                type="text",
                bbox=(0.1, 0.15, 0.9, 0.25),
                content="We propose the **Transformer** architecture.",
                translatedContent="我们提出了 Transformer 架构。",
            ),
            ParsedBlock(
                id="b_formula",
                pageIndex=1,
                type="formula",
                bbox=(0.2, 0.28, 0.8, 0.36),
                content="$$\\mathrm{Attention}(Q,K,V)$$",
                rawLatex="\\mathrm{Attention}(Q,K,V)",
            ),
            ParsedBlock(
                id="b_fig",
                pageIndex=2,
                type="figure",
                bbox=(0.1, 0.1, 0.9, 0.45),
                content="![Figure 1](images/fig1.webp)\nModel overview.",
                translatedContent="模型整体架构示意图。",
                imageUrl="images/fig1.webp",
            ),
            ParsedBlock(
                id="b_tbl",
                pageIndex=2,
                type="table",
                bbox=(0.1, 0.5, 0.9, 0.72),
                content="| Model | BLEU |\n| --- | --- |\n| Transformer | 28.4 |",
                rawHtml="<table><tr><th>Model</th><th>BLEU</th></tr><tr><td>Transformer</td><td>28.4</td></tr></table>",
            ),
        ],
        rawJson={},
    )
    return task, doc


class TestV030ChatExportAndPublish(unittest.TestCase):
    def test_multiturn_chat_with_bbox_citations(self) -> None:
        captured: list[dict] = []

        class MockChatHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                captured.append(body)
                reply_text = (
                    "本文提出了 Transformer 架构 [P1 · #b_text]，并在 WMT 上达到 28.4 BLEU [P2 · #b_tbl]。"
                )
                raw = json.dumps(
                    {"choices": [{"message": {"role": "assistant", "content": reply_text}}]}
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockChatHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                task, doc = _make_sample_task_and_doc(Path(td))
                cfg = ParseConfig(
                    aiBaseUrl=f"http://127.0.0.1:{port}/v1",
                    aiApiKey="sk-chat-test",
                    aiModel="gpt-4o-mini",
                )
                res = run_ai_chat(
                    task,
                    doc,
                    cfg,
                    [
                        ChatMessage(role="user", content="核心贡献是什么？"),
                        ChatMessage(role="assistant", content="提出了 Transformer。"),
                        ChatMessage(role="user", content="BLEU 分数是多少？请标注出处。"),
                    ],
                )
                self.assertEqual(len(captured[0]["messages"]), 4)  # system + 3 turns
                self.assertEqual([c.block_id for c in res.citations], ["b_text", "b_tbl"])
                self.assertEqual([c.page_index for c in res.citations], [1, 2])
        finally:
            server.shutdown()
            server.server_close()

    def test_bilingual_md_html_and_docx_export(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td)
            task, doc = _make_sample_task_and_doc(out_dir)

            bi_md = build_bilingual_markdown(task, doc, out_dir, embed_images=True)
            self.assertIn("> 我们提出了 Transformer 架构。", bi_md)
            self.assertIn("data:image/webp;base64,", bi_md)

            bi_html = build_bilingual_html(task, doc, out_dir)
            self.assertIn("data:image/webp;base64,", bi_html)
            self.assertIn("我们提出了 Transformer 架构。", bi_html)
            self.assertIn("<td>28.4</td>", bi_html)

            docx_bytes = build_docx_bytes(task, doc, out_dir, include_bilingual=True)
            parsed_docx = Document(io.BytesIO(docx_bytes))
            all_text = "\n".join(p.text for p in parsed_docx.paragraphs)
            self.assertIn("Attention Is All You Need", all_text)
            self.assertIn("【译文】我们提出了 Transformer 架构。", all_text)
            self.assertEqual(len(parsed_docx.tables), 1)
            self.assertEqual(parsed_docx.tables[0].cell(1, 1).text, "28.4")
            self.assertEqual(len(parsed_docx.inline_shapes), 1)

    def test_obsidian_feishu_and_s3_publisher(self) -> None:
        s3_puts: list[dict] = []
        feishu_posts: list[dict] = []

        class MockCloudHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_PUT(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                data = self.rfile.read(length)
                s3_puts.append(
                    {
                        "path": self.path,
                        "auth": self.headers.get("Authorization", ""),
                        "size": len(data),
                    }
                )
                self.send_response(200)
                self.end_headers()

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                feishu_posts.append(body)
                raw = json.dumps({"code": 0, "msg": "ok"}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockCloudHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                out_dir = root / "out"
                vault_dir = root / "vault"
                vault_dir.mkdir()
                task, doc = _make_sample_task_and_doc(out_dir)

                cfg = ParseConfig(
                    obsidianVaultDir=str(vault_dir),
                    obsidianSubfolder="Papers",
                    feishuWebhookUrl=f"http://127.0.0.1:{port}/feishu",
                    feishuWebhookSecret="sec_123",
                    imageHostEnabled=True,
                    imageHostEndpoint=f"http://127.0.0.1:{port}",
                    imageHostBucket="prism-bucket",
                    imageHostRegion="auto",
                    imageHostAccessKey="AKIA_TEST",
                    imageHostSecretKey="SECRET_TEST",
                    imageHostPublicUrl="https://cdn.example.com",
                )

                # 1. Local Obsidian vault copy mode
                obs_res = publish_to_obsidian(task, doc, cfg, include_bilingual=True, upload_images=False)
                assert obs_res.file_path is not None
                md_file = Path(obs_res.file_path)
                self.assertTrue(md_file.is_file())
                md_text = md_file.read_text(encoding="utf-8")
                self.assertIn("parsed_by: PrismDoc", md_text)
                self.assertIn("assets/transformer_paper/fig1.webp", md_text)
                self.assertTrue((vault_dir / "Papers" / "assets" / "transformer_paper" / "fig1.webp").is_file())

                # 2. S3 SigV4 image upload + rewrite
                rewritten, count = upload_markdown_images_to_s3(doc.full_markdown, task, out_dir, cfg)
                self.assertEqual(count, 1)
                self.assertIn("https://cdn.example.com/prismdoc/t_v030/fig1.webp", rewritten)
                self.assertTrue(s3_puts[0]["auth"].startswith("AWS4-HMAC-SHA256 "))

                # 3. Feishu interactive card + signature
                fs_res = publish_to_feishu(task, doc, cfg, include_bilingual=True)
                self.assertEqual(fs_res.target, "feishu")
                self.assertEqual(feishu_posts[0]["msg_type"], "interactive")
                self.assertIn("sign", feishu_posts[0])
                self.assertIn("timestamp", feishu_posts[0])
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
