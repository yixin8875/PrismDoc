import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from PIL import Image

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.mineru_adapter import MockMinerUAdapter  # noqa: E402
from app.queue_manager import TaskQueueManager  # noqa: E402
from app.schemas import TaskItem  # noqa: E402
from app.storage import TaskStorage  # noqa: E402


class TestSQLitePersistence(unittest.TestCase):
    def test_history_survives_restart_and_recovers_interrupted(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            old_env = os.environ.get("MINERU_STUDIO_DATA_DIR")
            os.environ["MINERU_STUDIO_DATA_DIR"] = td
            try:
                db_path = Path(td) / "tasks.db"
                pdf_path = Path(td) / "persist_demo.pdf"
                Image.new("RGB", (600, 800), "white").save(pdf_path)

                storage1 = TaskStorage(db_path=db_path)
                qm1 = TaskQueueManager(adapter=MockMinerUAdapter(), storage=storage1)
                created = qm1.create_tasks([str(pdf_path)])
                tid = created[0].id

                # Wait for worker thread to complete
                deadline = time.time() + 10
                while time.time() < deadline:
                    t = qm1.get_task(tid)
                    if t and t.status in ("completed", "failed"):
                        break
                    time.sleep(0.1)

                t_done = qm1.get_task(tid)
                self.assertIsNotNone(t_done)
                self.assertEqual(t_done.status, "completed")  # type: ignore[union-attr]

                # Inject an interrupted "processing" task directly into SQLite
                storage1.upsert_task(
                    TaskItem(
                        id="t_interrupted",
                        fileName="crashed.pdf",
                        filePath=str(pdf_path),
                        fileSizeBytes=100,
                        pageCount=1,
                        tier="standard",
                        status="processing",
                        stage="版面分析 50%",
                        progress=50,
                        createdAt="2026-01-01T00:00:00+00:00",
                    )
                )
                qm1.shutdown()

                # Simulate fresh Sidecar restart with new TaskQueueManager
                storage2 = TaskStorage(db_path=db_path)
                qm2 = TaskQueueManager(adapter=MockMinerUAdapter(), storage=storage2)
                try:
                    tasks_after = {t.id: t for t in qm2.list_tasks()}
                    self.assertIn(tid, tasks_after)
                    self.assertEqual(tasks_after[tid].status, "completed")

                    # Result must load seamlessly from SQLite after restart
                    restored_doc = qm2.get_result(tid)
                    self.assertIsNotNone(restored_doc)
                    self.assertEqual(restored_doc.task_id, tid)  # type: ignore[union-attr]
                    self.assertGreaterEqual(len(restored_doc.blocks), 4)  # type: ignore[union-attr]

                    # Interrupted task must be safely transitioned to failed
                    self.assertIn("t_interrupted", tasks_after)
                    self.assertEqual(tasks_after["t_interrupted"].status, "failed")
                    self.assertIn("中断", tasks_after["t_interrupted"].error_message or "")

                    # Delete persists cleanly
                    self.assertTrue(qm2.delete_task(tid))
                    self.assertIsNone(storage2.load_result(tid))
                finally:
                    qm2.shutdown()
            finally:
                if old_env is None:
                    os.environ.pop("MINERU_STUDIO_DATA_DIR", None)
                else:
                    os.environ["MINERU_STUDIO_DATA_DIR"] = old_env


if __name__ == "__main__":
    unittest.main()
