from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.ai_service import run_collection_chat  # noqa: E402
from app.schemas import ChatMessage, ParseConfig, ParsedBlock, ParsedDocument, TaskItem  # noqa: E402
from app.semantic_service import hybrid_search, index_document_embeddings  # noqa: E402
from app.storage import TaskStorage  # noqa: E402
from app.webhook_service import send_document_webhook, send_test_webhook  # noqa: E402
import mcp_server  # noqa: E402


def _fake_embed(text: str) -> list[float]:
    low = text.lower()
    # 4D semantic basis: [gpu/memory, finance/revenue, attention/transformer, legal/contract]
    return [
        1.0 if any(k in low for k in ("gpu", "vram", "memory", "显存", "性能")) else 0.05,
        1.0 if any(k in low for k in ("revenue", "profit", "营收", "财报")) else 0.05,
        1.0 if any(k in low for k in ("attention", "transformer", "注意力")) else 0.05,
        1.0 if any(k in low for k in ("contract", "clause", "合同", "违约")) else 0.05,
    ]


class TestV050SemanticCollectionAndWebhook(unittest.TestCase):
    def test_hybrid_semantic_search_collection_chat_and_mcp(self) -> None:
        class MockAiEmbedHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                if self.path.endswith("/embeddings"):
                    inputs = body.get("input", [])
                    if isinstance(inputs, str):
                        inputs = [inputs]
                    data = [
                        {"index": idx, "embedding": _fake_embed(str(txt))}
                        for idx, txt in enumerate(inputs)
                    ]
                    raw = json.dumps({"data": data}).encode("utf-8")
                else:
                    reply = (
                        "文档一专注 GPU 显存优化 [D1 · P2 · #b_gpu]，"
                        "而文档二聚焦财报营收增长 32% [D2 · P1 · #b_rev]。"
                    )
                    raw = json.dumps(
                        {"choices": [{"message": {"role": "assistant", "content": reply}}]}
                    ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockAiEmbedHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                storage = TaskStorage(db_path=Path(td) / "tasks.db")
                t1 = TaskItem(
                    id="t_gpu",
                    fileName="flash_attention.pdf",
                    filePath="flash_attention.pdf",
                    fileSizeBytes=1000,
                    pageCount=2,
                    tier="standard",
                    status="completed",
                    progress=100,
                    createdAt="2027-01-02T00:00:00+00:00",
                )
                d1 = ParsedDocument(
                    taskId="t_gpu",
                    pageCount=2,
                    fullMarkdown="# FlashAttention\n\nIO-aware tiling minimizes GPU VRAM memory reads.",
                    blocks=[
                        ParsedBlock(
                            id="b_gpu",
                            pageIndex=2,
                            type="text",
                            bbox=(0.1, 0.2, 0.9, 0.4),
                            content="IO-aware tiling minimizes GPU VRAM memory reads.",
                        )
                    ],
                    rawJson={},
                )
                t2 = TaskItem(
                    id="t_fin",
                    fileName="q4_finance.pdf",
                    filePath="q4_finance.pdf",
                    fileSizeBytes=1000,
                    pageCount=1,
                    tier="standard",
                    status="completed",
                    progress=100,
                    createdAt="2027-01-02T00:01:00+00:00",
                )
                d2 = ParsedDocument(
                    taskId="t_fin",
                    pageCount=1,
                    fullMarkdown="# Q4 Report\n\nAnnual revenue grew by 32%.",
                    blocks=[
                        ParsedBlock(
                            id="b_rev",
                            pageIndex=1,
                            type="text",
                            bbox=(0.1, 0.3, 0.9, 0.5),
                            content="Annual revenue grew by 32%.",
                        )
                    ],
                    rawJson={},
                )
                storage.upsert_task(t1)
                storage.save_result(d1)
                storage.upsert_task(t2)
                storage.save_result(d2)

                cfg = ParseConfig(
                    aiBaseUrl=f"http://127.0.0.1:{port}/v1",
                    aiApiKey="sk-test",
                    aiModel="gpt-4o-mini",
                    embeddingEnabled=True,
                    embeddingModel="bge-m3",
                )

                n1 = index_document_embeddings(storage, d1, cfg)
                n2 = index_document_embeddings(storage, d2, cfg)
                self.assertEqual(n1, 1)
                self.assertEqual(n2, 1)
                stats = storage.get_embedding_stats()
                self.assertEqual(stats.indexed_tasks, 2)
                self.assertEqual(stats.indexed_blocks, 2)

                # Cross-lingual Chinese query matches English GPU VRAM block via cosine similarity!
                hits = hybrid_search(storage, "显存优化方案", cfg, limit=5, mode="hybrid")
                self.assertGreaterEqual(len(hits), 1)
                self.assertEqual(hits[0].task_id, "t_gpu")
                self.assertEqual(hits[0].match_type, "semantic")

                # Multi-document Collection Chat with cross-doc BBox citations
                col_res = run_collection_chat(
                    items=[(t1, d1), (t2, d2)],
                    storage=storage,
                    config=cfg,
                    history=[ChatMessage(role="user", content="横向对比这两份文档的核心主题")],
                )
                self.assertEqual(len(col_res.citations), 2)
                self.assertEqual(col_res.citations[0].task_id, "t_gpu")
                self.assertEqual(col_res.citations[0].doc_ref, "D1")
                self.assertEqual(col_res.citations[1].task_id, "t_fin")
                self.assertEqual(col_res.citations[1].doc_ref, "D2")

                # Verify MCP tools/list exposes prismdoc_semantic_search
                tools_resp = mcp_server.process_jsonrpc_message(
                    storage, {"jsonrpc": "2.0", "id": 10, "method": "tools/list", "params": {}}
                )
                assert tools_resp is not None
                names = [t["name"] for t in tools_resp["result"]["tools"]]
                self.assertIn("prismdoc_semantic_search", names)
        finally:
            server.shutdown()
            server.server_close()

    def test_webhook_callback_signature_headers_and_rag_chunks(self) -> None:
        received: list[dict] = []

        class MockWebhookHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                received.append(
                    {
                        "event": self.headers.get("X-PrismDoc-Event"),
                        "sig": self.headers.get("X-PrismDoc-Signature"),
                        "custom": self.headers.get("X-Custom-Auth"),
                        "body": body,
                    }
                )
                raw = json.dumps({"ok": True}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockWebhookHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            cfg = ParseConfig(
                webhookEnabled=True,
                webhookUrl=f"http://127.0.0.1:{port}/hook",
                webhookSecret="whsec_test",
                webhookHeaderName="X-Custom-Auth",
                webhookHeaderValue="Bearer custom123",
                webhookIncludeRagChunks=True,
            )

            test_res = send_test_webhook(cfg)
            self.assertTrue(test_res.ok)
            self.assertEqual(test_res.status_code, 200)

            task = TaskItem(
                id="t_wh",
                fileName="demo.pdf",
                filePath="demo.pdf",
                fileSizeBytes=500,
                pageCount=1,
                tier="standard",
                status="completed",
                progress=100,
                createdAt="2027-01-02T00:00:00+00:00",
            )
            doc = ParsedDocument(
                taskId="t_wh",
                pageCount=1,
                fullMarkdown="# Title\n\nBody text.",
                blocks=[
                    ParsedBlock(
                        id="b1",
                        pageIndex=1,
                        type="title",
                        bbox=(0.1, 0.1, 0.9, 0.2),
                        content="# Title",
                    ),
                    ParsedBlock(
                        id="b2",
                        pageIndex=1,
                        type="text",
                        bbox=(0.1, 0.25, 0.9, 0.4),
                        content="Body text.",
                    ),
                ],
                rawJson={},
            )
            code = send_document_webhook(task, doc, cfg)
            self.assertEqual(code, 200)
            self.assertEqual(len(received), 2)
            doc_evt = received[1]
            self.assertEqual(doc_evt["event"], "document.parsed")
            self.assertTrue(str(doc_evt["sig"]).startswith("sha256="))
            self.assertEqual(doc_evt["custom"], "Bearer custom123")
            self.assertIn("ragChunks", doc_evt["body"])
            self.assertGreaterEqual(len(doc_evt["body"]["ragChunks"]), 1)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
