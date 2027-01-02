import base64
from pathlib import Path
import re
import tempfile
from typing import Optional
import uuid
import httpx

from .mineru_adapter import create_default_adapter, is_mineru_installed
from .pdf_renderer import crop_region_to_png, render_page_highres_png
from .schemas import (
    BlockType,
    ParseConfig,
    ParsedBlock,
    ParsedDocument,
    ReocrMode,
    TaskItem,
)


def _clamp_bbox(bbox: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    x1, y1, x2, y2 = bbox
    lx1 = max(0.0, min(1.0, float(min(x1, x2))))
    ly1 = max(0.0, min(1.0, float(min(y1, y2))))
    lx2 = max(0.0, min(1.0, float(max(x1, x2))))
    ly2 = max(0.0, min(1.0, float(max(y1, y2))))
    if lx2 - lx1 < 0.01 or ly2 - ly1 < 0.01:
        raise ValueError("框选区域过小，请拉出更大的识别框")
    return (round(lx1, 4), round(ly1, 4), round(lx2, 4), round(ly2, 4))


def _bbox_iou(
    a: tuple[float, float, float, float],
    b: tuple[float, float, float, float],
) -> float:
    ix1 = max(a[0], b[0])
    iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2])
    iy2 = min(a[3], b[3])
    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def _vision_prompt_for_mode(mode: ReocrMode) -> str:
    if mode == "formula":
        return (
            "你是高精度学术公式 OCR 引擎。请精确识别图片中的数学公式，"
            "仅输出合法的 LaTeX 块级公式（使用 $$ ... $$ 包裹），不要输出任何额外解释。"
        )
    if mode == "table":
        return (
            "你是高精度文档表格还原引擎。请精确识别图片中的表格内容与合并单元格结构，"
            "优先输出干净标准的 HTML <table>...</table> 代码（不要加 markdown 代码围栏或多余解释）。"
        )
    if mode == "text":
        return (
            "你是高精度多语种 OCR 引擎。请完整、逐字还原图片中的正文与行内公式（使用 $...$），"
            "仅输出干净的 Markdown 文本，不要添加任何解释性前后缀。"
        )
    return (
        "你是高精度文档局部重识引擎。请判断图片内容类型并精准还原：\n"
        "- 若为独立数学公式，仅输出 $$...$$ LaTeX；\n"
        "- 若为表格，仅输出干净的 HTML <table>...</table> 或 Markdown 表格；\n"
        "- 若为标题或正文，输出准确 Markdown 文本（行内公式用 $...$）。\n"
        "禁止输出任何解释说明。"
    )


def _strip_code_fence(text: str) -> str:
    s = text.strip()
    m = re.match(r"^```(?:latex|tex|html|markdown|md)?\s*\n(.*?)\n```$", s, flags=re.DOTALL)
    return m.group(1).strip() if m else s


def _call_vision_llm(crop_png: Path, config: ParseConfig, mode: ReocrMode) -> tuple[str, str]:
    base_url = (config.ai_base_url or "").strip().rstrip("/")
    api_key = (config.ai_api_key or "").strip()
    is_local = any(h in base_url.lower() for h in ("127.0.0.1", "localhost", "0.0.0.0"))
    if not base_url or (not api_key and not is_local):
        raise RuntimeError("NO_VISION_CONFIG")

    model = (config.ai_model or "gpt-4o-mini").strip()
    endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    b64_png = base64.b64encode(crop_png.read_bytes()).decode("ascii")
    payload = {
        "model": model,
        "temperature": 0.1,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": _vision_prompt_for_mode(mode)},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/png;base64,{b64_png}"},
                    },
                ],
            }
        ],
    }

    with httpx.Client(timeout=90.0, follow_redirects=True) as client:
        resp = client.post(endpoint, headers=headers, json=payload)
        if resp.status_code in (401, 403):
            raise ValueError(f"视觉模型鉴权失败 (HTTP {resp.status_code})，请检查 AI API Key")
        if resp.status_code >= 400:
            raise ValueError(f"视觉模型调用失败 (HTTP {resp.status_code})：{resp.text[:240]}")
        data = resp.json()

    choices = data.get("choices") or []
    if not choices:
        raise ValueError("视觉模型未返回识别结果")
    raw = str((choices[0].get("message") or {}).get("content") or "").strip()
    return _strip_code_fence(raw), f"VLM ({model})"


def _fallback_local_mineru_crop(crop_png: Path, config: ParseConfig) -> tuple[str, str]:
    if not is_mineru_installed():
        raise ValueError(
            "局部重识需要配置多模态 AI 模型（如 gpt-4o / qwen-vl / 本地 Ollama 视觉模型），"
            "或安装本地 MinerU 4.5 引擎。"
        )
    with tempfile.TemporaryDirectory(prefix="prismdoc_reocr_") as td:
        tmp_out = Path(td)
        effective_tier = "standard" if config.tier == "flash" else config.tier
        crop_cfg = config.model_copy(
            update={"backend": "auto", "tier": effective_tier, "extract_images": True}
        )
        adapter = create_default_adapter()
        sub_doc = adapter.parse(
            task_id="reocr_tmp",
            file_path=crop_png,
            config=crop_cfg,
            output_dir=tmp_out,
            on_progress=lambda *_args: None,
        )
        content = sub_doc.full_markdown.strip()
        if not content:
            raise ValueError("本地 MinerU 未能在框选区域识别出有效内容")
        return content, "Local MinerU 4.5"


def _infer_block_type(mode: ReocrMode, content: str) -> BlockType:
    if mode == "formula":
        return "formula"
    if mode == "table":
        return "table"
    if mode == "text":
        return "text"
    stripped = content.strip()
    if stripped.startswith("$$") and stripped.endswith("$$"):
        return "formula"
    if "<table" in stripped.lower():
        return "table"
    if stripped.startswith("#"):
        return "title"
    return "text"


def reocr_page_region(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    page_index: int,
    bbox: tuple[float, float, float, float],
    mode: ReocrMode = "auto",
    target_block_id: Optional[str] = None,
) -> tuple[ParsedDocument, ParsedBlock, str]:
    """Crop normalized region from original page, run VLM / local MinerU Re-OCR, and update document."""
    clean_bbox = _clamp_bbox(bbox)
    src_path = Path(task.file_path)
    if not src_path.is_file():
        raise ValueError(f"源文档不存在，无法裁剪重识: {src_path}")

    hd_png = render_page_highres_png(task.id, src_path, page_index, dpi=240)
    with tempfile.TemporaryDirectory(prefix="prismdoc_crop_") as td:
        crop_path = Path(td) / f"crop_p{page_index}.png"
        cropped = crop_region_to_png(hd_png, clean_bbox, crop_path)
        if not cropped or not cropped.is_file():
            raise ValueError("裁剪原图区域失败")

        try:
            recognized, engine = _call_vision_llm(cropped, config, mode)
        except RuntimeError as exc:
            if str(exc) == "NO_VISION_CONFIG":
                recognized, engine = _fallback_local_mineru_crop(cropped, config)
            else:
                raise

    if not recognized.strip():
        raise ValueError("未在框选区域识别到有效文本/公式内容")

    btype = _infer_block_type(mode, recognized)
    raw_latex: Optional[str] = None
    raw_html: Optional[str] = None
    final_content = recognized.strip()

    if btype == "formula":
        cleaned_latex = re.sub(r"^\$\$|\$\$$", "", final_content).strip()
        raw_latex = cleaned_latex
        final_content = f"$$\n{cleaned_latex}\n$$"
    elif btype == "table" and "<table" in final_content.lower():
        raw_html = final_content

    # Find matching block to replace (explicit targetBlockId or highest overlapping IoU >= 0.30)
    matched_idx: Optional[int] = None
    if target_block_id:
        for i, blk in enumerate(doc.blocks):
            if blk.id == target_block_id:
                matched_idx = i
                break
    if matched_idx is None:
        best_iou = 0.0
        for i, blk in enumerate(doc.blocks):
            if blk.page_index != page_index:
                continue
            iou = _bbox_iou(clean_bbox, blk.bbox)
            if iou > best_iou:
                best_iou = iou
                matched_idx = i
        if best_iou < 0.30:
            matched_idx = None

    new_blocks = [b.model_copy() for b in doc.blocks]
    if matched_idx is not None:
        existing = new_blocks[matched_idx]
        updated_block = existing.model_copy(
            update={
                "type": btype,
                "bbox": clean_bbox,
                "content": final_content,
                "raw_latex": raw_latex,
                "raw_html": raw_html,
                "translated_content": None,
            }
        )
        new_blocks[matched_idx] = updated_block
    else:
        updated_block = ParsedBlock(
            id=f"reocr_{uuid.uuid4().hex[:8]}",
            pageIndex=page_index,
            type=btype,
            bbox=clean_bbox,
            content=final_content,
            rawLatex=raw_latex,
            rawHtml=raw_html,
        )
        # Insert in natural reading order (page_index, y1)
        insert_at = len(new_blocks)
        for i, blk in enumerate(new_blocks):
            if (blk.page_index, blk.bbox[1]) > (page_index, clean_bbox[1]):
                insert_at = i
                break
        new_blocks.insert(insert_at, updated_block)

    updated_doc = doc.model_copy(
        update={
            "blocks": new_blocks,
            "full_markdown": "\n\n".join(b.content for b in new_blocks if b.content.strip()),
        }
    )
    return updated_doc, updated_block, engine
