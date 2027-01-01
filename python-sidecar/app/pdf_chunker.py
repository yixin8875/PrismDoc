from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import shutil
from typing import Any, Optional

from pypdf import PdfReader, PdfWriter

from .pdf_renderer import PDF_EXTS, get_page_count
from .schemas import ParsedBlock, ParsedDocument


@dataclass
class PdfChunk:
    chunk_index: int  # 1-based
    total_chunks: int
    start_page: int  # 1-based inclusive (in original document)
    end_page: int  # 1-based inclusive (in original document)
    page_offset: int  # 0-based fallback offset
    file_path: Path
    is_temporary: bool
    # 1-based original page numbers for each 1-based page in this chunk
    page_map: list[int] = field(default_factory=list)

    def map_page(self, local_page_1based: int) -> int:
        if self.page_map:
            idx = max(0, min(local_page_1based - 1, len(self.page_map) - 1))
            return self.page_map[idx]
        return local_page_1based + self.page_offset


def parse_page_range(page_range: Optional[str], total_pages: int) -> list[int]:
    """
    Parse a human page range string such as '1-10', '1-5, 8, 12-15', or 'all'
    into a sorted deduplicated list of 1-based page numbers within 1..total_pages.
    """
    total = max(1, total_pages)
    if not page_range or page_range.strip().lower() in ("", "all", "*"):
        return list(range(1, total + 1))

    selected: set[int] = set()
    tokens = [t.strip() for t in re.split(r"[,，;；\s]+", page_range.strip()) if t.strip()]
    for tok in tokens:
        if "-" in tok:
            parts = tok.split("-", 1)
            try:
                lo = int(parts[0].strip()) if parts[0].strip() else 1
                hi = int(parts[1].strip()) if parts[1].strip() else total
            except ValueError as exc:
                raise ValueError(f"无效的页码范围格式: '{tok}'（示例：1-10, 15）") from exc
            if lo > hi:
                lo, hi = hi, lo
            for p in range(max(1, lo), min(total, hi) + 1):
                selected.add(p)
        else:
            try:
                p = int(tok)
            except ValueError as exc:
                raise ValueError(f"无效的页码格式: '{tok}'（示例：1-10, 15）") from exc
            if 1 <= p <= total:
                selected.add(p)

    if not selected:
        raise ValueError(f"页码范围 '{page_range}' 超出文档总页数 (1–{total})")
    return sorted(selected)


def split_pdf_into_chunks(
    file_path: Path,
    max_pages: int,
    work_dir: Path,
    page_range: Optional[str] = None,
) -> tuple[int, list[PdfChunk]]:
    """
    Split a PDF (optionally filtered by `page_range`) into lossless chunks of at most
    `max_pages` pages (default 200 for MinerU API).
    Returns (original_total_pages, chunks).
    """
    max_pages = max(1, int(max_pages))
    total_pages = max(1, get_page_count(file_path))

    if file_path.suffix.lower() not in PDF_EXTS:
        return total_pages, [
            PdfChunk(
                chunk_index=1,
                total_chunks=1,
                start_page=1,
                end_page=total_pages,
                page_offset=0,
                file_path=file_path,
                is_temporary=False,
                page_map=[1],
            )
        ]

    selected_pages = parse_page_range(page_range, total_pages)
    is_full_doc = len(selected_pages) == total_pages and selected_pages == list(range(1, total_pages + 1))

    if is_full_doc and total_pages <= max_pages:
        return total_pages, [
            PdfChunk(
                chunk_index=1,
                total_chunks=1,
                start_page=1,
                end_page=total_pages,
                page_offset=0,
                file_path=file_path,
                is_temporary=False,
                page_map=selected_pages,
            )
        ]

    reader = PdfReader(str(file_path))
    actual_total = len(reader.pages)
    selected_pages = [p for p in selected_pages if 1 <= p <= actual_total]
    total_chunks = (len(selected_pages) + max_pages - 1) // max_pages
    work_dir.mkdir(parents=True, exist_ok=True)

    chunks: list[PdfChunk] = []
    for idx in range(total_chunks):
        sub_pages = selected_pages[idx * max_pages : (idx + 1) * max_pages]
        writer = PdfWriter()
        for p_1based in sub_pages:
            writer.add_page(reader.pages[p_1based - 1])

        start_p = sub_pages[0]
        end_p = sub_pages[-1]
        chunk_file = work_dir / f"{file_path.stem}_part{idx + 1:03d}_p{start_p}-{end_p}.pdf"
        with chunk_file.open("wb") as fp:
            writer.write(fp)

        chunks.append(
            PdfChunk(
                chunk_index=idx + 1,
                total_chunks=total_chunks,
                start_page=start_p,
                end_page=end_p,
                page_offset=start_p - 1,
                file_path=chunk_file,
                is_temporary=True,
                page_map=sub_pages,
            )
        )

    return actual_total, chunks


def merge_chunk_documents(
    task_id: str,
    file_path: Path,
    total_pages: int,
    chunk_results: list[tuple[PdfChunk, ParsedDocument, Path]],
    output_dir: Path,
    engine_meta: dict[str, Any],
) -> ParsedDocument:
    """
    Merge multiple chunk ParsedDocuments back into a single unified ParsedDocument:
    - Maps every block's local pageIndex back to its exact global 1-based original page
    - Copies extracted images into <output_dir>/images/ with chunk-unique names to prevent collisions
    - Rewrites Markdown & imageUrl references consistently
    - Assigns globally unique block IDs
    """
    output_dir.mkdir(parents=True, exist_ok=True)
    merged_images_dir = output_dir / "images"

    merged_blocks: list[ParsedBlock] = []
    md_parts: list[str] = []
    raw_chunks_meta: list[dict[str, Any]] = []
    global_seq = 0
    multi_chunk = len(chunk_results) > 1

    # Always sort by chunk_index so concurrent execution order never scrambles pages!
    ordered = sorted(chunk_results, key=lambda tup: tup[0].chunk_index)

    for chunk, doc, chunk_dir in ordered:
        rename_map: dict[str, str] = {}
        chunk_img_dir = chunk_dir / "images"
        if chunk_img_dir.is_dir():
            merged_images_dir.mkdir(parents=True, exist_ok=True)
            for img_file in sorted(chunk_img_dir.iterdir()):
                if not img_file.is_file():
                    continue
                new_name = (
                    f"c{chunk.chunk_index}_{img_file.name}"
                    if multi_chunk
                    else img_file.name
                )
                dest = merged_images_dir / new_name
                if img_file.resolve() != dest.resolve():
                    shutil.copy2(img_file, dest)
                rename_map[img_file.name] = new_name

        def rewrite_image_refs(text: str) -> str:
            if not rename_map or not text:
                return text
            out = text
            for old_name, new_name in rename_map.items():
                if old_name == new_name:
                    continue
                out = re.sub(
                    rf"(images/){re.escape(old_name)}",
                    rf"\1{new_name}",
                    out,
                )
            return out

        chunk_md = rewrite_image_refs(doc.full_markdown).strip()
        if chunk_md:
            md_parts.append(chunk_md)

        for block in doc.blocks:
            global_seq += 1
            new_content = rewrite_image_refs(block.content)
            new_image_url = block.image_url
            if new_image_url:
                orig_name = Path(new_image_url).name
                mapped = rename_map.get(orig_name, orig_name)
                new_image_url = f"/api/tasks/{task_id}/assets/images/{mapped}"

            merged_blocks.append(
                ParsedBlock(
                    id=f"b_{global_seq}",
                    pageIndex=chunk.map_page(block.page_index),
                    type=block.type,
                    bbox=block.bbox,
                    content=new_content,
                    rawLatex=block.raw_latex,
                    rawHtml=block.raw_html,
                    imageUrl=new_image_url,
                )
            )

        raw_chunks_meta.append(
            {
                "chunk_index": chunk.chunk_index,
                "start_page": chunk.start_page,
                "end_page": chunk.end_page,
                "blocks_count": len(doc.blocks),
                "raw": doc.raw_json,
            }
        )

    full_markdown = "\n\n".join(md_parts)
    raw_json: dict[str, Any] = {
        **engine_meta,
        "page_count": total_pages,
        "chunks_count": len(ordered),
        "chunks": raw_chunks_meta,
    }

    merged_doc = ParsedDocument(
        taskId=task_id,
        pageCount=max(1, total_pages),
        fullMarkdown=full_markdown,
        blocks=merged_blocks,
        rawJson=raw_json,
    )

    (output_dir / f"{file_path.stem}.md").write_text(full_markdown, encoding="utf-8")
    (output_dir / f"{file_path.stem}.json").write_text(
        json.dumps(merged_doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return merged_doc
