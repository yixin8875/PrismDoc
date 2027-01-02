from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.diagnostics import (  # noqa: E402
    build_diagnostics_report,
    check_endpoints_connectivity,
    clear_render_cache,
    install_diagnostics_logging,
    record_diagnostic_log,
)
from app.schemas import ParseConfig, SidecarHealth, TaskItem  # noqa: E402
from app.storage import TaskStorage  # noqa: E402


class TestV100DiagnosticsAndCache(unittest.TestCase):
    def test_diagnostics_report_logs_cache_clear_and_connectivity(self) -> None:
        install_diagnostics_logging()
        record_diagnostic_log("v1.0.0 diagnostic smoke test")

        class MockPingHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                pass

            def do_GET(self) -> None:
                raw = json.dumps({"status": "ok"}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = HTTPServer(("127.0.0.1", 0), MockPingHandler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()

        try:
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                cache_dir = root / "cache"
                out_dir = root / "outputs"
                model_dir = root / "models"
                (cache_dir / "t_1").mkdir(parents=True)
                out_dir.mkdir(parents=True)
                model_dir.mkdir(parents=True)
                (cache_dir / "t_1" / "page_1.png").write_bytes(b"x" * (64 * 1024))
                (out_dir / "demo.md").write_text("# Demo", encoding="utf-8")

                storage = TaskStorage(db_path=root / "tasks.db")
                storage.upsert_task(
                    TaskItem(
                        id="t_1",
                        fileName="demo.pdf",
                        filePath="demo.pdf",
                        fileSizeBytes=100,
                        pageCount=1,
                        tier="standard",
                        status="completed",
                        progress=100,
                        createdAt="2027-01-02T00:00:00+00:00",
                    )
                )

                cfg = ParseConfig(
                    outputDir=str(out_dir),
                    modelDir=str(model_dir),
                    remoteBaseUrl=f"http://127.0.0.1:{port}/api/v4",
                    aiBaseUrl=f"http://127.0.0.1:{port}/v1",
                    embeddingEnabled=True,
                    webhookEnabled=False,
                )
                health = SidecarHealth(
                    status="ok",
                    mineruVersion="4.5.8",
                    device="cuda",
                    deviceName="RTX 3060",
                    mode="real",
                )

                with patch("app.diagnostics.get_app_data_dir", return_value=root), patch(
                    "app.diagnostics.get_default_cache_dir", return_value=cache_dir
                ):
                    report = build_diagnostics_report(storage, cfg, health)
                    self.assertEqual(report.app_version, "1.0.0")
                    self.assertEqual(report.tasks_total, 1)
                    self.assertEqual(report.tasks_completed, 1)
                    self.assertGreater(report.cache_size_mb, 0.0)
                    self.assertTrue(
                        any("v1.0.0 diagnostic smoke test" in line for line in report.recent_logs)
                    )

                    cleared = clear_render_cache()
                    self.assertEqual(cleared.removed_files, 1)
                    self.assertGreater(cleared.freed_mb, 0.0)
                    # Outputs & DB must remain untouched
                    self.assertTrue((out_dir / "demo.md").is_file())
                    self.assertTrue((root / "tasks.db").is_file())

                checks = check_endpoints_connectivity(cfg)
                self.assertEqual(len(checks), 4)
                by_name = {c.name: c for c in checks}
                self.assertEqual(by_name["MinerU 云端 API"].status, "ok")
                self.assertEqual(by_name["AI 对话 / 伴读接口"].status, "ok")
                self.assertEqual(by_name["语义向量 Embedding"].status, "ok")
                self.assertEqual(by_name["Webhook 自动化回调"].status, "unconfigured")
        finally:
            server.shutdown()
            server.server_close()

    def test_fastapi_async_routes_have_asyncio_and_respond(self) -> None:
        from fastapi.testclient import TestClient
        import app.main as main_mod

        with TestClient(main_mod.app) as client:
            res_search = client.get("/api/search", params={"q": "nonexistent_term_xyz", "mode": "keyword"})
            self.assertEqual(res_search.status_code, 200)
            self.assertIsInstance(res_search.json(), list)

            res_reocr = client.post(
                "/api/tasks/nonexistent_task/reocr-region",
                json={"pageIndex": 1, "bbox": [0.1, 0.1, 0.5, 0.5], "mode": "auto"},
            )
            self.assertEqual(res_reocr.status_code, 404)

            res_conn = client.post("/api/diagnostics/check-connectivity")
            self.assertEqual(res_conn.status_code, 200)
            self.assertIsInstance(res_conn.json(), list)


if __name__ == "__main__":
    unittest.main()
