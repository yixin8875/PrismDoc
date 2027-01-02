"""
PrismDoc Local MCP Server (stdio JSON-RPC 2.0)

Allows Claude Desktop, Cursor, Antigravity, or any MCP-compatible AI Agent to query
and read documents parsed by PrismDoc directly from the local SQLite database.

Tools exposed:
  - prismdoc_list_documents
  - prismdoc_search
  - prismdoc_read_document
  - prismdoc_get_rag_chunks
"""

import json
from pathlib import Path
import sys
from typing import Any

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.config import load_config  # noqa: E402
from app.exporters import build_rag_chunks  # noqa: E402
from app.semantic_service import hybrid_search  # noqa: E402
from app.storage import TaskStorage  # noqa: E402

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "prismdoc", "version": "0.5.0"}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "prismdoc_list_documents",
        "description": "List all documents parsed and indexed by PrismDoc locally.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "default": 20, "description": "Maximum number of tasks to return."}
            },
        },
    },
    {
        "name": "prismdoc_search",
        "description": "Full-text keyword search across all PrismDoc parsed documents (supports Chinese and English).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Keyword or phrase to search for."},
                "limit": {"type": "integer", "default": 20},
            },
            "required": ["query"],
        },
    },
    {
        "name": "prismdoc_semantic_search",
        "description": "Hybrid semantic + keyword search across all PrismDoc parsed documents using local SQLite vector embeddings (supports cross-lingual natural language queries).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Natural language query or concept."},
                "limit": {"type": "integer", "default": 15},
                "mode": {
                    "type": "string",
                    "enum": ["hybrid", "semantic", "keyword"],
                    "default": "hybrid",
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "prismdoc_read_document",
        "description": "Read parsed Markdown content from a specific PrismDoc task, optionally filtered by page range.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "description": "PrismDoc task ID (from prismdoc_list_documents or prismdoc_search)."},
                "page_start": {"type": "integer", "description": "Optional 1-based start page."},
                "page_end": {"type": "integer", "description": "Optional 1-based end page."},
            },
            "required": ["task_id"],
        },
    },
    {
        "name": "prismdoc_get_rag_chunks",
        "description": "Retrieve heading-aware RAG semantic chunks (with section_path, pages, and normalized bboxes) for a parsed document.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "description": "PrismDoc task ID."},
                "max_chars": {"type": "integer", "default": 1200},
            },
            "required": ["task_id"],
        },
    },
]


def handle_tool_call(storage: TaskStorage, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "prismdoc_list_documents":
        limit = max(1, min(100, int(arguments.get("limit", 20))))
        tasks_map, _ = storage.load_all_tasks()
        items = sorted(tasks_map.values(), key=lambda t: t.created_at, reverse=True)[:limit]
        summary = [
            {
                "task_id": t.id,
                "file_name": t.file_name,
                "status": t.status,
                "page_count": t.page_count,
                "tier": t.tier,
                "created_at": t.created_at,
            }
            for t in items
        ]
        return {"content": [{"type": "text", "text": json.dumps(summary, ensure_ascii=False, indent=2)}]}

    if name == "prismdoc_search":
        query = str(arguments.get("query") or "").strip()
        limit = max(1, min(100, int(arguments.get("limit", 20))))
        hits = storage.search_blocks(query, limit=limit)
        payload = [h.model_dump(by_alias=True) for h in hits]
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}]}

    if name == "prismdoc_semantic_search":
        query = str(arguments.get("query") or "").strip()
        limit = max(1, min(50, int(arguments.get("limit", 15))))
        mode_raw = str(arguments.get("mode") or "hybrid")
        mode = mode_raw if mode_raw in ("hybrid", "semantic", "keyword") else "hybrid"
        cfg = load_config()
        hits = hybrid_search(storage=storage, query=query, config=cfg, limit=limit, mode=mode)  # type: ignore[arg-type]
        payload = [h.model_dump(by_alias=True) for h in hits]
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}]}

    if name == "prismdoc_read_document":
        task_id = str(arguments.get("task_id") or "").strip()
        doc = storage.load_result(task_id)
        if not doc:
            return {
                "isError": True,
                "content": [{"type": "text", "text": f"Document not found or not completed: {task_id}"}],
            }
        p_start = arguments.get("page_start")
        p_end = arguments.get("page_end")
        if p_start is not None or p_end is not None:
            lo = int(p_start) if p_start is not None else 1
            hi = int(p_end) if p_end is not None else doc.page_count
            selected = [b.content for b in doc.blocks if lo <= b.page_index <= hi]
            text = "\n\n".join(selected)
        else:
            text = doc.full_markdown
        return {"content": [{"type": "text", "text": text}]}

    if name == "prismdoc_get_rag_chunks":
        task_id = str(arguments.get("task_id") or "").strip()
        max_chars = max(200, min(8000, int(arguments.get("max_chars", 1200))))
        tasks_map, _ = storage.load_all_tasks()
        task = tasks_map.get(task_id)
        doc = storage.load_result(task_id)
        if not task or not doc:
            return {
                "isError": True,
                "content": [{"type": "text", "text": f"Document not found or not completed: {task_id}"}],
            }
        chunks = build_rag_chunks(task, doc, max_chars=max_chars)
        return {"content": [{"type": "text", "text": json.dumps(chunks, ensure_ascii=False, indent=2)}]}

    return {
        "isError": True,
        "content": [{"type": "text", "text": f"Unknown tool: {name}"}],
    }


def process_jsonrpc_message(storage: TaskStorage, msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    # Notifications have no id and expect no response
    if method == "notifications/initialized" or req_id is None:
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        arguments = params.get("arguments") or {}
        result = handle_tool_call(storage, tool_name, arguments)
        return {"jsonrpc": "2.0", "id": req_id, "result": result}

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def main() -> None:
    storage = TaskStorage()
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
            resp = process_jsonrpc_message(storage, msg)
        except Exception as exc:
            resp = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32603, "message": str(exc)},
            }
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
