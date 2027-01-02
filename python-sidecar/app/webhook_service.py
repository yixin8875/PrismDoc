from datetime import datetime, timezone
import hashlib
import hmac
import json
import time
from typing import Any
import httpx

from .exporters import build_rag_chunks
from .schemas import ParseConfig, ParsedDocument, TaskItem, WebhookTestResponse


def _sign_webhook_body(secret: str, timestamp: str, body_bytes: bytes) -> str:
    mac = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.".encode("utf-8") + body_bytes,
        hashlib.sha256,
    ).hexdigest()
    return f"sha256={mac}"


def _post_with_retry(
    url: str,
    payload: dict[str, Any],
    config: ParseConfig,
    max_attempts: int = 3,
) -> tuple[int, str]:
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    ts = str(int(time.time()))
    headers: dict[str, str] = {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "PrismDoc-Webhook/0.5",
        "X-PrismDoc-Event": str(payload.get("event", "document.parsed")),
        "X-PrismDoc-Timestamp": ts,
    }

    secret = (config.webhook_secret or "").strip()
    if secret:
        headers["X-PrismDoc-Signature"] = _sign_webhook_body(secret, ts, body_bytes)

    h_name = (config.webhook_header_name or "").strip()
    h_val = (config.webhook_header_value or "").strip()
    if h_name and h_val:
        headers[h_name] = h_val

    last_err = ""
    with httpx.Client(timeout=20.0, follow_redirects=True) as client:
        for attempt in range(1, max_attempts + 1):
            try:
                resp = client.post(url, content=body_bytes, headers=headers)
                if resp.status_code < 400:
                    return resp.status_code, resp.text[:200]
                last_err = f"HTTP {resp.status_code}: {resp.text[:200]}"
                if resp.status_code < 500:
                    return resp.status_code, last_err
            except Exception as exc:
                last_err = str(exc)
            if attempt < max_attempts:
                time.sleep(0.5 * attempt)

    raise ValueError(f"Webhook 推送失败：{last_err}")


def send_document_webhook(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
) -> int:
    """POST structured parsed Markdown & optional RAG chunks to external Dify/RAGFlow/n8n webhook."""
    url = (config.webhook_url or "").strip()
    if not url:
        raise ValueError("未配置 Webhook URL")

    payload: dict[str, Any] = {
        "event": "document.parsed",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "task": {
            "id": task.id,
            "fileName": task.file_name,
            "filePath": task.file_path,
            "pageCount": doc.page_count,
            "tier": task.tier,
            "durationMs": task.duration_ms,
        },
        "markdown": doc.full_markdown,
        "blockCount": len(doc.blocks),
    }
    if config.webhook_include_rag_chunks:
        payload["ragChunks"] = build_rag_chunks(task, doc)

    status_code, _ = _post_with_retry(url, payload, config)
    if status_code >= 400:
        raise ValueError(f"Webhook 返回 HTTP {status_code}")
    return status_code


def send_test_webhook(config: ParseConfig) -> WebhookTestResponse:
    url = (config.webhook_url or "").strip()
    if not url:
        raise ValueError("请先填写 Webhook URL 并保存配置")

    payload = {
        "event": "webhook.test",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source": "PrismDoc",
        "message": "PrismDoc Webhook 连通性测试成功",
    }
    status_code, detail = _post_with_retry(url, payload, config, max_attempts=1)
    ok = status_code < 400
    return WebhookTestResponse(
        ok=ok,
        statusCode=status_code,
        message=f"测试成功 (HTTP {status_code})" if ok else f"测试失败 ({detail})",
    )
