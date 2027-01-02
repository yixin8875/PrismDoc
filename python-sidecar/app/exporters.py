import base64
import html as html_lib
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import re
from typing import Any, Literal, Optional
import zipfile

from PIL import Image

from .schemas import ParsedBlock, ParsedDocument, TaskItem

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


def _resolve_block_image_path(
    block: ParsedBlock,
    output_dir: Optional[Path],
) -> Optional[Path]:
    if not output_dir or not output_dir.is_dir():
        return None
    candidates: list[str] = []
    if block.image_url:
        # Handle "/api/tasks/{id}/assets/images/foo.webp" or "images/foo.webp"
        m = re.search(r"/assets/(.+)$", block.image_url)
        candidates.append(m.group(1) if m else block.image_url)
    for m in re.finditer(r"!\[[^\]]*\]\(([^)\s]+)\)", block.content):
        candidates.append(m.group(1))

    for src in candidates:
        if re.match(r"^(https?:|data:|blob:)", src, re.IGNORECASE):
            continue
        rel = src.lstrip("./")
        p = (output_dir / rel).resolve()
        if p.is_file():
            return p
        p2 = (output_dir / "images" / Path(rel).name).resolve()
        if p2.is_file():
            return p2
    return None


def build_bilingual_markdown(
    task: TaskItem,
    doc: ParsedDocument,
    output_dir: Optional[Path] = None,
    embed_images: bool = False,
) -> str:
    """Build a clean stacked bilingual Markdown document preserving structure & page markers."""
    parts: list[str] = []
    if not doc.blocks:
        md = doc.full_markdown
        return embed_images_as_base64(md, output_dir) if embed_images else md

    for blk in doc.blocks:
        orig = blk.content.strip()
        if not orig:
            continue
        parts.append(orig)
        if blk.translated_content and blk.translated_content.strip():
            tr_lines = blk.translated_content.strip().splitlines()
            quoted = "\n".join(f"> {line}" if line.strip() else ">" for line in tr_lines)
            parts.append(quoted)

    combined = "\n\n".join(parts)
    if embed_images:
        combined = embed_images_as_base64(combined, output_dir)
    return combined


def _render_markdown_inline_html(text: str) -> str:
    escaped = html_lib.escape(text)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    return escaped.replace("\n", "<br/>")


def build_bilingual_html(
    task: TaskItem,
    doc: ParsedDocument,
    output_dir: Optional[Path] = None,
) -> str:
    """Build a self-contained printable HTML5 document with Base64 images, KaTeX, and bilingual cards."""
    title_esc = html_lib.escape(Path(task.file_name).stem or task.file_name)
    sections: list[str] = []
    last_page = 0

    for blk in doc.blocks:
        orig = blk.content.strip()
        if not orig:
            continue
        if blk.page_index != last_page:
            last_page = blk.page_index
            sections.append(f'<div class="page-sep">Page {last_page}</div>')

        body_html = ""
        if blk.type == "title":
            lvl, txt = _heading_level_and_text(orig)
            tag = f"h{min(max(lvl, 1), 4)}"
            body_html = f"<{tag}>{_render_markdown_inline_html(txt)}</{tag}>"
        elif blk.type == "formula":
            latex = (blk.raw_latex or orig).strip().strip("$").strip()
            body_html = f'<div class="formula">$$ {html_lib.escape(latex)} $$</div>'
        elif blk.type == "table":
            if blk.raw_html and "<table" in blk.raw_html.lower():
                body_html = f'<div class="table-wrap">{blk.raw_html}</div>'
            else:
                body_html = f'<pre class="md-table">{html_lib.escape(orig)}</pre>'
        elif blk.type == "figure":
            img_path = _resolve_block_image_path(blk, output_dir)
            img_tag = ""
            if img_path:
                mime = IMAGE_MIME_BY_EXT.get(img_path.suffix.lower(), "image/png")
                b64 = base64.b64encode(img_path.read_bytes()).decode("ascii")
                img_tag = f'<img src="data:{mime};base64,{b64}" alt="Figure" />'
            caption = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", orig).strip()
            cap_html = f'<div class="caption">{_render_markdown_inline_html(caption)}</div>' if caption else ""
            body_html = f'<figure>{img_tag}{cap_html}</figure>'
        else:
            body_html = f"<p>{_render_markdown_inline_html(orig)}</p>"

        tr_html = ""
        if blk.translated_content and blk.translated_content.strip():
            tr_html = (
                '<div class="translation">'
                '<span class="tr-badge">译文</span>'
                f'<div>{_render_markdown_inline_html(blk.translated_content.strip())}</div>'
                "</div>"
            )

        sections.append(
            f'<article class="block type-{blk.type}" data-block-id="{html_lib.escape(blk.id)}">'
            f'<div class="meta">{blk.type.upper()} · P{blk.page_index}</div>'
            f"{body_html}{tr_html}</article>"
        )

    body_joined = "\n".join(sections) if sections else f"<pre>{html_lib.escape(doc.full_markdown)}</pre>"
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{title_esc} — PrismDoc Export</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js"
    onload="renderMathInElement(document.body,{{delimiters:[{{left:'$$',right:'$$',display:true}},{{left:'$',right:'$',display:false}}]}});"></script>
  <style>
    body{{margin:0;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei UI','PingFang SC',sans-serif;line-height:1.7;}}
    .wrap{{max-width:860px;margin:0 auto;padding:36px 24px 72px;}}
    header{{border-bottom:1px solid #e2e8f0;padding-bottom:18px;margin-bottom:28px;}}
    header h1{{margin:0 0 6px;font-size:26px;letter-spacing:-0.02em;}}
    header .sub{{font-size:13px;color:#64748b;}}
    .page-sep{{margin:28px 0 12px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;border-bottom:1px dashed #cbd5e1;padding-bottom:4px;}}
    .block{{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;margin-bottom:14px;}}
    .meta{{font-size:10.5px;font-weight:600;color:#94a3b8;margin-bottom:6px;letter-spacing:0.04em;}}
    .block h1,.block h2,.block h3,.block h4{{margin:4px 0 6px;color:#0f172a;}}
    .block p{{margin:4px 0;font-size:14.5px;}}
    .formula{{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;overflow-x:auto;}}
    .table-wrap{{overflow-x:auto;}}
    table{{width:100%;border-collapse:collapse;font-size:13px;}}
    th,td{{border:1px solid #cbd5e1;padding:6px 10px;text-align:left;}}
    th{{background:#f1f5f9;font-weight:600;}}
    figure{{margin:0;text-align:center;}}
    figure img{{max-width:100%;max-height:480px;border-radius:8px;border:1px solid #e2e8f0;}}
    .caption{{margin-top:8px;font-size:12.5px;color:#475569;}}
    .translation{{margin-top:12px;padding:10px 14px;border-left:3px solid #0ea5e9;background:#f0f9ff;border-radius:0 8px 8px 0;font-size:14px;color:#0c4a6e;}}
    .tr-badge{{display:inline-block;font-size:10px;font-weight:700;color:#0284c7;margin-bottom:4px;}}
    @media print{{body{{background:#fff;}}.block{{break-inside:avoid;border-color:#cbd5e1;}}}}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>{title_esc}</h1>
      <div class="sub">Exported by PrismDoc · {doc.page_count} Pages · {len(doc.blocks)} Blocks</div>
    </header>
    {body_joined}
  </div>
</body>
</html>"""


class _SimpleHtmlTableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: list[list[str]] = []
        self._in_row = False
        self._in_cell = False
        self._cur_row: list[str] = []
        self._cur_cell: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        if t == "tr":
            self._in_row = True
            self._cur_row = []
        elif t in ("td", "th") and self._in_row:
            self._in_cell = True
            self._cur_cell = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("td", "th") and self._in_cell:
            self._cur_row.append("".join(self._cur_cell).strip())
            self._in_cell = False
        elif t == "tr" and self._in_row:
            if self._cur_row:
                self.rows.append(self._cur_row)
            self._in_row = False

    def handle_data(self, data: str) -> None:
        if self._in_cell:
            self._cur_cell.append(data)


def _extract_table_rows(block: ParsedBlock) -> list[list[str]]:
    if block.raw_html and "<table" in block.raw_html.lower():
        parser = _SimpleHtmlTableParser()
        parser.feed(block.raw_html)
        if parser.rows:
            return parser.rows

    # Parse Markdown pipe table fallback
    rows: list[list[str]] = []
    for line in block.content.splitlines():
        stripped = line.strip()
        if not stripped.startswith("|"):
            continue
        cells = [c.strip() for c in stripped.strip("|").split("|")]
        if all(re.match(r"^:?-{2,}:?$", c) for c in cells if c):
            continue
        if cells:
            rows.append(cells)
    return rows


def _add_formatted_paragraph(
    word_doc: Any,
    text: str,
    italic: bool = False,
    gray: bool = False,
) -> Any:
    from docx.shared import Pt, RGBColor

    p = word_doc.add_paragraph()
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.line_spacing = 1.25

    # Parse inline **bold** segments cleanly
    tokens = re.split(r"(\*\*[^*]+\*\*)", text)
    for tok in tokens:
        if not tok:
            continue
        is_bold = tok.startswith("**") and tok.endswith("**") and len(tok) > 4
        clean = tok[2:-2] if is_bold else tok
        run = p.add_run(clean)
        run.bold = is_bold
        run.italic = italic
        run.font.size = Pt(10.5)
        if gray:
            run.font.color.rgb = RGBColor(0x47, 0x55, 0x69)
    return p


def build_docx_bytes(
    task: TaskItem,
    doc: ParsedDocument,
    output_dir: Optional[Path] = None,
    include_bilingual: bool = True,
) -> bytes:
    """Export parsed document into an editable Microsoft Word (.docx) with tables, PNG figures, and bilingual blocks."""
    from docx import Document
    from docx.shared import Inches, Pt, RGBColor

    word_doc = Document()
    for section in word_doc.sections:
        section.top_margin = Inches(0.85)
        section.bottom_margin = Inches(0.85)
        section.left_margin = Inches(0.85)
        section.right_margin = Inches(0.85)

    normal_style = word_doc.styles["Normal"]
    normal_style.font.name = "Calibri"
    normal_style.font.size = Pt(10.5)

    doc_title = Path(task.file_name).stem or task.file_name
    word_doc.core_properties.title = doc_title
    word_doc.core_properties.author = "PrismDoc"

    if not doc.blocks:
        _add_formatted_paragraph(word_doc, doc.full_markdown)
    else:
        for blk in doc.blocks:
            orig = blk.content.strip()
            if not orig:
                continue

            if blk.type == "title":
                lvl, title_txt = _heading_level_and_text(orig)
                word_doc.add_heading(title_txt, level=min(max(lvl, 1), 3))
            elif blk.type == "formula":
                latex = (blk.raw_latex or orig).strip().strip("$").strip()
                p = word_doc.add_paragraph()
                p.paragraph_format.space_before = Pt(4)
                p.paragraph_format.space_after = Pt(6)
                run = p.add_run(f"[Formula]  {latex}")
                run.font.name = "Consolas"
                run.font.size = Pt(10)
                run.font.color.rgb = RGBColor(0x33, 0x41, 0x55)
            elif blk.type == "table":
                rows = _extract_table_rows(blk)
                if rows:
                    col_count = max(len(r) for r in rows)
                    tbl = word_doc.add_table(rows=len(rows), cols=col_count)
                    tbl.style = "Table Grid"
                    for r_idx, row in enumerate(rows):
                        for c_idx in range(col_count):
                            val = row[c_idx] if c_idx < len(row) else ""
                            cell = tbl.cell(r_idx, c_idx)
                            cell.text = val
                            if r_idx == 0 and cell.paragraphs:
                                for run in cell.paragraphs[0].runs:
                                    run.bold = True
                    word_doc.add_paragraph().paragraph_format.space_after = Pt(2)
                else:
                    _add_formatted_paragraph(word_doc, orig)
            elif blk.type == "figure":
                img_path = _resolve_block_image_path(blk, output_dir)
                if img_path:
                    try:
                        img_buf = io.BytesIO()
                        with Image.open(img_path) as im:
                            im.convert("RGB").save(img_buf, format="PNG")
                        img_buf.seek(0)
                        word_doc.add_picture(img_buf, width=Inches(5.6))
                    except Exception:
                        pass
                caption = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", orig).strip()
                if caption:
                    _add_formatted_paragraph(word_doc, caption, italic=True, gray=True)
            else:
                _add_formatted_paragraph(word_doc, orig)

            if include_bilingual and blk.translated_content and blk.translated_content.strip():
                tr_clean = re.sub(r"^#{1,6}\s+", "", blk.translated_content.strip())
                p_tr = _add_formatted_paragraph(
                    word_doc,
                    f"【译文】{tr_clean}",
                    italic=False,
                    gray=True,
                )
                p_tr.paragraph_format.left_indent = Inches(0.22)

    out = io.BytesIO()
    word_doc.save(out)
    return out.getvalue()
