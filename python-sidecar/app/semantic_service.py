from array import array
import math
from typing import Literal, Optional
import httpx

from .schemas import GlobalSearchHit, ParseConfig, ParsedDocument, SemanticIndexStats
from .storage import TaskStorage

EMBED_BATCH_SIZE = 32
MAX_EMBED_TEXT_CHARS = 1800


def _resolve_embedding_params(config: ParseConfig) -> tuple[str, dict[str, str], str]:
    base_url = (config.embedding_base_url or config.ai_base_url or "").strip().rstrip("/")
    if not base_url:
        raise ValueError("未配置 Embedding 接口 Base URL，请在「设置 → AI 与双语伴读」填写。")

    api_key = (config.embedding_api_key or config.ai_api_key or "").strip()
    is_local = any(h in base_url.lower() for h in ("127.0.0.1", "localhost", "0.0.0.0"))
    if not api_key and not is_local:
        raise ValueError("未配置 Embedding API Key（本地 Ollama 无需填写）。")

    model = (config.embedding_model or "text-embedding-3-small").strip()
    endpoint = base_url if base_url.endswith("/embeddings") else f"{base_url}/embeddings"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return endpoint, headers, model


def _normalize_float32(vec: list[float]) -> tuple[int, bytes]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 0.0:
        unit = [v / norm for v in vec]
    else:
        unit = vec
    arr = array("f", unit)
    return len(arr), arr.tobytes()


def _dot_blob(q_arr: array, blob: bytes) -> float:
    cand = array("f")
    cand.frombytes(blob)
    if len(cand) != len(q_arr):
        return 0.0
    return float(sum(a * b for a, b in zip(q_arr, cand)))


def embed_texts(texts: list[str], config: ParseConfig) -> tuple[list[tuple[int, bytes]], str]:
    """Call OpenAI/Ollama-compatible /embeddings endpoint and return normalized float32 blobs."""
    endpoint, headers, model = _resolve_embedding_params(config)
    results: list[tuple[int, bytes]] = []

    with httpx.Client(timeout=60.0, follow_redirects=True) as client:
        for i in range(0, len(texts), EMBED_BATCH_SIZE):
            batch = [t[:MAX_EMBED_TEXT_CHARS] for t in texts[i : i + EMBED_BATCH_SIZE]]
            resp = client.post(
                endpoint,
                headers=headers,
                json={"model": model, "input": batch},
            )
            if resp.status_code in (401, 403):
                raise ValueError(f"Embedding 鉴权失败 (HTTP {resp.status_code})")
            if resp.status_code >= 400:
                raise ValueError(f"Embedding 请求失败 (HTTP {resp.status_code})：{resp.text[:220]}")
            data = resp.json().get("data") or []
            # Preserve exact ordering by index
            data_sorted = sorted(data, key=lambda item: int(item.get("index", 0)))
            if len(data_sorted) != len(batch):
                raise ValueError("Embedding 返回向量数量与输入不匹配")
            for item in data_sorted:
                emb = item.get("embedding") or []
                results.append(_normalize_float32([float(x) for x in emb]))

    return results, model


def index_document_embeddings(
    storage: TaskStorage,
    doc: ParsedDocument,
    config: ParseConfig,
) -> int:
    """Embed all readable blocks in a ParsedDocument and persist into SQLite."""
    target_blocks = [
        b for b in doc.blocks if b.content and b.content.strip() and len(b.content.strip()) >= 3
    ]
    if not target_blocks:
        return 0

    texts = [
        f"{b.content.strip()}\n{b.translated_content.strip()}"
        if b.translated_content and b.translated_content.strip()
        else b.content.strip()
        for b in target_blocks
    ]
    blobs, model = embed_texts(texts, config)
    rows = [(b.id, dim, blob) for b, (dim, blob) in zip(target_blocks, blobs)]
    storage.save_block_embeddings(doc.task_id, model, rows)
    return len(rows)


def reindex_all_documents(
    storage: TaskStorage,
    config: ParseConfig,
) -> SemanticIndexStats:
    """Rebuild SQLite vector embeddings for all completed tasks."""
    tasks_map, _ = storage.load_all_tasks()
    for tid, task in tasks_map.items():
        if task.status != "completed":
            continue
        doc = storage.load_result(tid)
        if doc:
            index_document_embeddings(storage, doc, config)
    return storage.get_embedding_stats()


def hybrid_search(
    storage: TaskStorage,
    query: str,
    config: ParseConfig,
    limit: int = 30,
    mode: Literal["keyword", "semantic", "hybrid"] = "hybrid",
    task_ids: Optional[list[str]] = None,
) -> list[GlobalSearchHit]:
    """
    Reciprocal Rank Fusion (RRF) combining SQLite keyword matches + cosine vector similarity.
    Gracefully degrades to keyword search when embeddings are unconfigured or empty.
    """
    q = query.strip()
    if not q:
        return []

    kw_hits = (
        storage.search_blocks(q, limit=max(limit, 40), task_ids=task_ids)
        if mode in ("keyword", "hybrid")
        else []
    )
    if mode == "keyword":
        return kw_hits[:limit]

    # Attempt semantic vector lookup when embeddings exist
    sem_rows: list[tuple[float, dict]] = []
    try:
        model = (config.embedding_model or "text-embedding-3-small").strip()
        stored = storage.load_block_embeddings(task_ids=task_ids, model=model)
        if not stored:
            # Fallback to whatever model was previously indexed
            stored = storage.load_block_embeddings(task_ids=task_ids)
        if stored:
            q_blobs, _ = embed_texts([q], config)
            q_arr = array("f")
            q_arr.frombytes(q_blobs[0][1])
            for row in stored:
                sim = _dot_blob(q_arr, row["vector_blob"])
                if sim > 0.15:
                    sem_rows.append((sim, row))
            sem_rows.sort(key=lambda x: x[0], reverse=True)
            sem_rows = sem_rows[: max(limit * 2, 40)]
    except Exception:
        # Never break search if embedding endpoint is offline/unconfigured
        if mode == "semantic":
            return []
        return kw_hits[:limit]

    if not sem_rows:
        return kw_hits[:limit]

    # Reciprocal Rank Fusion
    rrf_scores: dict[tuple[str, str], float] = {}
    hit_map: dict[tuple[str, str], GlobalSearchHit] = {}
    in_kw: set[tuple[str, str]] = set()
    in_sem: set[tuple[str, str]] = set()

    for rank, h in enumerate(kw_hits, start=1):
        key = (h.task_id, h.block_id)
        in_kw.add(key)
        rrf_scores[key] = rrf_scores.get(key, 0.0) + 1.0 / (60.0 + rank)
        hit_map[key] = h

    for rank, (sim, row) in enumerate(sem_rows, start=1):
        key = (row["task_id"], row["block_id"])
        in_sem.add(key)
        rrf_scores[key] = rrf_scores.get(key, 0.0) + 1.25 / (60.0 + rank) + (sim * 0.01)
        if key not in hit_map:
            raw_text = " ".join(str(row["content"]).split())
            snippet = raw_text[:110] + ("..." if len(raw_text) > 110 else "")
            hit_map[key] = GlobalSearchHit(
                taskId=row["task_id"],
                fileName=row["file_name"],
                blockId=row["block_id"],
                pageIndex=row["page_index"],
                blockType=row["block_type"],
                snippet=snippet,
                score=round(sim, 4),
                matchType="semantic",
            )
        else:
            hit_map[key].score = round(sim, 4)

    ranked_keys = sorted(rrf_scores.keys(), key=lambda k: rrf_scores[k], reverse=True)
    fused: list[GlobalSearchHit] = []
    for k in ranked_keys[:limit]:
        h = hit_map[k]
        if k in in_kw and k in in_sem:
            h.match_type = "hybrid"
        elif k in in_sem:
            h.match_type = "semantic"
        else:
            h.match_type = "keyword"
        if h.score is None:
            h.score = round(rrf_scores[k], 4)
        fused.append(h)
    return fused
