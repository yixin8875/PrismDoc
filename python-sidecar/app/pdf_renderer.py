from pathlib import Path
from typing import Optional
from PIL import Image, ImageDraw
import pypdfium2 as pdfium

from .config import get_default_cache_dir

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
PDF_EXTS = {".pdf"}


def get_task_cache_dir(task_id: str) -> Path:
    d = get_default_cache_dir() / task_id / "pages"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_page_count(file_path: Path) -> int:
    suffix = file_path.suffix.lower()
    if suffix in PDF_EXTS:
        pdf = pdfium.PdfDocument(str(file_path))
        try:
            return len(pdf)
        finally:
            pdf.close()
    if suffix in IMAGE_EXTS:
        return 1
    # Office documents (docx/pptx) fallback count in mock mode
    return 1


def get_page_size(file_path: Path, page_index: int) -> Optional[tuple[float, float]]:
    """Return (width, height) in PDF points or image pixels for a 1-based page."""
    suffix = file_path.suffix.lower()
    if suffix in PDF_EXTS:
        pdf = pdfium.PdfDocument(str(file_path))
        try:
            idx = max(0, min(page_index - 1, len(pdf) - 1))
            page = pdf[idx]
            try:
                w, h = page.get_size()
                return (float(w), float(h))
            finally:
                page.close()
        except Exception:
            return None
        finally:
            pdf.close()
    if suffix in IMAGE_EXTS:
        try:
            with Image.open(file_path) as img:
                return (float(img.width), float(img.height))
        except Exception:
            return None
    return None


def extract_page_text(file_path: Path, page_index: int) -> str:
    """Extract plain text from a 1-based PDF page if available."""
    if file_path.suffix.lower() not in PDF_EXTS:
        return ""
    pdf = pdfium.PdfDocument(str(file_path))
    try:
        idx = max(0, min(page_index - 1, len(pdf) - 1))
        page = pdf[idx]
        textpage = page.get_textpage()
        try:
            return textpage.get_text_range().strip()
        finally:
            textpage.close()
            page.close()
    except Exception:
        return ""
    finally:
        pdf.close()


def render_page_to_png(
    task_id: str,
    file_path: Path,
    page_index: int,
    dpi: int = 160,
    suffix_tag: str = "",
) -> Path:
    """Render a 1-based document page to a cached PNG file and return its path."""
    cache_dir = get_task_cache_dir(task_id)
    out_path = cache_dir / f"page_{page_index}{suffix_tag}.png"
    if out_path.is_file():
        return out_path

    suffix = file_path.suffix.lower()
    if suffix in PDF_EXTS:
        pdf = pdfium.PdfDocument(str(file_path))
        try:
            total = len(pdf)
            if page_index < 1 or page_index > total:
                raise IndexError(f"Page index {page_index} out of range (1..{total})")
            page = pdf[page_index - 1]
            try:
                scale = dpi / 72.0
                bitmap = page.render(scale=scale)
                pil_img = bitmap.to_pil()
                pil_img.save(out_path, format="PNG")
                bitmap.close()
            finally:
                page.close()
        finally:
            pdf.close()
        return out_path

    if suffix in IMAGE_EXTS:
        with Image.open(file_path) as img:
            img.convert("RGB").save(out_path, format="PNG")
        return out_path

    # Fallback placeholder preview for non-PDF/image Office files (docx/pptx)
    _render_office_placeholder(file_path, page_index, out_path)
    return out_path


def render_page_highres_png(
    task_id: str,
    file_path: Path,
    page_index: int,
    dpi: int = 240,
) -> Path:
    """Render a crisp high-DPI page PNG for region cropping & VLM Re-OCR."""
    return render_page_to_png(
        task_id=task_id,
        file_path=file_path,
        page_index=page_index,
        dpi=dpi,
        suffix_tag="_hd",
    )


def render_page_thumbnail_to_jpeg(
    task_id: str,
    file_path: Path,
    page_index: int,
    max_width: int = 220,
) -> Path:
    """Render a lightweight cached JPEG thumbnail (~6-12 KB) for fast page rail scrolling."""
    cache_dir = get_task_cache_dir(task_id)
    thumb_path = cache_dir / f"thumb_{page_index}.jpg"
    if thumb_path.is_file():
        return thumb_path

    suffix = file_path.suffix.lower()
    if suffix in PDF_EXTS:
        pdf = pdfium.PdfDocument(str(file_path))
        try:
            total = len(pdf)
            if page_index < 1 or page_index > total:
                raise IndexError(f"Page index {page_index} out of range (1..{total})")
            page = pdf[page_index - 1]
            try:
                bitmap = page.render(scale=0.45)
                pil_img = bitmap.to_pil().convert("RGB")
                bitmap.close()
            finally:
                page.close()
        finally:
            pdf.close()
    elif suffix in IMAGE_EXTS:
        with Image.open(file_path) as im:
            pil_img = im.convert("RGB")
    else:
        full_png = render_page_to_png(task_id, file_path, page_index)
        with Image.open(full_png) as im:
            pil_img = im.convert("RGB")

    if pil_img.width > max_width:
        ratio = max_width / float(pil_img.width)
        new_h = max(1, int(pil_img.height * ratio))
        pil_img = pil_img.resize((max_width, new_h), Image.Resampling.LANCZOS)
    pil_img.save(thumb_path, format="JPEG", quality=78, optimize=True)
    return thumb_path


def crop_region_to_png(
    page_png: Path,
    bbox: tuple[float, float, float, float],
    dest_path: Path,
) -> Optional[Path]:
    """Crop a normalized bbox [x1, y1, x2, y2] from a rendered page PNG."""
    if not page_png.is_file():
        return None
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(page_png) as img:
        w, h = img.size
        x1 = max(0, min(w - 1, int(bbox[0] * w)))
        y1 = max(0, min(h - 1, int(bbox[1] * h)))
        x2 = max(x1 + 1, min(w, int(bbox[2] * w)))
        y2 = max(y1 + 1, min(h, int(bbox[3] * h)))
        cropped = img.crop((x1, y1, x2, y2))
        cropped.save(dest_path, format="PNG")
    return dest_path


def _render_office_placeholder(file_path: Path, page_index: int, out_path: Path) -> None:
    img = Image.new("RGB", (1120, 1520), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([60, 60, 1060, 1460], outline=(226, 232, 240), width=3)
    draw.text((100, 120), f"MinerU Studio Document Preview", fill=(15, 23, 42))
    draw.text((100, 170), f"File: {file_path.name}", fill=(71, 85, 105))
    draw.text((100, 210), f"Page: {page_index}", fill=(100, 116, 139))
    img.save(out_path, format="PNG")
