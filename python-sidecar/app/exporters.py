import base64
import io
import json
from pathlib import Path
import re
from typing import Any, Literal, Optional
import zipfile

from .schemas import ParsedDocument, TaskItem

IMAGE_MIME_BY_EXT: dict[str, str] = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
}


def embed_images_as_base64(markdown: str, output_dir: Optional[Path]) -> str:
    """
    Convert relative image references (`![alt](images/foo.webp)`) into inline Base64 data URIs
    so the exported Markdown is 100% self-contained for Obsidian / Notion / Feishu.
    """
    if not output_dir or not output_dir.is_dir():
        return markdown

    pattern = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")

    def _replace(match: re.Match[str]) -> str:
        alt = match.group(1)
        src = match.group(2)
        if re.match(r"^(https?:|data:|blob:)", src, re.IGNORECASE):
            return match.group(0)

        rel = src.lstrip("./")
        candidate = (output_dir / rel).resolve()
        if not candidate.is_file():
            candidate = (output_dir / "images" / Path(rel).name).resolve()
        if not candidate.is_file():
            return match.group(0)

        mime = IMAGE_MIME_BY_EXT.get(candidate.suffix.lower(), "application/octet-stream")
        b64 = base64.b64encode(candidate.read_bytes()).decode("ascii")
        return f"![{alt}](data:{mime};base64,{b64})"

    return pattern.sub(_replace, markdown)


def _heading_level_and_text(content: str) -> tuple[int, str]:
    m = re.match(r"^(#{1,6})\s+(.*)$", content.strip())
    if m:
        return len(m.group(1)), m.group(2).strip()
    return 1, content.strip().splitlines()[0] if content.strip() else ""


def build_rag_chunks(
    task: TaskItem,
    doc: ParsedDocument,
    max_chars: int = 1200,
) -> list[dict[str, Any]]:
    """
    Structure-aware semantic chunking for RAG pipelines (Dify / RAGFlow / Qdrant / Chroma):
    - Tracks heading hierarchy (`section_path`)
    - Keeps tables and display formulas intact (never splits mid-block)
    - Attaches source filename, page range, block IDs, and normalized BBox coordinates
    """
    chunks: list[dict[str, Any]] = []
    heading_stack: list[tuple[int, str]] = []

    buf_texts: list[str] = []
    buf_block_ids: list[str] = []
    buf_pages: list[int] = []
    buf_bboxes: list[dict[str, Any]] = []
    buf_len = 0

    def flush() -> None:
        nonlocal buf_texts, buf_block_ids, buf_pages, buf_bboxes, buf_len
        if not buf_texts:
            return
        chunk_idx = len(chunks) + 1
        section_path = [txt for _, txt in heading_stack if txt]
        text_body = "\n\n".join(buf_texts).strip()
        if section_path and not text_body.startswith("#"):
            header_prefix = " > ".join(section_path)
            full_text = f"[{header_prefix}]\n\n{text_body}"
        else:
            full_text = text_body

        chunks.append(
            {
                "chunk_id": f"{task.id}_chunk_{chunk_idx:04d}",
                "task_id": task.id,
                "source_file": task.file_name,
                "section_path": section_path,
                "page_start": min(buf_pages) if buf_pages else 1,
                "page_end": max(buf_pages) if buf_pages else 1,
                "block_ids": list(buf_block_ids),
                "bboxes": list(buf_bboxes),
                "char_count": len(full_text),
                "text": full_text,
            }
        )
        buf_texts = []
        buf_block_ids = []
        buf_pages = []
        buf_bboxes = []
        buf_len = 0

    for blk in doc.blocks:
        txt = blk.content.strip()
        if not txt:
            continue

        if blk.type == "title":
            # Start a fresh semantic chunk on section headings
            flush()
            lvl, title_text = _heading_level_and_text(txt)
            while heading_stack and heading_stack[-1][0] >= lvl:
                heading_stack.pop()
            if title_text:
                heading_stack.append((lvl, title_text))
            buf_texts.append(txt)
            buf_block_ids.append(blk.id)
            buf_pages.append(blk.page_index)
            buf_bboxes.append(
                {"page": blk.page_index, "type": blk.type, "bbox": list(blk.bbox)}
            )
            buf_len += len(txt)
            continue

        # Flush before adding block if it would overflow max_chars (keep current block intact!)
        if buf_texts and (buf_len + len(txt) + 2 > max_chars):
            flush()

        buf_texts.append(txt)
        buf_block_ids.append(blk.id)
        buf_pages.append(blk.page_index)
        buf_bboxes.append(
            {"page": blk.page_index, "type": blk.type, "bbox": list(blk.bbox)}
        )
        buf_len += len(txt) + 2

    flush()
    return chunks


def serialize_rag_jsonl(task: TaskItem, doc: ParsedDocument, max_chars: int = 1200) -> str:
    chunks = build_rag_chunks(task, doc, max_chars=max_chars)
    return "\n".join(json.dumps(c, ensure_ascii=False) for c in chunks)


def build_batch_export_zip(
    items: list[tuple[TaskItem, ParsedDocument]],
    fmt: Literal["md", "md_embedded", "rag_jsonl", "json"],
) -> bytes:
    """Package multiple parsed tasks into a single downloadable ZIP archive."""
    buf = io.BytesIO()
    used_folders: set[str] = set()

    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for task, doc in items:
            stem = Path(task.file_name).stem or task.id
            folder = stem
            suffix = 2
            while folder in used_folders:
                folder = f"{stem}_{suffix}"
                suffix += 1
            used_folders.add(folder)

            out_dir = Path(task.output_dir) if task.output_dir else None

            if fmt == "md":
                zf.writestr(f"{folder}/{stem}.md", doc.full_markdown.encode("utf-8"))
                if out_dir and (out_dir / "images").is_dir():
                    for img in (out_dir / "images").rglob("*"):
                        if img.is_file():
                            rel = img.relative_to(out_dir).as_posix()
                            zf.write(img, arcname=f"{folder}/{rel}")
            elif fmt == "md_embedded":
                embedded = embed_images_as_base64(doc.full_markdown, out_dir)
                zf.writestr(f"{folder}_self_contained.md", embedded.encode("utf-8"))
            elif fmt == "rag_jsonl":
                jsonl = serialize_rag_jsonl(task, doc)
                zf.writestr(f"{folder}_rag.jsonl", jsonl.encode("utf-8"))
            elif fmt == "json":
                raw = json.dumps(
                    doc.model_dump(by_alias=True), ensure_ascii=False, indent=2
                ).encode("utf-8")
                zf.writestr(f"{folder}.json", raw)

    return buf.getvalue()
