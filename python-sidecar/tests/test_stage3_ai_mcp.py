from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.ai_service import run_ai_analysis  # noqa: E402
from app.schemas import ParseConfig, ParsedBlock, ParsedDocument, TaskItem  # noqa: E402
from app.storage import TaskStorage  # noqa: E402
import mcp_server  # noqa: E402


class TestStage3AiAndMcp(unittest.TestCase):
    def test_openai_compatible_ai_analysis(self) -> None:
        received: list[dict] = []

        class MockOpenAIHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                received.append({"auth": self.headers.get("Authorization"), "body": body})
                resp = {
                    "id": "chatcmpl-test",
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "### 核心结论\nTransformer 基于纯注意力机制。",
                            }
                        }
                    ],
                }
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockOpenAIHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            task = TaskItem(
                id="t_ai1",
                fileName="paper.pdf",
                filePath="paper.pdf",
                fileSizeBytes=500,
                pageCount=1,
                tier="standard",
                status="completed",
                progress=100,
                createdAt="2027-01-01T00:00:00+00:00",
            )
            doc = ParsedDocument(
                taskId="t_ai1",
                pageCount=1,
                fullMarkdown="# Attention Is All You Need\nTransformer uses self-attention.",
                blocks=[],
                rawJson={},
            )
            cfg = ParseConfig(
                aiBaseUrl=f"http://127.0.0.1:{port}/v1",
                aiApiKey="sk-test-ai",
                aiModel="deepseek-chat",
            )
            res = run_ai_analysis(task, doc, cfg, action="summarize")
            self.assertEqual(res.model, "deepseek-chat")
            self.assertIn("核心结论", res.content)
            self.assertEqual(received[0]["auth"], "Bearer sk-test-ai")
            self.assertEqual(received[0]["body"]["model"], "deepseek-chat")
        finally:
            server.shutdown()
            server.server_close()

    def test_local_mcp_server_jsonrpc_tools(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            storage = TaskStorage(db_path=Path(td) / "tasks.db")
            task = TaskItem(
                id="t_mcp1",
                fileName="finance_q4.pdf",
                filePath="finance_q4.pdf",
                fileSizeBytes=1000,
                pageCount=2,
                tier="standard",
                status="completed",
                progress=100,
                createdAt="2027-01-01T00:00:00+00:00",
            )
            doc = ParsedDocument(
                taskId="t_mcp1",
                pageCount=2,
                fullMarkdown="# Q4 财报\n\n营收增长 28.5%。",
                blocks=[
                    ParsedBlock(
                        id="b_1",
                        pageIndex=1,
                        type="title",
                        bbox=(0.1, 0.1, 0.9, 0.2),
                        content="# Q4 财报",
                    ),
                    ParsedBlock(
                        id="b_2",
                        pageIndex=2,
                        type="text",
                        bbox=(0.1, 0.2, 0.9, 0.4),
                        content="营收增长 28.5%。",
                    ),
                ],
                rawJson={},
            )
            storage.upsert_task(task)
            storage.save_result(doc)

            init_resp = mcp_server.process_jsonrpc_message(
                storage, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}
            )
            assert init_resp is not None
            self.assertEqual(init_resp["result"]["serverInfo"]["name"], "prismdoc")

            list_tools = mcp_server.process_jsonrpc_message(
                storage, {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}
            )
            assert list_tools is not None
            tool_names = [t["name"] for t in list_tools["result"]["tools"]]
            self.assertIn("prismdoc_search", tool_names)
            self.assertIn("prismdoc_get_rag_chunks", tool_names)

            search_resp = mcp_server.process_jsonrpc_message(
                storage,
                {
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/call",
                    "params": {"name": "prismdoc_search", "arguments": {"query": "营收"}},
                },
            )
            assert search_resp is not None
            hits = json.loads(search_resp["result"]["content"][0]["text"])
            self.assertEqual(len(hits), 1)
            self.assertEqual(hits[0]["taskId"], "t_mcp1")
            self.assertEqual(hits[0]["pageIndex"], 2)

            chunks_resp = mcp_server.process_jsonrpc_message(
                storage,
                {
                    "jsonrpc": "2.0",
                    "id": 4,
                    "method": "tools/call",
                    "params": {"name": "prismdoc_get_rag_chunks", "arguments": {"task_id": "t_mcp1"}},
                },
            )
            assert chunks_resp is not None
            chunks = json.loads(chunks_resp["result"]["content"][0]["text"])
            self.assertGreaterEqual(len(chunks), 1)
            self.assertEqual(chunks[0]["section_path"], ["Q4 财报"])


if __name__ == "__main__":
    unittest.main()
