from contextlib import contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from threading import Lock
from typing import Any, Iterator, Optional

from .config import get_app_data_dir
from .schemas import GlobalSearchHit, ParseConfig, ParsedDocument, SemanticIndexStats, TaskItem


class TaskStorage:
    """SQLite-backed persistence for task history and parsed documents."""

    def __init__(self, db_path: Optional[Path] = None) -> None:
        self._db_path = db_path or (get_app_data_dir() / "tasks.db")
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = Lock()
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self._db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    file_name TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    file_size_bytes INTEGER NOT NULL,
                    page_count INTEGER NOT NULL DEFAULT 0,
                    page_range TEXT,
                    tier TEXT NOT NULL,
                    status TEXT NOT NULL,
                    stage TEXT,
                    progress INTEGER NOT NULL DEFAULT 0,
                    duration_ms INTEGER,
                    error_message TEXT,
                    output_dir TEXT,
                    created_at TEXT NOT NULL,
                    config_json TEXT
                );

                CREATE TABLE IF NOT EXISTS task_results (
                    task_id TEXT PRIMARY KEY,
                    doc_json TEXT NOT NULL,
                    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS task_blocks_index (
                    task_id TEXT NOT NULL,
                    block_id TEXT NOT NULL,
                    page_index INTEGER NOT NULL,
                    block_type TEXT NOT NULL,
                    content TEXT NOT NULL,
                    PRIMARY KEY (task_id, block_id),
                    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_blocks_task ON task_blocks_index(task_id);

                CREATE TABLE IF NOT EXISTS block_embeddings (
                    task_id TEXT NOT NULL,
                    block_id TEXT NOT NULL,
                    model TEXT NOT NULL,
                    dim INTEGER NOT NULL,
                    vector_blob BLOB NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (task_id, block_id),
                    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_emb_task ON block_embeddings(task_id);
                """
            )
            # Safe schema migration for existing DBs created before Stage 1
            cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(tasks)").fetchall()
            }
            if "page_range" not in cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN page_range TEXT;")

            # Backfill search index for any previously completed tasks missing index rows
            unindexed = conn.execute(
                """
                SELECT r.task_id, r.doc_json
                FROM task_results r
                WHERE NOT EXISTS (
                    SELECT 1 FROM task_blocks_index i WHERE i.task_id = r.task_id
                )
                """
            ).fetchall()
            for row in unindexed:
                try:
                    doc = ParsedDocument.model_validate(json.loads(row["doc_json"]))
                    self._index_document_rows(conn, doc)
                except Exception:
                    pass

    @staticmethod
    def _index_document_rows(conn: sqlite3.Connection, doc: ParsedDocument) -> None:
        conn.execute("DELETE FROM task_blocks_index WHERE task_id = ?", (doc.task_id,))
        rows = [
            (doc.task_id, b.id, b.page_index, b.type, b.content)
            for b in doc.blocks
            if b.content and b.content.strip()
        ]
        if rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO task_blocks_index
                (task_id, block_id, page_index, block_type, content)
                VALUES (?, ?, ?, ?, ?)
                """,
                rows,
            )

    def upsert_task(
        self, task: TaskItem, config: Optional[ParseConfig] = None
    ) -> None:
        config_str = (
            json.dumps(config.model_dump(by_alias=True), ensure_ascii=False)
            if config is not None
            else None
        )
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO tasks (
                    id, file_name, file_path, file_size_bytes, page_count, page_range,
                    tier, status, stage, progress, duration_ms,
                    error_message, output_dir, created_at, config_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    file_name = excluded.file_name,
                    file_path = excluded.file_path,
                    file_size_bytes = excluded.file_size_bytes,
                    page_count = excluded.page_count,
                    page_range = excluded.page_range,
                    tier = excluded.tier,
                    status = excluded.status,
                    stage = excluded.stage,
                    progress = excluded.progress,
                    duration_ms = excluded.duration_ms,
                    error_message = excluded.error_message,
                    output_dir = excluded.output_dir,
                    config_json = COALESCE(excluded.config_json, tasks.config_json)
                """,
                (
                    task.id,
                    task.file_name,
                    task.file_path,
                    task.file_size_bytes,
                    task.page_count,
                    task.page_range,
                    task.tier,
                    task.status,
                    task.stage,
                    task.progress,
                    task.duration_ms,
                    task.error_message,
                    task.output_dir,
                    task.created_at,
                    config_str,
                ),
            )

    def load_all_tasks(self) -> tuple[dict[str, TaskItem], dict[str, ParseConfig]]:
        tasks: dict[str, TaskItem] = {}
        configs: dict[str, ParseConfig] = {}
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM tasks ORDER BY created_at DESC"
            ).fetchall()
            for row in rows:
                status = row["status"]
                stage = row["stage"]
                error_msg = row["error_message"]
                progress = row["progress"]

                # Recover interrupted tasks from previous process exit
                interrupted = status in ("queued", "processing")
                if interrupted:
                    status = "failed"
                    stage = "解析中断"
                    progress = 0
                    error_msg = "应用重启导致上次解析中断，请点击「重新解析」继续。"

                item = TaskItem(
                    id=row["id"],
                    fileName=row["file_name"],
                    filePath=row["file_path"],
                    fileSizeBytes=row["file_size_bytes"],
                    pageCount=row["page_count"],
                    pageRange=row["page_range"],
                    tier=row["tier"],
                    status=status,
                    stage=stage,
                    progress=progress,
                    durationMs=row["duration_ms"],
                    errorMessage=error_msg,
                    outputDir=row["output_dir"],
                    createdAt=row["created_at"],
                )
                tasks[item.id] = item

                if interrupted:
                    conn.execute(
                        "UPDATE tasks SET status = ?, stage = ?, progress = ?, error_message = ? WHERE id = ?",
                        (status, stage, progress, error_msg, item.id),
                    )

                if row["config_json"]:
                    try:
                        configs[item.id] = ParseConfig.model_validate(
                            json.loads(row["config_json"])
                        )
                    except Exception:
                        pass
        return tasks, configs

    def save_result(self, doc: ParsedDocument) -> None:
        payload = json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO task_results (task_id, doc_json)
                VALUES (?, ?)
                ON CONFLICT(task_id) DO UPDATE SET doc_json = excluded.doc_json
                """,
                (doc.task_id, payload),
            )
            self._index_document_rows(conn, doc)

    def search_blocks(
        self,
        query: str,
        limit: int = 40,
        task_ids: Optional[list[str]] = None,
    ) -> list[GlobalSearchHit]:
        q = query.strip()
        if not q:
            return []
        like_pat = f"%{q.lower()}%"
        params: list[Any] = [like_pat]
        where_extra = ""
        if task_ids:
            placeholders = ",".join("?" for _ in task_ids)
            where_extra = f" AND i.task_id IN ({placeholders})"
            params.extend(task_ids)
        params.append(max(1, min(100, limit)))
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT i.task_id, t.file_name, i.block_id, i.page_index, i.block_type, i.content
                FROM task_blocks_index i
                JOIN tasks t ON t.id = i.task_id
                WHERE LOWER(i.content) LIKE ?{where_extra}
                ORDER BY t.created_at DESC, i.page_index ASC
                LIMIT ?
                """,
                tuple(params),
            ).fetchall()

        hits: list[GlobalSearchHit] = []
        q_low = q.lower()
        for row in rows:
            raw_text = " ".join(str(row["content"]).split())
            pos = raw_text.lower().find(q_low)
            if pos >= 0:
                start = max(0, pos - 36)
                end = min(len(raw_text), pos + len(q) + 64)
                prefix = "..." if start > 0 else ""
                suffix = "..." if end < len(raw_text) else ""
                snippet = f"{prefix}{raw_text[start:end]}{suffix}"
            else:
                snippet = raw_text[:100]

            hits.append(
                GlobalSearchHit(
                    taskId=row["task_id"],
                    fileName=row["file_name"],
                    blockId=row["block_id"],
                    pageIndex=row["page_index"],
                    blockType=row["block_type"],
                    snippet=snippet,
                    matchType="keyword",
                )
            )
        return hits

    def save_block_embeddings(
        self,
        task_id: str,
        model: str,
        items: list[tuple[str, int, bytes]],
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM block_embeddings WHERE task_id = ?", (task_id,))
            if items:
                conn.executemany(
                    """
                    INSERT OR REPLACE INTO block_embeddings
                    (task_id, block_id, model, dim, vector_blob, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    [(task_id, bid, model, dim, blob, now) for bid, dim, blob in items],
                )

    def load_block_embeddings(
        self,
        task_ids: Optional[list[str]] = None,
        model: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if task_ids:
            placeholders = ",".join("?" for _ in task_ids)
            clauses.append(f"e.task_id IN ({placeholders})")
            params.extend(task_ids)
        if model:
            clauses.append("e.model = ?")
            params.append(model)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT
                    e.task_id, t.file_name, e.block_id, e.model, e.dim, e.vector_blob,
                    i.page_index, i.block_type, i.content
                FROM block_embeddings e
                JOIN tasks t ON t.id = e.task_id
                JOIN task_blocks_index i ON i.task_id = e.task_id AND i.block_id = e.block_id
                {where_sql}
                """,
                tuple(params),
            ).fetchall()
        return [dict(r) for r in rows]

    def get_embedding_stats(self) -> SemanticIndexStats:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt, COUNT(DISTINCT task_id) AS tcnt, MAX(model) AS mdl
                FROM block_embeddings
                """
            ).fetchone()
        return SemanticIndexStats(
            indexedBlocks=int(row["cnt"] or 0) if row else 0,
            indexedTasks=int(row["tcnt"] or 0) if row else 0,
            model=row["mdl"] if row else None,
        )

    def load_result(self, task_id: str) -> Optional[ParsedDocument]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT doc_json FROM task_results WHERE task_id = ?",
                (task_id,),
            ).fetchone()
        if not row:
            return None
        try:
            return ParsedDocument.model_validate(json.loads(row["doc_json"]))
        except Exception:
            return None

    def delete_result(self, task_id: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM block_embeddings WHERE task_id = ?", (task_id,))
            conn.execute("DELETE FROM task_blocks_index WHERE task_id = ?", (task_id,))
            conn.execute("DELETE FROM task_results WHERE task_id = ?", (task_id,))

    def delete_task(self, task_id: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM block_embeddings WHERE task_id = ?", (task_id,))
            conn.execute("DELETE FROM task_blocks_index WHERE task_id = ?", (task_id,))
            conn.execute("DELETE FROM task_results WHERE task_id = ?", (task_id,))
            conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
