import base64
from datetime import datetime, timezone
import hashlib
import hmac
from pathlib import Path
import re
import shutil
import time
from typing import Any, Optional
from urllib.parse import quote, urlparse
import httpx

from .exporters import IMAGE_MIME_BY_EXT, build_bilingual_markdown
from .schemas import ParseConfig, ParsedDocument, PublishResponse, PublishTarget, TaskItem


def _sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip().strip(".")
    return cleaned or "PrismDoc_Document"


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _s3_put_object(
    *,
    endpoint: str,
    bucket: str,
    region: str,
    access_key: str,
    secret_key: str,
    object_key: str,
    payload: bytes,
    content_type: str,
) -> None:
    """Zero-dependency AWS Signature V4 S3-compatible PUT (Cloudflare R2, MinIO, S3, OSS)."""
    now = datetime.now(timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")

    clean_endpoint = endpoint.strip().rstrip("/")
    parsed = urlparse(clean_endpoint)
    host = parsed.netloc
    encoded_key = "/".join(quote(seg, safe="-_.~") for seg in object_key.lstrip("/").split("/"))
    canonical_uri = f"/{quote(bucket, safe='-_.~')}/{encoded_key}"
    url = f"{clean_endpoint}{canonical_uri}"

    payload_hash = hashlib.sha256(payload).hexdigest()
    canonical_headers = (
        f"content-type:{content_type}\n"
        f"host:{host}\n"
        f"x-amz-content-sha256:{payload_hash}\n"
        f"x-amz-date:{amz_date}\n"
    )
    signed_headers = "content-type;host;x-amz-content-sha256;x-amz-date"
    canonical_request = (
        f"PUT\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    )

    credential_scope = f"{date_stamp}/{region}/s3/aws4_request"
    string_to_sign = (
        f"AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n"
        f"{hashlib.sha256(canonical_request.encode('utf-8')).hexdigest()}"
    )

    k_date = _hmac_sha256(f"AWS4{secret_key}".encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, "s3")
    k_signing = _hmac_sha256(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    auth_header = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )

    with httpx.Client(timeout=45.0, follow_redirects=True) as client:
        resp = client.put(
            url,
            content=payload,
            headers={
                "Content-Type": content_type,
                "x-amz-content-sha256": payload_hash,
                "x-amz-date": amz_date,
                "Authorization": auth_header,
            },
        )
        if resp.status_code >= 400:
            raise ValueError(f"图床上传失败 (HTTP {resp.status_code})：{resp.text[:240]}")


def upload_markdown_images_to_s3(
    markdown: str,
    task: TaskItem,
    output_dir: Optional[Path],
    config: ParseConfig,
) -> tuple[str, int]:
    """Upload relative local images in Markdown to S3/R2/OSS and rewrite image URLs."""
    if not output_dir or not output_dir.is_dir():
        return markdown, 0
    if not (
        config.image_host_endpoint.strip()
        and config.image_host_bucket.strip()
        and config.image_host_access_key
        and config.image_host_secret_key
    ):
        raise ValueError("图床配置不完整：请在「解析配置 → 知识库与图床」填写 Endpoint、Bucket、Access Key 与 Secret Key。")

    public_base = (
        config.image_host_public_url.strip().rstrip("/")
        or f"{config.image_host_endpoint.strip().rstrip('/')}/{config.image_host_bucket.strip()}"
    )
    region = (config.image_host_region or "auto").strip()
    prefix = f"prismdoc/{task.id}"
    uploaded_map: dict[str, str] = {}
    pattern = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")

    def _replace(match: re.Match[str]) -> str:
        alt, src = match.group(1), match.group(2)
        if re.match(r"^(https?:|data:|blob:)", src, re.IGNORECASE):
            return match.group(0)
        rel = src.lstrip("./")
        candidate = (output_dir / rel).resolve()
        if not candidate.is_file():
            candidate = (output_dir / "images" / Path(rel).name).resolve()
        if not candidate.is_file():
            return match.group(0)

        cache_key = str(candidate)
        if cache_key not in uploaded_map:
            obj_key = f"{prefix}/{candidate.name}"
            mime = IMAGE_MIME_BY_EXT.get(candidate.suffix.lower(), "application/octet-stream")
            _s3_put_object(
                endpoint=config.image_host_endpoint,
                bucket=config.image_host_bucket,
                region=region,
                access_key=config.image_host_access_key or "",
                secret_key=config.image_host_secret_key or "",
                object_key=obj_key,
                payload=candidate.read_bytes(),
                content_type=mime,
            )
            uploaded_map[cache_key] = f"{public_base}/{obj_key}"
        return f"![{alt}]({uploaded_map[cache_key]})"

    rewritten = pattern.sub(_replace, markdown)
    return rewritten, len(uploaded_map)


def _normalize_notion_id(raw: str) -> str:
    cleaned = raw.strip()
    m = re.search(r"([0-9a-fA-F]{32})", cleaned.replace("-", ""))
    if not m:
        raise ValueError("Notion Parent Page ID 格式无效，请填写 32 位页面 ID 或完整页面链接。")
    h = m.group(1).lower()
    return f"{h[0:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:32]}"


def _chunk_text(text: str, limit: int = 1850) -> list[str]:
    if len(text) <= limit:
        return [text]
    return [text[i : i + limit] for i in range(0, len(text), limit)]


def _build_notion_blocks(
    doc: ParsedDocument,
    include_bilingual: bool,
    uploaded_url_map: Optional[dict[str, str]] = None,
) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []
    for blk in doc.blocks:
        orig = blk.content.strip()
        if not orig:
            continue

        if blk.type == "title":
            m = re.match(r"^(#{1,3})\s+(.*)$", orig)
            lvl = len(m.group(1)) if m else 2
            title_txt = (m.group(2) if m else orig).strip()[:1850]
            htype = f"heading_{min(max(lvl, 1), 3)}"
            blocks.append(
                {
                    "object": "block",
                    "type": htype,
                    htype: {"rich_text": [{"type": "text", "text": {"content": title_txt}}]},
                }
            )
        elif blk.type == "formula":
            latex = (blk.raw_latex or orig).strip().strip("$").strip()[:1000]
            blocks.append(
                {
                    "object": "block",
                    "type": "equation",
                    "equation": {"expression": latex},
                }
            )
        elif blk.type == "figure":
            img_match = re.search(r"!\[[^\]]*\]\((https?://[^)\s]+)\)", orig)
            img_url = img_match.group(1) if img_match else None
            if not img_url and uploaded_url_map and blk.image_url:
                img_url = uploaded_url_map.get(Path(blk.image_url).name)
            if img_url:
                blocks.append(
                    {
                        "object": "block",
                        "type": "image",
                        "image": {"type": "external", "external": {"url": img_url}},
                    }
                )
            caption = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", orig).strip()
            if caption:
                blocks.append(
                    {
                        "object": "block",
                        "type": "paragraph",
                        "paragraph": {"rich_text": [{"type": "text", "text": {"content": caption[:1850]}}]},
                    }
                )
        else:
            for part in _chunk_text(orig):
                blocks.append(
                    {
                        "object": "block",
                        "type": "paragraph",
                        "paragraph": {"rich_text": [{"type": "text", "text": {"content": part}}]},
                    }
                )

        if include_bilingual and blk.translated_content and blk.translated_content.strip():
            for part in _chunk_text(blk.translated_content.strip()):
                blocks.append(
                    {
                        "object": "block",
                        "type": "quote",
                        "quote": {"rich_text": [{"type": "text", "text": {"content": part}}]},
                    }
                )
    return blocks


def publish_to_obsidian(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    include_bilingual: bool = True,
    upload_images: bool = False,
) -> PublishResponse:
    vault_str = (config.obsidian_vault_dir or "").strip()
    if not vault_str:
        raise ValueError("未配置 Obsidian Vault 目录，请在「解析配置 → 知识库与笔记直连」中选择你的 Obsidian 仓库目录。")
    vault_dir = Path(vault_str)
    if not vault_dir.is_dir():
        raise ValueError(f"Obsidian Vault 目录不存在: {vault_dir}")

    subfolder = (config.obsidian_subfolder or "PrismDoc").strip().strip("/\\")
    target_dir = vault_dir / subfolder if subfolder else vault_dir
    target_dir.mkdir(parents=True, exist_ok=True)

    stem = _sanitize_filename(Path(task.file_name).stem or task.id)
    out_dir = Path(task.output_dir) if task.output_dir else None
    body_md = (
        build_bilingual_markdown(task, doc, out_dir, embed_images=False)
        if include_bilingual
        else doc.full_markdown
    )

    uploaded_images = 0
    if upload_images and config.image_host_enabled:
        body_md, uploaded_images = upload_markdown_images_to_s3(body_md, task, out_dir, config)
    elif out_dir and (out_dir / "images").is_dir():
        assets_dir = target_dir / "assets" / stem
        assets_dir.mkdir(parents=True, exist_ok=True)
        for img_file in (out_dir / "images").rglob("*"):
            if img_file.is_file():
                shutil.copy2(img_file, assets_dir / img_file.name)
        body_md = re.sub(
            r"!\[([^\]]*)\]\((?:\./)?images/([^)\s]+)\)",
            lambda m: f"![{m.group(1)}](assets/{stem}/{m.group(2)})",
            body_md,
        )

    frontmatter = (
        "---\n"
        f'title: "{stem}"\n'
        f'source: "{task.file_name}"\n'
        f"pages: {doc.page_count}\n"
        "parsed_by: PrismDoc\n"
        f'created: "{datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")}"\n'
        "---\n\n"
    )
    md_path = target_dir / f"{stem}.md"
    md_path.write_text(frontmatter + body_md, encoding="utf-8")
    return PublishResponse(
        target="obsidian",
        message=f"已写入 Obsidian 笔记：{md_path.name}",
        filePath=str(md_path),
        uploadedImages=uploaded_images,
    )


def publish_to_notion(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    include_bilingual: bool = True,
    upload_images: bool = False,
) -> PublishResponse:
    token = (config.notion_api_key or "").strip()
    parent_raw = (config.notion_parent_page_id or "").strip()
    if not token or not parent_raw:
        raise ValueError("未配置 Notion Integration Token 或 Parent Page ID，请在「解析配置 → 知识库与笔记直连」填写。")

    parent_id = _normalize_notion_id(parent_raw)
    out_dir = Path(task.output_dir) if task.output_dir else None
    uploaded_images = 0
    uploaded_url_map: dict[str, str] = {}

    if upload_images and config.image_host_enabled and out_dir:
        rewritten, uploaded_images = upload_markdown_images_to_s3(
            doc.full_markdown, task, out_dir, config
        )
        for m in re.finditer(r"!\[[^\]]*\]\((https?://[^)\s]+)\)", rewritten):
            url_str = m.group(1)
            uploaded_url_map[Path(urlparse(url_str).path).name] = url_str

    notion_blocks = _build_notion_blocks(
        doc,
        include_bilingual=include_bilingual,
        uploaded_url_map=uploaded_url_map,
    )
    page_title = Path(task.file_name).stem or task.file_name
    headers = {
        "Authorization": f"Bearer {token}",
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
    }

    first_chunk = notion_blocks[:90]
    rest = notion_blocks[90:]

    with httpx.Client(timeout=45.0, follow_redirects=True) as client:
        resp = client.post(
            "https://api.notion.com/v1/pages",
            headers=headers,
            json={
                "parent": {"page_id": parent_id},
                "properties": {
                    "title": {
                        "title": [{"type": "text", "text": {"content": page_title[:200]}}]
                    }
                },
                "children": first_chunk,
            },
        )
        if resp.status_code >= 400:
            raise ValueError(f"Notion 页面创建失败 (HTTP {resp.status_code})：{resp.text[:260]}")
        created = resp.json()
        page_id = created.get("id")
        page_url = created.get("url")

        for i in range(0, len(rest), 90):
            chunk = rest[i : i + 90]
            app_resp = client.patch(
                f"https://api.notion.com/v1/blocks/{page_id}/children",
                headers=headers,
                json={"children": chunk},
            )
            if app_resp.status_code >= 400:
                raise ValueError(f"Notion 追加内容块失败 (HTTP {app_resp.status_code})：{app_resp.text[:220]}")

    return PublishResponse(
        target="notion",
        message=f"已发布至 Notion 页面：{page_title}",
        url=page_url,
        uploadedImages=uploaded_images,
    )


def publish_to_feishu(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    include_bilingual: bool = True,
) -> PublishResponse:
    webhook = (config.feishu_webhook_url or "").strip()
    if not webhook:
        raise ValueError("未配置飞书机器人 Webhook URL，请在「解析配置 → 知识库与笔记直连」填写。")

    title = Path(task.file_name).stem or task.file_name
    out_dir = Path(task.output_dir) if task.output_dir else None
    md = (
        build_bilingual_markdown(task, doc, out_dir, embed_images=False)
        if include_bilingual
        else doc.full_markdown
    )
    excerpt = md.strip()
    if len(excerpt) > 3600:
        excerpt = excerpt[:3600] + "\n\n...（完整内容请在 PrismDoc 本地查看或导出）"

    payload: dict[str, Any] = {
        "msg_type": "interactive",
        "card": {
            "header": {
                "title": {"tag": "plain_text", "content": f"PrismDoc 解析推送：{title}"},
                "template": "blue",
            },
            "elements": [
                {
                    "tag": "div",
                    "text": {
                        "tag": "lark_md",
                        "content": f"**源文件**：`{task.file_name}` · **页数**：{doc.page_count} 页 · **区块**：{len(doc.blocks)}",
                    },
                },
                {"tag": "hr"},
                {"tag": "markdown", "content": excerpt},
            ],
        },
    }

    secret = (config.feishu_webhook_secret or "").strip()
    if secret:
        ts = str(int(time.time()))
        string_to_sign = f"{ts}\n{secret}"
        hmac_code = hmac.new(string_to_sign.encode("utf-8"), digestmod=hashlib.sha256).digest()
        payload["timestamp"] = ts
        payload["sign"] = base64.b64encode(hmac_code).decode("utf-8")

    with httpx.Client(timeout=30.0, follow_redirects=True) as client:
        resp = client.post(webhook, json=payload)
        if resp.status_code >= 400:
            raise ValueError(f"飞书推送失败 (HTTP {resp.status_code})：{resp.text[:240]}")
        data = resp.json()
        if isinstance(data, dict) and data.get("code", 0) not in (0, None):
            raise ValueError(f"飞书接口返回错误：{data.get('msg') or data}")

    return PublishResponse(
        target="feishu",
        message=f"已推送文档卡片至飞书：{title}",
    )


def publish_document(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    target: PublishTarget,
    include_bilingual: bool = True,
    upload_images: bool = False,
) -> PublishResponse:
    if target == "obsidian":
        return publish_to_obsidian(
            task,
            doc,
            config,
            include_bilingual=include_bilingual,
            upload_images=upload_images,
        )
    if target == "notion":
        return publish_to_notion(
            task,
            doc,
            config,
            include_bilingual=include_bilingual,
            upload_images=upload_images,
        )
    return publish_to_feishu(
        task,
        doc,
        config,
        include_bilingual=include_bilingual,
    )
