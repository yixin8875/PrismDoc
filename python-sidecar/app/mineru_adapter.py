from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor, as_completed
import importlib.metadata
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from threading import Event, Lock, Thread
import time
from typing import Any, Callable, Literal, Optional
import zipfile

import httpx

from .pdf_chunker import PdfChunk, merge_chunk_documents, split_pdf_into_chunks
from .pdf_renderer import (
    crop_region_to_png,
    extract_page_text,
    get_page_count,
    get_page_size,
    render_page_to_png,
)
from .schemas import BlockType, ParseConfig, ParsedBlock, ParsedDocument

ProgressCallback = Callable[[str, int, str], None]

DEFAULT_MINERU_API_BASE = "https://mineru.net"


class MinerUError(RuntimeError):
    """Structured error with user-friendly remediation advice."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class TaskCancelledError(MinerUError):
    """Raised when a running parse task is explicitly cancelled by the user."""

    def __init__(self, message: str = "任务已被用户中止") -> None:
        super().__init__("CANCELLED", message)


def _kill_process_tree(proc: subprocess.Popen[str]) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=0x08000000,
                timeout=5,
            )
        except Exception:
            pass
    try:
        proc.terminate()
        proc.wait(timeout=3)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def classify_mineru_error(stderr_text: str, returncode: int) -> MinerUError:
    cleaned = re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", stderr_text or "")
    low = cleaned.lower()
    if any(
        k in low
        for k in (
            "cuda out of memory",
            "outofmemoryerror",
            "cublas_status_alloc_failed",
            "mps backend out of memory",
            "vk::outofdevicememoryerror",
        )
    ):
        return MinerUError(
            "OOM",
            "显存不足 (OOM)：请尝试在「解析配置」中将解析档位降级为 Basic/Flash，或切换为 CPU / 远程 MinerU API。",
        )

    if any(
        k in low
        for k in (
            "mineru-models-download",
            "mineru-kit models download",
            "model not found",
            "hfvalidationerror",
            "localentrynotfounderror",
            "could not find model",
            "缺失",
            "no such file or directory: 'models",
        )
    ):
        return MinerUError(
            "MODEL_MISSING",
            "未检测到本地 MinerU 模型权重：请运行 `mineru-kit models download --tier standard --source modelscope` 下载模型，或切换到 Flash 档位 / 远程 MinerU API。",
        )

    if any(
        k in low
        for k in (
            "connection refused",
            "failed to establish a new connection",
            "401 unauthorized",
            "403 forbidden",
            "api key",
        )
    ):
        return MinerUError(
            "REMOTE_ERROR",
            "无法连接远程 MinerU API / HTTP 服务：请检查「解析配置」中的 Base URL、API Token 与网络状态。",
        )

    tail = "\n".join(cleaned.strip().splitlines()[-6:]) if cleaned.strip() else ""
    detail = f"MinerU 解析进程异常退出 (code={returncode})"
    if tail:
        detail = f"{detail}: {tail}"
    return MinerUError("EXECUTION_ERROR", detail)


def normalize_bbox(
    raw_bbox: Any,
    page_width: Optional[float] = None,
    page_height: Optional[float] = None,
    coord_space: Literal["auto", "pixel", "norm1000", "norm1"] = "auto",
) -> tuple[float, float, float, float]:
    """
    Normalize any MinerU bbox representation into strictly valid [x1, y1, x2, y2] in 0.0..1.0.
    Supports:
      - already normalized 0.0..1.0 (MinerU 4.x native)
      - pixel/point coordinates with page_width & page_height
      - MinerU VLM / Cloud API 0..1000 normalized coordinates
    """
    if not isinstance(raw_bbox, (list, tuple)) or len(raw_bbox) < 4:
        return (0.05, 0.05, 0.95, 0.15)

    x1, y1, x2, y2 = (
        float(raw_bbox[0]),
        float(raw_bbox[1]),
        float(raw_bbox[2]),
        float(raw_bbox[3]),
    )
    max_val = max(abs(x1), abs(y1), abs(x2), abs(y2))

    if coord_space == "norm1" or (coord_space == "auto" and max_val <= 1.001):
        nx1, ny1, nx2, ny2 = x1, y1, x2, y2
    elif coord_space == "norm1000":
        nx1, ny1, nx2, ny2 = x1 / 1000.0, y1 / 1000.0, x2 / 1000.0, y2 / 1000.0
    elif page_width and page_height and page_width > 0 and page_height > 0:
        if coord_space == "auto" and max_val <= 1000.0 and (
            x2 > page_width * 1.08 or y2 > page_height * 1.08
        ):
            nx1, ny1, nx2, ny2 = x1 / 1000.0, y1 / 1000.0, x2 / 1000.0, y2 / 1000.0
        else:
            nx1, ny1, nx2, ny2 = (
                x1 / page_width,
                y1 / page_height,
                x2 / page_width,
                y2 / page_height,
            )
    else:
        scale = 1000.0 if max_val <= 1000.0 else max_val
        nx1, ny1, nx2, ny2 = x1 / scale, y1 / scale, x2 / scale, y2 / scale

    cx1 = max(0.0, min(0.995, nx1))
    cy1 = max(0.0, min(0.995, ny1))
    cx2 = max(cx1 + 0.005, min(1.0, nx2))
    cy2 = max(cy1 + 0.005, min(1.0, ny2))
    return (round(cx1, 5), round(cy1, 5), round(cx2, 5), round(cy2, 5))


def _map_block_type(raw_type: str, text_level: Optional[int] = None) -> BlockType:
    t = (raw_type or "").lower()
    if (
        t in ("title", "doc_title", "paragraph_title", "heading", "section_title")
        or (t == "text" and text_level is not None and text_level >= 1)
    ):
        return "title"
    if t in (
        "interline_equation",
        "equation",
        "formula",
        "inline_equation",
        "display_formula",
        "math",
    ):
        return "formula"
    if t in ("table", "table_body"):
        return "table"
    if t in ("image", "image_body", "figure", "chart", "picture"):
        return "figure"
    return "text"


def _flatten_mineru4_content(content_obj: Any) -> str:
    """Flatten MinerU 4.x middle_json/structured_content block content (string or span list)."""
    if isinstance(content_obj, str):
        return content_obj.strip()
    if isinstance(content_obj, dict):
        if "html" in content_obj and content_obj["html"]:
            return str(content_obj["html"]).strip()
        if "latex" in content_obj and content_obj["latex"]:
            return str(content_obj["latex"]).strip()
        if "content" in content_obj:
            return _flatten_mineru4_content(content_obj["content"])
        if "text" in content_obj:
            return str(content_obj["text"]).strip()
        return ""
    if isinstance(content_obj, list):
        parts: list[str] = []
        for item in content_obj:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                st = str(item.get("type", "")).lower()
                val = item.get("content") or item.get("text") or item.get("html") or ""
                if st in ("inline_equation", "inline_formula"):
                    parts.append(f"${val}$")
                elif st in ("interline_equation", "equation", "formula"):
                    parts.append(f"$${val}$$")
                else:
                    parts.append(_flatten_mineru4_content(val))
        return "".join(parts).strip()
    return ""


def _extract_spans_text(block_dict: dict[str, Any]) -> str:
    """Extract concatenated text/latex/html from legacy MinerU middle.json para_block lines/spans."""
    parts: list[str] = []
    for line in block_dict.get("lines", []) or []:
        line_parts: list[str] = []
        for span in line.get("spans", []) or []:
            span_type = (span.get("type") or "").lower()
            content = span.get("content") or ""
            if span_type == "inline_equation":
                line_parts.append(f"${content}$")
            elif span_type == "interline_equation":
                line_parts.append(f"$${content}$$")
            elif span_type == "table":
                line_parts.append(span.get("html") or content)
            else:
                line_parts.append(content)
        if line_parts:
            parts.append("".join(line_parts))
    return "\n".join(parts).strip()


def _copy_asset_to_output(
    src_candidate: Path,
    search_roots: list[Path],
    output_images_dir: Path,
    task_id: str,
) -> Optional[str]:
    """Locate an extracted MinerU image and copy it into <output_dir>/images/."""
    resolved: Optional[Path] = None
    if src_candidate.is_file():
        resolved = src_candidate
    else:
        for root in search_roots:
            cand = root / src_candidate
            if cand.is_file():
                resolved = cand
                break
            cand_img = root / "images" / src_candidate.name
            if cand_img.is_file():
                resolved = cand_img
                break

    if not resolved:
        return None

    output_images_dir.mkdir(parents=True, exist_ok=True)
    dest = output_images_dir / resolved.name
    if resolved.resolve() != dest.resolve():
        shutil.copy2(resolved, dest)
    return f"/api/tasks/{task_id}/assets/images/{dest.name}"


def _extract_zips_in_dir(target_dir: Path) -> None:
    """If MinerU emitted a .zip bundle (e.g. mineru-kit parse -f zip), unpack it in place."""
    for zip_path in sorted(target_dir.glob("*.zip")):
        extract_dir = target_dir / f"{zip_path.stem}_extracted"
        if not extract_dir.exists():
            extract_dir.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(zip_path, "r") as zf:
                zf.extractall(extract_dir)


def parse_mineru_outputs(
    task_id: str,
    file_path: Path,
    output_dir: Path,
    config: ParseConfig,
    engine_label: str = "mineru-real",
) -> ParsedDocument:
    """
    Convert MinerU output artifacts into a unified ParsedDocument with 0.0..1.0 normalized BBoxes.
    Supports:
      1) MinerU 4.x `structured_content.json` + `middle_json.json` + `markdown.md`
      2) MinerU Cloud API v4 `*_content_list.json` / `content_list.json` + `full.md`
      3) Legacy MinerU `*_middle.json` (`pdf_info[].para_blocks`)
    """
    _extract_zips_in_dir(output_dir)

    structured_files = sorted(output_dir.rglob("structured_content.json"))
    content_list_files = sorted(output_dir.rglob("*content_list.json"))
    middle_files = sorted(
        list(output_dir.rglob("*_middle.json")) + list(output_dir.rglob("middle_json.json"))
    )
    md_files = [
        p
        for p in sorted(output_dir.rglob("*.md"))
        if p.parent != output_dir or p.name != f"{file_path.stem}.md"
    ]
    if not md_files:
        md_files = sorted(output_dir.rglob("*.md"))

    middle_data: Optional[dict[str, Any]] = None
    page_sizes: dict[int, tuple[float, float]] = {}

    if middle_files:
        middle_data = json.loads(middle_files[0].read_text(encoding="utf-8"))
        # Legacy pdf_info format
        for idx, page_info in enumerate(middle_data.get("pdf_info", []) or []):
            p_idx = int(page_info.get("page_idx", idx)) + 1
            ps = page_info.get("page_size")
            if isinstance(ps, (list, tuple)) and len(ps) >= 2:
                page_sizes[p_idx] = (float(ps[0]), float(ps[1]))
        # MinerU 4.x docvortex_layout page sizes
        dv_pages = (
            (middle_data.get("extensions") or {})
            .get("docvortex_layout", {})
            .get("pages", [])
            or []
        )
        for pinfo in dv_pages:
            p_idx = int(pinfo.get("page_idx", 0)) + 1
            w = pinfo.get("width_pt") or pinfo.get("width")
            h = pinfo.get("height_pt") or pinfo.get("height")
            if w and h:
                page_sizes[p_idx] = (float(w), float(h))

    def resolve_page_size(page_idx_1based: int) -> tuple[Optional[float], Optional[float]]:
        if page_idx_1based in page_sizes:
            return page_sizes[page_idx_1based]
        size = get_page_size(file_path, page_idx_1based)
        if size:
            page_sizes[page_idx_1based] = size
            return size
        return (None, None)

    output_images_dir = output_dir / "images"
    search_roots: list[Path] = [output_dir]
    for group in (structured_files, content_list_files, middle_files):
        if group:
            search_roots.insert(0, group[0].parent)

    blocks: list[ParsedBlock] = []
    raw_json_payload: dict[str, Any] = {
        "engine": engine_label,
        "tier": config.tier,
        "backend": config.backend,
    }

    # --- Format 1: MinerU 4.x structured_content.json ---
    if structured_files:
        sc_data = json.loads(structured_files[0].read_text(encoding="utf-8"))
        raw_json_payload["structured_content"] = sc_data
        seq = 0
        for p_pos, page_obj in enumerate(sc_data.get("pages", []) or []):
            page_idx = int(page_obj.get("page_idx", p_pos)) + 1
            pw, ph = resolve_page_size(page_idx)
            for b_obj in page_obj.get("blocks", []) or []:
                seq += 1
                raw_type = str(b_obj.get("type", "text"))
                level = b_obj.get("level")
                block_type = _map_block_type(raw_type, level if isinstance(level, int) else None)
                bbox = normalize_bbox(b_obj.get("bbox"), pw, ph, coord_space="auto")

                raw_latex: Optional[str] = None
                raw_html: Optional[str] = None
                image_url: Optional[str] = None
                content = ""

                if block_type == "title":
                    lvl = max(1, min(6, int(level) if isinstance(level, int) else 2))
                    txt = _flatten_mineru4_content(b_obj.get("content"))
                    content = f"{'#' * lvl} {txt}" if txt and not txt.startswith("#") else txt
                elif block_type == "formula":
                    latex_raw = _flatten_mineru4_content(b_obj.get("latex") or b_obj.get("content"))
                    clean_latex = re.sub(r"^\$\$|\$\$$", "", latex_raw).strip()
                    raw_latex = clean_latex
                    content = f"$${clean_latex}$$" if clean_latex else ""
                elif block_type == "table":
                    html_val = _flatten_mineru4_content(
                        b_obj.get("html") or b_obj.get("table_body") or b_obj.get("content")
                    )
                    caption = _flatten_mineru4_content(
                        b_obj.get("captions") or b_obj.get("caption")
                    )
                    raw_html = html_val
                    content = f"{caption}\n\n{html_val}".strip() if caption else html_val
                elif block_type == "figure":
                    img_rel = str(
                        b_obj.get("image_source")
                        or b_obj.get("image_path")
                        or b_obj.get("img_path")
                        or b_obj.get("path")
                        or ""
                    ).strip()
                    if not img_rel and isinstance(b_obj.get("content"), dict):
                        img_rel = str(
                            b_obj["content"].get("image_source")
                            or b_obj["content"].get("image_path")
                            or b_obj["content"].get("path")
                            or ""
                        ).strip()
                    caption = _flatten_mineru4_content(
                        b_obj.get("captions")
                        or b_obj.get("caption")
                        or b_obj.get("content")
                    )
                    if img_rel:
                        image_url = _copy_asset_to_output(
                            Path(img_rel), search_roots, output_images_dir, task_id
                        )
                        md_ref = f"images/{Path(img_rel).name}"
                        content = f"![{caption or 'Figure'}]({md_ref})"
                        if caption and caption != img_rel:
                            content = f"{content}\n\n*{caption}*"
                    else:
                        content = caption or "[Figure]"
                else:
                    content = _flatten_mineru4_content(b_obj.get("content"))

                if not content and not image_url:
                    continue

                blocks.append(
                    ParsedBlock(
                        id=f"b_{seq}",
                        pageIndex=page_idx,
                        type=block_type,
                        bbox=bbox,
                        content=content,
                        rawLatex=raw_latex,
                        rawHtml=raw_html,
                        imageUrl=image_url,
                    )
                )

    # --- Format 2: MinerU Cloud API v4 / v2.x content_list.json ---
    elif content_list_files:
        items = json.loads(content_list_files[0].read_text(encoding="utf-8"))
        if isinstance(items, dict) and "content_list" in items:
            items = items["content_list"]
        raw_json_payload["content_list"] = items
        if middle_data is not None:
            raw_json_payload["middle"] = middle_data

        has_norm1000_hint = False
        for item in items:
            if not isinstance(item, dict):
                continue
            bb = item.get("bbox")
            if isinstance(bb, list) and len(bb) == 4:
                p1 = int(item.get("page_idx", 0)) + 1
                pw, ph = resolve_page_size(p1)
                if pw and ph and max(bb) <= 1000 and (bb[2] > pw * 1.08 or bb[3] > ph * 1.08):
                    has_norm1000_hint = True
                    break

        coord_mode: Literal["auto", "norm1000"] = "norm1000" if has_norm1000_hint else "auto"

        for seq, item in enumerate(items, start=1):
            if not isinstance(item, dict):
                continue
            raw_type = str(item.get("type", "text"))
            text_level = item.get("text_level")
            block_type = _map_block_type(
                raw_type, text_level if isinstance(text_level, int) else None
            )
            page_idx = int(item.get("page_idx", 0)) + 1
            pw, ph = resolve_page_size(page_idx)
            bbox = normalize_bbox(item.get("bbox"), pw, ph, coord_space=coord_mode)

            content = ""
            raw_latex: Optional[str] = None
            raw_html: Optional[str] = None
            image_url: Optional[str] = None

            if block_type == "title":
                level = max(1, min(6, int(text_level) if isinstance(text_level, int) else 1))
                text = str(item.get("text") or "").strip()
                content = f"{'#' * level} {text}" if text and not text.startswith("#") else text
            elif block_type == "formula":
                latex = str(item.get("text") or item.get("latex") or "").strip()
                clean_latex = re.sub(r"^\$\$|\$\$$", "", latex).strip()
                raw_latex = clean_latex
                content = f"$${clean_latex}$$" if clean_latex else ""
            elif block_type == "table":
                table_html = str(item.get("table_body") or item.get("text") or "").strip()
                captions = item.get("table_caption") or []
                caption_str = (
                    " ".join(str(c) for c in captions if c).strip()
                    if isinstance(captions, list)
                    else str(captions)
                )
                raw_html = table_html
                content = f"{caption_str}\n\n{table_html}".strip() if caption_str else table_html
            elif block_type == "figure":
                img_rel = str(item.get("img_path") or "").strip()
                captions = item.get("image_caption") or item.get("img_caption") or []
                caption_str = (
                    " ".join(str(c) for c in captions if c).strip()
                    if isinstance(captions, list)
                    else str(captions)
                )
                if img_rel:
                    image_url = _copy_asset_to_output(
                        Path(img_rel), search_roots, output_images_dir, task_id
                    )
                md_img_ref = f"images/{Path(img_rel).name}" if img_rel else ""
                if md_img_ref:
                    content = f"![{caption_str or 'Figure'}]({md_img_ref})"
                    if caption_str:
                        content = f"{content}\n\n*{caption_str}*"
                else:
                    content = caption_str or "[Figure]"
            else:
                content = str(item.get("text") or "").strip()

            if not content and not image_url:
                continue

            blocks.append(
                ParsedBlock(
                    id=f"b_{seq}",
                    pageIndex=page_idx,
                    type=block_type,
                    bbox=bbox,
                    content=content,
                    rawLatex=raw_latex,
                    rawHtml=raw_html,
                    imageUrl=image_url,
                )
            )

    # --- Format 3: middle.json (MinerU 4.x pages[] or legacy pdf_info[]) ---
    elif middle_data is not None:
        raw_json_payload["middle"] = middle_data
        seq = 0
        if "pages" in middle_data:
            for p_pos, page_obj in enumerate(middle_data.get("pages", []) or []):
                page_idx = int(page_obj.get("page_idx", p_pos)) + 1
                pw, ph = resolve_page_size(page_idx)
                for b_obj in page_obj.get("blocks", []) or []:
                    seq += 1
                    block_type = _map_block_type(str(b_obj.get("type", "text")))
                    bbox = normalize_bbox(b_obj.get("bbox"), pw, ph, coord_space="auto")
                    txt = _flatten_mineru4_content(b_obj.get("content"))
                    if not txt:
                        continue
                    blocks.append(
                        ParsedBlock(
                            id=f"b_{seq}",
                            pageIndex=page_idx,
                            type=block_type,
                            bbox=bbox,
                            content=txt,
                        )
                    )
        else:
            for idx, page_info in enumerate(middle_data.get("pdf_info", []) or []):
                page_idx = int(page_info.get("page_idx", idx)) + 1
                pw, ph = resolve_page_size(page_idx)
                para_blocks = (
                    page_info.get("para_blocks") or page_info.get("preproc_blocks") or []
                )
                for pb in para_blocks:
                    seq += 1
                    raw_type = str(pb.get("type", "text"))
                    block_type = _map_block_type(raw_type)
                    bbox = normalize_bbox(pb.get("bbox"), pw, ph, coord_space="pixel")
                    text = _extract_spans_text(pb)
                    raw_latex = None
                    raw_html = None
                    image_url = None

                    if block_type == "title" and text and not text.startswith("#"):
                        text = f"## {text}"
                    elif block_type == "formula":
                        raw_latex = re.sub(r"^\$\$|\$\$$", "", text).strip()
                        text = f"$${raw_latex}$$" if raw_latex else ""
                    elif block_type == "table":
                        raw_html = text
                    elif block_type == "figure":
                        for sub in pb.get("blocks", []) or []:
                            for ln in sub.get("lines", []) or []:
                                for sp in ln.get("spans", []) or []:
                                    if sp.get("image_path"):
                                        image_url = _copy_asset_to_output(
                                            Path(str(sp["image_path"])),
                                            search_roots,
                                            output_images_dir,
                                            task_id,
                                        )
                                        if not text:
                                            text = f"![Figure](images/{Path(str(sp['image_path'])).name})"

                    if not text and not image_url:
                        continue

                    blocks.append(
                        ParsedBlock(
                            id=f"b_{seq}",
                            pageIndex=page_idx,
                            type=block_type,
                            bbox=bbox,
                            content=text,
                            rawLatex=raw_latex,
                            rawHtml=raw_html,
                            imageUrl=image_url,
                        )
                    )

    # Also copy any remaining images inside extracted folders so Markdown relative links always load
    for root in search_roots:
        img_sub = root / "images"
        if img_sub.is_dir() and img_sub.resolve() != output_images_dir.resolve():
            output_images_dir.mkdir(parents=True, exist_ok=True)
            for img_file in img_sub.iterdir():
                if img_file.is_file():
                    dest = output_images_dir / img_file.name
                    if not dest.exists():
                        shutil.copy2(img_file, dest)

    if md_files:
        full_markdown = md_files[0].read_text(encoding="utf-8")
    else:
        full_markdown = "\n\n".join(b.content for b in blocks)

    detected_pages = max(
        [get_page_count(file_path)]
        + [b.page_index for b in blocks]
        + list(page_sizes.keys())
    )

    doc = ParsedDocument(
        taskId=task_id,
        pageCount=max(1, detected_pages),
        fullMarkdown=full_markdown,
        blocks=blocks,
        rawJson=raw_json_payload,
    )

    (output_dir / f"{file_path.stem}.md").write_text(full_markdown, encoding="utf-8")
    (output_dir / f"{file_path.stem}.json").write_text(
        json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return doc


class BaseMinerUAdapter(ABC):
    mode: Literal["mock", "real"] = "mock"

    @abstractmethod
    def parse(
        self,
        task_id: str,
        file_path: Path,
        config: ParseConfig,
        output_dir: Path,
        on_progress: ProgressCallback,
        page_range: Optional[str] = None,
        cancel_event: Optional[Event] = None,
        resume_chunks: bool = True,
    ) -> ParsedDocument:
        """Execute parsing synchronously inside a worker thread."""


class RealMinerUAdapter(BaseMinerUAdapter):
    """
    Local MinerU 4.x Adapter using `mineru-kit parse` (with optional custom `--remote-url`).
    Supports DirectML/Vulkan GPU or CPU locally, and automatically splits >200 page PDFs
    when forwarding to a remote self-hosted API URL.
    """

    mode: Literal["mock", "real"] = "real"

    def __init__(self, mineru_kit_bin: Optional[str] = None) -> None:
        self._mineru_kit_bin = mineru_kit_bin or find_mineru_kit_executable()

    def build_command(
        self,
        file_path: Path,
        output_dir: Path,
        config: ParseConfig,
    ) -> tuple[list[str], dict[str, str]]:
        if self._mineru_kit_bin:
            cmd = [self._mineru_kit_bin, "parse"]
        else:
            cmd = [sys.executable, "-m", "mineru_kit.cli", "parse"]

        is_pdf = file_path.suffix.lower() == ".pdf"
        cmd.extend(
            [
                str(file_path),
                "-o",
                str(output_dir),
                "-f",
                "zip",
                "--tier",
                config.tier,
            ]
        )
        # MinerU 4.5 only accepts -p/--page-range for PDF files (non-PDF images reject -p)
        if is_pdf:
            cmd.extend(["-p", "all"])

        env = os.environ.copy()
        if config.model_dir:
            env["MINERU_MODELS_DIR"] = config.model_dir
            env["MINERU_MODEL_BASE_DIR"] = config.model_dir
            env["HF_HOME"] = config.model_dir
            env["MODELSCOPE_CACHE"] = config.model_dir

        if config.backend == "cpu":
            env["MINERU_ONNX_DEVICE"] = "cpu"

        if config.backend == "remote_http":
            if config.remote_base_url:
                cmd.extend(["--remote-url", config.remote_base_url.strip()])
            else:
                cmd.append("--remote")
            if config.remote_api_key:
                cmd.extend(["--api-key", config.remote_api_key.strip()])

        if config.tier == "flash" and is_pdf:
            cmd.extend(["--ocr-mode", "txt"])
        else:
            cmd.extend(["--ocr-mode", "auto"])

        if not config.extract_images:
            cmd.append("--disable-image-analysis")

        return cmd, env

    def _run_single_parse(
        self,
        task_id: str,
        target_file: Path,
        config: ParseConfig,
        raw_out: Path,
        on_progress: ProgressCallback,
        progress_lo: int,
        progress_hi: int,
        label_prefix: str = "",
        cancel_event: Optional[Event] = None,
    ) -> ParsedDocument:
        if cancel_event and cancel_event.is_set():
            raise TaskCancelledError()

        raw_out.mkdir(parents=True, exist_ok=True)
        cmd, env = self.build_command(target_file, raw_out, config)
        creation_flags = 0x08000000 if os.name == "nt" else 0

        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creation_flags,
            )
        except FileNotFoundError as exc:
            raise MinerUError(
                "MINERU_NOT_INSTALLED",
                "未找到 `mineru-kit` 可执行文件：请在虚拟环境中运行 `pip install -U \"mineru>=4.0,<5\"` 后重启 Sidecar。",
            ) from exc

        stop_watch = Event()
        if cancel_event is not None:
            def _watch_cancel() -> None:
                while not stop_watch.is_set():
                    if cancel_event.is_set():
                        _kill_process_tree(proc)
                        return
                    stop_watch.wait(0.2)

            Thread(target=_watch_cancel, daemon=True).start()

        log_lines: list[str] = []
        current_pct = progress_lo
        span = max(1, progress_hi - progress_lo)

        assert proc.stdout is not None
        try:
            for raw_line in proc.stdout:
                if cancel_event and cancel_event.is_set():
                    _kill_process_tree(proc)
                    raise TaskCancelledError()
                line = raw_line.strip()
                if not line:
                    continue
                log_lines.append(line)
                low = line.lower()

                pct_match = re.search(r"(\d{1,3})%\|", line)
                if pct_match:
                    val = int(pct_match.group(1))
                    mapped = progress_lo + int((val / 100.0) * span)
                    if mapped > current_pct:
                        current_pct = min(progress_hi, mapped)

                if "layout" in low:
                    current_pct = max(current_pct, progress_lo + int(span * 0.3))
                    on_progress("layout", current_pct, f"{label_prefix}正在进行版面分析...")
                elif "mfd" in low or "mfr" in low or "formula" in low:
                    current_pct = max(current_pct, progress_lo + int(span * 0.55))
                    on_progress("formula", current_pct, f"{label_prefix}正在进行公式识别...")
                elif "table" in low:
                    current_pct = max(current_pct, progress_lo + int(span * 0.72))
                    on_progress("table", current_pct, f"{label_prefix}正在进行表格还原...")
                elif "ocr" in low:
                    current_pct = max(current_pct, progress_lo + int(span * 0.8))
                    on_progress("ocr", current_pct, f"{label_prefix}正在进行 OCR 识别...")
                elif "vlm" in low or "llama" in low:
                    current_pct = max(current_pct, progress_lo + int(span * 0.6))
                    on_progress("vlm", current_pct, f"{label_prefix}正在运行 VLM 视觉模型推理...")
                elif pct_match:
                    on_progress("processing", current_pct, f"{label_prefix}MinerU 解析中 ({current_pct}%)")
        finally:
            stop_watch.set()
            proc.stdout.close()

        returncode = proc.wait()
        if cancel_event and cancel_event.is_set():
            raise TaskCancelledError()
        if returncode != 0:
            raise classify_mineru_error("\n".join(log_lines), returncode)

        return parse_mineru_outputs(
            task_id=task_id,
            file_path=target_file,
            output_dir=raw_out,
            config=config,
            engine_label="mineru-local-v4",
        )

    def parse(
        self,
        task_id: str,
        file_path: Path,
        config: ParseConfig,
        output_dir: Path,
        on_progress: ProgressCallback,
        page_range: Optional[str] = None,
        cancel_event: Optional[Event] = None,
        resume_chunks: bool = True,
    ) -> ParsedDocument:
        if cancel_event and cancel_event.is_set():
            raise TaskCancelledError()

        output_dir.mkdir(parents=True, exist_ok=True)
        range_tag = f" · 页码 {page_range}" if page_range else ""
        on_progress("init", 8, f"启动本地 MinerU ({config.tier} / {config.backend}{range_tag})...")

        try:
            render_page_to_png(task_id, file_path, 1)
        except Exception:
            pass

        # Use chunker only for PDF files when calling remote_http OR when a specific page_range is requested
        is_pdf = file_path.suffix.lower() == ".pdf"
        use_chunker = is_pdf and (
            config.backend == "remote_http"
            or bool(page_range and page_range.strip().lower() not in ("", "all", "*"))
        )
        if use_chunker:
            max_pages = (
                max(1, config.api_chunk_max_pages or 200)
                if config.backend == "remote_http"
                else 100000
            )
            tmp_chunks_dir = output_dir / "_tmp_chunks"
            total_pages, chunks = split_pdf_into_chunks(
                file_path, max_pages, tmp_chunks_dir, page_range=page_range
            )
            try:
                chunk_results: list[tuple[PdfChunk, ParsedDocument, Path]] = []
                for idx, chunk in enumerate(chunks):
                    if cancel_event and cancel_event.is_set():
                        raise TaskCancelledError()
                    lo = 12 + int((idx / len(chunks)) * 78)
                    hi = 12 + int(((idx + 1) / len(chunks)) * 78)
                    prefix = (
                        f"[分片 {chunk.chunk_index}/{chunk.total_chunks} · P{chunk.start_page}-{chunk.end_page}] "
                        if chunk.total_chunks > 1
                        else (f"[P{chunk.start_page}-{chunk.end_page}] " if page_range else "")
                    )
                    on_progress("layout", lo, f"{prefix}正在解析文档...")
                    c_dir = output_dir / "chunks" / f"chunk_{chunk.chunk_index:03d}"
                    c_doc = self._run_single_parse(
                        task_id=task_id,
                        target_file=chunk.file_path,
                        config=config,
                        raw_out=c_dir,
                        on_progress=on_progress,
                        progress_lo=lo,
                        progress_hi=hi,
                        label_prefix=prefix,
                        cancel_event=cancel_event,
                    )
                    chunk_results.append((chunk, c_doc, c_dir))

                on_progress("postprocess", 94, "正在合并结果并还原全局页码...")
                merged = merge_chunk_documents(
                    task_id=task_id,
                    file_path=file_path,
                    total_pages=total_pages,
                    chunk_results=chunk_results,
                    output_dir=output_dir,
                    engine_meta={
                        "engine": "mineru-remote-http" if config.backend == "remote_http" else "mineru-local-v4",
                        "tier": config.tier,
                        "backend": config.backend,
                        "page_range": page_range,
                        "remote_base_url": config.remote_base_url,
                    },
                )
                on_progress("completed", 100, "解析完成")
                return merged
            finally:
                if tmp_chunks_dir.exists():
                    shutil.rmtree(tmp_chunks_dir, ignore_errors=True)

        # Pure local full-document parse
        raw_out = output_dir / "mineru_raw"
        on_progress("layout", 15, f"正在调用本地 MinerU 解析 ({config.tier})...")
        doc = self._run_single_parse(
            task_id=task_id,
            target_file=file_path,
            config=config,
            raw_out=raw_out,
            on_progress=on_progress,
            progress_lo=15,
            progress_hi=90,
            cancel_event=cancel_event,
        )

        on_progress("postprocess", 94, "正在整理输出与提取图片...")
        if (raw_out / "images").is_dir():
            dest_imgs = output_dir / "images"
            dest_imgs.mkdir(parents=True, exist_ok=True)
            for img in (raw_out / "images").iterdir():
                if img.is_file():
                    shutil.copy2(img, dest_imgs / img.name)
        (output_dir / f"{file_path.stem}.md").write_text(doc.full_markdown, encoding="utf-8")
        (output_dir / f"{file_path.stem}.json").write_text(
            json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        on_progress("completed", 100, "解析完成")
        return doc


class RemoteMinerUApiAdapter(BaseMinerUAdapter):
    """
    Remote MinerU Official Cloud API v4 Adapter (`https://mineru.net/api/v4`):
    - Automatically splits PDFs exceeding `api_chunk_max_pages` (default 200 pages) into chunks
    - Requests presigned upload URLs via POST /api/v4/file-urls/batch
    - Uploads binary chunk via PUT with NO extra headers (preserves OSS signature)
    - Polls GET /api/v4/extract-results/batch/{batch_id} with live page progress
    - Downloads result ZIP, parses & merges all chunks with accurate global pageIndex offsets
    """

    mode: Literal["mock", "real"] = "real"

    def __init__(
        self,
        poll_interval_sec: float = 2.0,
        max_poll_seconds: float = 900.0,
    ) -> None:
        self._poll_interval = poll_interval_sec
        self._max_poll_seconds = max_poll_seconds

    @staticmethod
    def resolve_api_base(config: ParseConfig) -> str:
        raw = (config.remote_base_url or DEFAULT_MINERU_API_BASE).strip().rstrip("/")
        if raw.endswith("/api/v4"):
            raw = raw[:-7]
        return raw or DEFAULT_MINERU_API_BASE

    @staticmethod
    def build_batch_payload(
        chunk: PdfChunk,
        task_id: str,
        config: ParseConfig,
    ) -> dict[str, Any]:
        model_version = "vlm" if config.tier in ("standard", "advanced") else "pipeline"
        payload: dict[str, Any] = {
            "enable_formula": config.enable_formula,
            "enable_table": config.enable_table,
            "model_version": model_version,
            "files": [
                {
                    "name": chunk.file_path.name,
                    "is_ocr": config.tier == "advanced",
                    "data_id": f"{task_id}_c{chunk.chunk_index}",
                }
            ],
        }
        lang_map = {"ch": "ch", "en": "en", "multi": "latin"}
        if config.ocr_lang in lang_map:
            payload["language"] = lang_map[config.ocr_lang]
        return payload

    def _parse_single_chunk_via_api(
        self,
        api_base: str,
        api_key: str,
        task_id: str,
        chunk: PdfChunk,
        config: ParseConfig,
        chunk_dir: Path,
        on_chunk_progress: Callable[[float, str], None],
        cancel_event: Optional[Event] = None,
    ) -> ParsedDocument:
        if cancel_event and cancel_event.is_set():
            raise TaskCancelledError()

        chunk_dir.mkdir(parents=True, exist_ok=True)
        prefix = (
            f"[分片 {chunk.chunk_index}/{chunk.total_chunks} · P{chunk.start_page}-{chunk.end_page}] "
            if chunk.total_chunks > 1
            else ""
        )
        auth_headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }

        with httpx.Client(timeout=60.0, follow_redirects=True) as client:
            # Step 1: Request presigned upload URL
            on_chunk_progress(0.05, f"{prefix}正在申请 MinerU 云端上传地址...")
            batch_payload = self.build_batch_payload(chunk, task_id, config)
            resp = client.post(
                f"{api_base}/api/v4/file-urls/batch",
                headers=auth_headers,
                json=batch_payload,
            )
            if resp.status_code in (401, 403):
                raise MinerUError(
                    "REMOTE_ERROR",
                    f"MinerU API 鉴权失败 (HTTP {resp.status_code})：请检查「解析配置」中的 API Token 是否正确或已过期。",
                )
            resp.raise_for_status()
            body = resp.json()
            if body.get("code") not in (0, None, "0"):
                raise MinerUError(
                    "REMOTE_ERROR",
                    f"MinerU API 申请上传地址失败：{body.get('msg') or body}",
                )

            data = body.get("data") or {}
            batch_id = data.get("batch_id")
            file_urls = data.get("file_urls") or []
            if not batch_id or not file_urls:
                raise MinerUError("REMOTE_ERROR", f"MinerU API 返回缺少 batch_id 或上传链接：{body}")

            upload_url = file_urls[0] if isinstance(file_urls[0], str) else file_urls[0].get("url")
            if not upload_url:
                raise MinerUError("REMOTE_ERROR", "MinerU API 返回的预签名 URL 为空")

            if cancel_event and cancel_event.is_set():
                raise TaskCancelledError()

            # Step 2: Upload raw binary via PUT with ZERO extra headers (critical for OSS signature!)
            on_chunk_progress(0.15, f"{prefix}正在上传至 MinerU 云端...")
            file_bytes = chunk.file_path.read_bytes()
            with httpx.Client(timeout=300.0, follow_redirects=True) as upload_client:
                put_resp = upload_client.put(upload_url, content=file_bytes, headers={})
                if put_resp.status_code >= 400:
                    raise MinerUError(
                        "REMOTE_ERROR",
                        f"{prefix}文件上传至云端 OSS 失败 (HTTP {put_resp.status_code})：{put_resp.text[:200]}",
                    )

            # Step 3: Poll batch extraction status
            on_chunk_progress(0.25, f"{prefix}已上传，等待 MinerU 云端解析...")
            deadline = time.monotonic() + self._max_poll_seconds
            full_zip_url: Optional[str] = None

            while time.monotonic() < deadline:
                if cancel_event and cancel_event.is_set():
                    raise TaskCancelledError()

                poll_resp = client.get(
                    f"{api_base}/api/v4/extract-results/batch/{batch_id}",
                    headers={"Authorization": f"Bearer {api_key}"},
                )
                poll_resp.raise_for_status()
                poll_body = poll_resp.json()
                if poll_body.get("code") not in (0, None, "0"):
                    raise MinerUError(
                        "REMOTE_ERROR",
                        f"{prefix}查询云端解析状态失败：{poll_body.get('msg') or poll_body}",
                    )

                extract_results = (poll_body.get("data") or {}).get("extract_result") or []
                if extract_results:
                    item = extract_results[0]
                    state = str(item.get("state") or "").lower()
                    if state == "done":
                        full_zip_url = item.get("full_zip_url")
                        break
                    if state == "failed":
                        err_msg = item.get("err_msg") or "云端解析返回失败状态"
                        raise MinerUError("REMOTE_ERROR", f"{prefix}MinerU 云端解析失败：{err_msg}")

                    prog = item.get("extract_progress") or {}
                    extracted_p = prog.get("extracted_pages")
                    total_p = prog.get("total_pages")
                    if extracted_p is not None and total_p:
                        ratio = min(1.0, max(0.0, float(extracted_p) / float(total_p)))
                        on_chunk_progress(
                            0.25 + ratio * 0.60,
                            f"{prefix}云端解析中 ({extracted_p}/{total_p} 页)...",
                        )
                    else:
                        stage_zh = {
                            "waiting-file": "等待文件就绪",
                            "pending": "云端排队中",
                            "running": "云端解析中",
                            "converting": "格式转换中",
                        }.get(state, f"状态: {state}")
                        on_chunk_progress(0.35, f"{prefix}{stage_zh}...")

                if cancel_event:
                    if cancel_event.wait(self._poll_interval):
                        raise TaskCancelledError()
                else:
                    time.sleep(self._poll_interval)

            if not full_zip_url:
                raise MinerUError("REMOTE_ERROR", f"{prefix}等待 MinerU 云端解析超时或未返回结果包链接")

            if cancel_event and cancel_event.is_set():
                raise TaskCancelledError()

            # Step 4: Download and extract result ZIP
            on_chunk_progress(0.90, f"{prefix}正在下载云端结果包...")
            zip_path = chunk_dir / "mineru_api_result.zip"
            with httpx.Client(timeout=300.0, follow_redirects=True) as dl_client:
                dl_resp = dl_client.get(full_zip_url)
                dl_resp.raise_for_status()
                zip_path.write_bytes(dl_resp.content)

        doc = parse_mineru_outputs(
            task_id=task_id,
            file_path=chunk.file_path,
            output_dir=chunk_dir,
            config=config,
            engine_label="mineru-cloud-api-v4",
        )
        on_chunk_progress(1.0, f"{prefix}分片完成")
        return doc

    def parse(
        self,
        task_id: str,
        file_path: Path,
        config: ParseConfig,
        output_dir: Path,
        on_progress: ProgressCallback,
        page_range: Optional[str] = None,
        cancel_event: Optional[Event] = None,
        resume_chunks: bool = True,
    ) -> ParsedDocument:
        if cancel_event and cancel_event.is_set():
            raise TaskCancelledError()

        api_key = (config.remote_api_key or "").strip()
        if not api_key:
            raise MinerUError(
                "REMOTE_ERROR",
                "未配置 MinerU API Token：请在右上角「解析配置」中填写你的 MinerU API Key 后重试。",
            )

        output_dir.mkdir(parents=True, exist_ok=True)
        api_base = self.resolve_api_base(config)
        max_pages = max(1, config.api_chunk_max_pages or 200)
        concurrency = max(1, min(4, config.api_concurrency or 2))

        try:
            render_page_to_png(task_id, file_path, 1)
        except Exception:
            pass

        tmp_chunks_dir = output_dir / "_tmp_chunks"
        on_progress("init", 6, "检查文档页数与分片策略...")
        total_pages, chunks = split_pdf_into_chunks(
            file_path, max_pages, tmp_chunks_dir, page_range=page_range
        )

        # Checkpoint state for chunk resume (skip already completed chunks on retry!)
        chunks_root = output_dir / "chunks"
        chunks_root.mkdir(parents=True, exist_ok=True)
        state_file = chunks_root / "chunks_state.json"
        stat = file_path.stat()
        fingerprint = {
            "size": stat.st_size,
            "mtime_ns": stat.st_mtime_ns,
            "max_pages": max_pages,
            "page_range": (page_range or "").strip(),
        }

        completed_indices: set[int] = set()
        if resume_chunks and state_file.is_file():
            try:
                saved_state = json.loads(state_file.read_text(encoding="utf-8"))
                if saved_state.get("fingerprint") == fingerprint:
                    completed_indices = {int(i) for i in saved_state.get("completed", [])}
            except Exception:
                completed_indices = set()

        state_lock = Lock()
        chunk_progress: dict[int, float] = {c.chunk_index: 0.0 for c in chunks}
        results_by_index: dict[int, tuple[PdfChunk, ParsedDocument, Path]] = {}
        pending_chunks: list[PdfChunk] = []

        for c in chunks:
            c_dir = chunks_root / f"chunk_{c.chunk_index:03d}"
            cached_doc_file = c_dir / "_chunk_doc.json"
            if c.chunk_index in completed_indices and cached_doc_file.is_file():
                try:
                    cached_doc = ParsedDocument.model_validate(
                        json.loads(cached_doc_file.read_text(encoding="utf-8"))
                    )
                    results_by_index[c.chunk_index] = (c, cached_doc, c_dir)
                    chunk_progress[c.chunk_index] = 1.0
                    continue
                except Exception:
                    pass
            pending_chunks.append(c)

        resumed_count = len(results_by_index)
        if len(chunks) > 1:
            if resumed_count > 0:
                on_progress(
                    "split",
                    12 + int((resumed_count / len(chunks)) * 80),
                    f"断点续传：跳过已完成 {resumed_count}/{len(chunks)} 片，剩余 {len(pending_chunks)} 片（并发 {concurrency}）",
                )
            else:
                on_progress(
                    "split",
                    10,
                    f"文档共 {total_pages} 页，已自动切分为 {len(chunks)} 片（并发 {concurrency} 路解析）",
                )

        def save_checkpoint(done_idx: int, doc: ParsedDocument, c_dir: Path) -> None:
            with state_lock:
                (c_dir / "_chunk_doc.json").write_text(
                    json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False),
                    encoding="utf-8",
                )
                completed_indices.add(done_idx)
                state_file.write_text(
                    json.dumps(
                        {
                            "fingerprint": fingerprint,
                            "completed": sorted(completed_indices),
                        },
                        ensure_ascii=False,
                        indent=2,
                    ),
                    encoding="utf-8",
                )

        def report_progress(chunk_idx: int, ratio: float, msg: str) -> None:
            with state_lock:
                chunk_progress[chunk_idx] = max(chunk_progress.get(chunk_idx, 0.0), ratio)
                overall = sum(chunk_progress.values()) / max(1, len(chunks))
            pct = 12 + int(overall * 80)
            on_progress("processing", pct, msg)

        def run_one(chunk: PdfChunk) -> tuple[PdfChunk, ParsedDocument, Path]:
            c_dir = chunks_root / f"chunk_{chunk.chunk_index:03d}"
            c_doc = self._parse_single_chunk_via_api(
                api_base=api_base,
                api_key=api_key,
                task_id=task_id,
                chunk=chunk,
                config=config,
                chunk_dir=c_dir,
                on_chunk_progress=lambda r, m: report_progress(chunk.chunk_index, r, m),
                cancel_event=cancel_event,
            )
            save_checkpoint(chunk.chunk_index, c_doc, c_dir)
            return (chunk, c_doc, c_dir)

        try:
            if pending_chunks:
                if concurrency <= 1 or len(pending_chunks) == 1:
                    for c in pending_chunks:
                        res = run_one(c)
                        results_by_index[c.chunk_index] = res
                else:
                    with ThreadPoolExecutor(
                        max_workers=min(concurrency, len(pending_chunks)),
                        thread_name_prefix="mineru-api-chunk",
                    ) as pool:
                        futures = {pool.submit(run_one, c): c for c in pending_chunks}
                        for fut in as_completed(futures):
                            res = fut.result()
                            results_by_index[res[0].chunk_index] = res

            if cancel_event and cancel_event.is_set():
                raise TaskCancelledError()

            ordered_results = [results_by_index[c.chunk_index] for c in chunks]
            on_progress("postprocess", 95, "正在合并全部分片、修正页码与图片引用...")
            merged = merge_chunk_documents(
                task_id=task_id,
                file_path=file_path,
                total_pages=total_pages,
                chunk_results=ordered_results,
                output_dir=output_dir,
                engine_meta={
                    "engine": "mineru-cloud-api-v4",
                    "api_base": api_base,
                    "tier": config.tier,
                    "backend": config.backend,
                    "api_chunk_max_pages": max_pages,
                    "api_concurrency": concurrency,
                    "page_range": page_range,
                    "resumed_chunks": resumed_count,
                },
            )
            on_progress("completed", 100, "解析完成")
            return merged
        except MinerUError:
            raise
        except httpx.HTTPError as exc:
            raise MinerUError(
                "REMOTE_ERROR",
                f"请求 MinerU 远程 API 网络错误：{exc}",
            ) from exc
        finally:
            if tmp_chunks_dir.exists():
                shutil.rmtree(tmp_chunks_dir, ignore_errors=True)


class MockMinerUAdapter(BaseMinerUAdapter):
    """Fallback Mock Adapter used only when explicitly requested or MinerU is not installed."""

    mode: Literal["mock", "real"] = "mock"

    def parse(
        self,
        task_id: str,
        file_path: Path,
        config: ParseConfig,
        output_dir: Path,
        on_progress: ProgressCallback,
        page_range: Optional[str] = None,
        cancel_event: Optional[Event] = None,
        resume_chunks: bool = True,
    ) -> ParsedDocument:
        if cancel_event and cancel_event.is_set():
            raise TaskCancelledError()
        output_dir.mkdir(parents=True, exist_ok=True)
        images_dir = output_dir / "images"
        images_dir.mkdir(parents=True, exist_ok=True)

        on_progress("init", 8, f"初始化 Mock MinerU ({config.tier})...")
        time.sleep(0.25)

        page_count = max(1, get_page_count(file_path))
        on_progress("render", 22, f"正在渲染文档页面 (共 {page_count} 页)...")

        eager_pages = min(page_count, 5)
        rendered_pages: dict[int, Path] = {}
        for p in range(1, eager_pages + 1):
            rendered_pages[p] = render_page_to_png(task_id, file_path, p)
            pct = 22 + int((p / eager_pages) * 18)
            on_progress("render", pct, f"页面渲染中 ({p}/{page_count}页)")

        blocks: list[ParsedBlock] = []
        block_seq = 1
        pages_to_mock = min(page_count, 10)

        for p in range(1, pages_to_mock + 1):
            pct = 42 + int((p / pages_to_mock) * 36)
            on_progress("layout", pct, f"正在进行版面分析 ({p}/{page_count}页)")
            time.sleep(0.18)

            raw_text = extract_page_text(file_path, p)
            lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]

            if p == 1:
                title_text = lines[0][:120] if lines else file_path.stem
                body_excerpt = (
                    " ".join(lines[1:6])[:480]
                    if len(lines) > 1
                    else "本文档已通过 MinerU Studio 完成解析。"
                )

                blocks.append(
                    ParsedBlock(
                        id=f"b_{block_seq}",
                        pageIndex=p,
                        type="title",
                        bbox=(0.07, 0.05, 0.93, 0.14),
                        content=f"# {title_text}",
                    )
                )
                block_seq += 1

                blocks.append(
                    ParsedBlock(
                        id=f"b_{block_seq}",
                        pageIndex=p,
                        type="text",
                        bbox=(0.07, 0.16, 0.93, 0.30),
                        content=body_excerpt,
                    )
                )
                block_seq += 1

                if config.enable_formula:
                    latex = r"\text{Attention}(Q, K, V) = \text{softmax}\left(\frac{QK^T}{\sqrt{d_k}}\right)V"
                    blocks.append(
                        ParsedBlock(
                            id=f"b_{block_seq}",
                            pageIndex=p,
                            type="formula",
                            bbox=(0.10, 0.33, 0.90, 0.42),
                            content=f"$${latex}$$",
                            rawLatex=latex,
                        )
                    )
                    block_seq += 1

                if config.enable_table:
                    table_html = (
                        "<table>"
                        "<thead><tr><th>解析模块</th><th>档位配置</th><th>精度指标</th></tr></thead>"
                        "<tbody>"
                        f"<tr><td>版面检测 (Layout)</td><td>{config.tier.capitalize()}</td><td>98.4% mAP</td></tr>"
                        "<tr><td>公式识别 (LaTeX)</td><td>UniMERNet / VLM</td><td>96.7% CDM</td></tr>"
                        "<tr><td>表格还原 (HTML)</td><td>SLANet / RapidTable</td><td>95.2% TEDS</td></tr>"
                        "</tbody></table>"
                    )
                    blocks.append(
                        ParsedBlock(
                            id=f"b_{block_seq}",
                            pageIndex=p,
                            type="table",
                            bbox=(0.07, 0.45, 0.93, 0.64),
                            content=table_html,
                            rawHtml=table_html,
                        )
                    )
                    block_seq += 1

                if config.extract_images:
                    fig_bbox = (0.10, 0.67, 0.90, 0.87)
                    fig_name = "fig_p1_1.png"
                    fig_path = images_dir / fig_name
                    image_url = None
                    if p in rendered_pages:
                        cropped = crop_region_to_png(rendered_pages[p], fig_bbox, fig_path)
                        if cropped is not None:
                            image_url = f"/api/tasks/{task_id}/assets/images/{fig_name}"
                    blocks.append(
                        ParsedBlock(
                            id=f"b_{block_seq}",
                            pageIndex=p,
                            type="figure",
                            bbox=fig_bbox,
                            content=(
                                f"![Figure 1: Page 1 Extracted Region](images/{fig_name})\n\n"
                                "*Figure 1: 从原文第 1 页提取的图表区域。*"
                            ),
                            imageUrl=image_url,
                        )
                    )
                    block_seq += 1
            else:
                heading = lines[0][:100] if lines else f"Section {p} — Page {p} Overview"
                excerpt = (
                    " ".join(lines[1:7])[:500]
                    if len(lines) > 1
                    else f"第 {p} 页正文内容解析片段（Mock 模式）。"
                )
                blocks.append(
                    ParsedBlock(
                        id=f"b_{block_seq}",
                        pageIndex=p,
                        type="title",
                        bbox=(0.07, 0.06, 0.88, 0.13),
                        content=f"## {heading}",
                    )
                )
                block_seq += 1
                blocks.append(
                    ParsedBlock(
                        id=f"b_{block_seq}",
                        pageIndex=p,
                        type="text",
                        bbox=(0.07, 0.16, 0.93, 0.42),
                        content=excerpt,
                    )
                )
                block_seq += 1

        on_progress("postprocess", 92, "正在生成 Markdown 与结构化 JSON...")
        time.sleep(0.15)

        full_markdown = "\n\n".join(b.content for b in blocks)
        raw_json = {
            "engine": "mineru-mock",
            "tier": config.tier,
            "backend": config.backend,
            "source_file": str(file_path),
            "page_count": page_count,
            "blocks_count": len(blocks),
            "blocks": [b.model_dump(by_alias=True) for b in blocks],
        }

        doc = ParsedDocument(
            taskId=task_id,
            pageCount=page_count,
            fullMarkdown=full_markdown,
            blocks=blocks,
            rawJson=raw_json,
        )

        (output_dir / f"{file_path.stem}.md").write_text(full_markdown, encoding="utf-8")
        (output_dir / f"{file_path.stem}.json").write_text(
            json.dumps(doc.model_dump(by_alias=True), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        on_progress("completed", 100, "解析完成")
        return doc


class CompositeMinerUAdapter(BaseMinerUAdapter):
    """
    Dual-Engine Router:
    - `backend == "mineru_api"` -> RemoteMinerUApiAdapter (MinerU Cloud API v4 + automatic <=200 page chunking)
    - `backend == "remote_http"` -> RemoteMinerUApiAdapter if URL targets mineru.net/api/v4, else RealMinerUAdapter (--remote-url + <=200 page chunking)
    - Local (`auto`/`cuda`/`mps`/`cpu`) -> RealMinerUAdapter (local mineru-kit 4.x) if installed, else MockMinerUAdapter
    """

    def __init__(
        self,
        local_adapter: Optional[BaseMinerUAdapter] = None,
        remote_api_adapter: Optional[RemoteMinerUApiAdapter] = None,
    ) -> None:
        self._local = local_adapter or (
            RealMinerUAdapter() if is_mineru_installed() else MockMinerUAdapter()
        )
        self._remote_api = remote_api_adapter or RemoteMinerUApiAdapter()
        self.mode: Literal["mock", "real"] = self._local.mode

    def parse(
        self,
        task_id: str,
        file_path: Path,
        config: ParseConfig,
        output_dir: Path,
        on_progress: ProgressCallback,
        page_range: Optional[str] = None,
        cancel_event: Optional[Event] = None,
        resume_chunks: bool = True,
    ) -> ParsedDocument:
        if config.backend == "mineru_api":
            return self._remote_api.parse(
                task_id=task_id,
                file_path=file_path,
                config=config,
                output_dir=output_dir,
                on_progress=on_progress,
                page_range=page_range,
                cancel_event=cancel_event,
                resume_chunks=resume_chunks,
            )

        if config.backend == "remote_http":
            url_low = (config.remote_base_url or "").lower()
            if "mineru.net" in url_low or "/api/v4" in url_low:
                return self._remote_api.parse(
                    task_id=task_id,
                    file_path=file_path,
                    config=config,
                    output_dir=output_dir,
                    on_progress=on_progress,
                    page_range=page_range,
                    cancel_event=cancel_event,
                    resume_chunks=resume_chunks,
                )

        # Stage 2: Smart routing (auto-escalate large docs > threshold pages to remote MinerU API when token is set)
        if config.smart_routing_enabled and (config.remote_api_key or "").strip():
            threshold = max(1, config.smart_routing_page_threshold or 30)
            total_pages = get_page_count(file_path)
            if total_pages > threshold:
                on_progress(
                    "routing",
                    7,
                    f"智能路由：文档共 {total_pages} 页（超过 {threshold} 页阈值），自动切至远程 MinerU API",
                )
                return self._remote_api.parse(
                    task_id=task_id,
                    file_path=file_path,
                    config=config,
                    output_dir=output_dir,
                    on_progress=on_progress,
                    page_range=page_range,
                    cancel_event=cancel_event,
                    resume_chunks=resume_chunks,
                )

        return self._local.parse(
            task_id=task_id,
            file_path=file_path,
            config=config,
            output_dir=output_dir,
            on_progress=on_progress,
            page_range=page_range,
            cancel_event=cancel_event,
            resume_chunks=resume_chunks,
        )


def find_mineru_kit_executable() -> Optional[str]:
    """Locate the `mineru-kit` CLI in the active venv or system PATH."""
    exe_name = "mineru-kit.exe" if os.name == "nt" else "mineru-kit"
    venv_candidate = Path(sys.executable).resolve().parent / exe_name
    if venv_candidate.is_file():
        return str(venv_candidate)
    return shutil.which("mineru-kit")


def find_mineru_executable() -> Optional[str]:
    """Locate the `mineru` CLI in the active venv or system PATH."""
    exe_name = "mineru.exe" if os.name == "nt" else "mineru"
    venv_candidate = Path(sys.executable).resolve().parent / exe_name
    if venv_candidate.is_file():
        return str(venv_candidate)
    return shutil.which("mineru")


def is_mineru_installed() -> bool:
    if find_mineru_kit_executable() or find_mineru_executable():
        return True
    try:
        importlib.metadata.version("mineru")
        return True
    except importlib.metadata.PackageNotFoundError:
        return False


def create_default_adapter() -> BaseMinerUAdapter:
    requested = os.environ.get("MINERU_ADAPTER_MODE", "auto").strip().lower()
    if requested == "mock":
        return CompositeMinerUAdapter(local_adapter=MockMinerUAdapter())
    if requested == "real":
        return CompositeMinerUAdapter(local_adapter=RealMinerUAdapter())
    return CompositeMinerUAdapter()
