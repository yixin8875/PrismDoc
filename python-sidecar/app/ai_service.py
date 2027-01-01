from typing import Optional
import httpx

from .schemas import AiAction, AiProcessResponse, ParseConfig, ParsedDocument, TaskItem

MAX_CONTEXT_CHARS = 32000


def _prepare_context(markdown: str) -> tuple[str, bool]:
    text = markdown.strip()
    if len(text) <= MAX_CONTEXT_CHARS:
        return text, False
    head = text[: int(MAX_CONTEXT_CHARS * 0.72)]
    tail = text[-int(MAX_CONTEXT_CHARS * 0.24) :]
    combined = f"{head}\n\n... [中间部分内容过长已自动省略，共 {len(text)} 字符] ...\n\n{tail}"
    return combined, True


def build_ai_messages(
    action: AiAction,
    file_name: str,
    context_md: str,
    custom_prompt: Optional[str] = None,
    target_lang: Optional[str] = "zh",
) -> list[dict[str, str]]:
    system_base = (
        "你是 PrismDoc 内置的文档智能分析助手。请严格基于用户提供的已解析 Markdown 文档内容作答，"
        "保持结构清晰，正确保留数学公式的 LaTeX 语法（使用 $...$ 和 $$...$$）与 Markdown 表格。"
    )

    if action == "summarize":
        user_msg = (
            f"请为文档《{file_name}》撰写一份高质量的中文结构化精读总结，包含：\n"
            "1. **一句话核心结论**\n"
            "2. **核心观点 / 方法论拆解**（分点列出）\n"
            "3. **关键公式 / 数据表格 / 指标解读**（如文档中有）\n"
            "4. **适用场景或值得关注的要点**\n\n"
            f"--- 文档内容 ---\n{context_md}"
        )
    elif action == "translate":
        lang_label = "中文" if (target_lang or "zh").lower().startswith("zh") else "English"
        user_msg = (
            f"请将文档《{file_name}》的核心章节进行专业、准确的**{lang_label}翻译**。\n"
            "要求：完整保留 Markdown 标题层级、表格结构和 LaTeX 数学公式，不要遗漏关键术语。\n\n"
            f"--- 文档内容 ---\n{context_md}"
        )
    elif action == "extract_json":
        user_msg = (
            f"请从文档《{file_name}》中抽取核心结构化元数据与关键信息，输出一个合法的 JSON 代码块（```json ... ```），包含字段：\n"
            "- `title`: 文档标题\n"
            "- `doc_type`: 文档类型（论文/研报/笔记/合同/手册等）\n"
            "- `summary`: 200字以内摘要\n"
            "- `keywords`: 关键词数组\n"
            "- `key_entities`: 关键实体/概念/人物数组\n"
            "- `key_metrics`: 关键数值指标或实验结果数组（若无则空数组）\n\n"
            f"--- 文档内容 ---\n{context_md}"
        )
    else:
        question = (custom_prompt or "").strip() or "请总结这份文档的重点内容。"
        user_msg = (
            f"基于文档《{file_name}》的内容，请回答以下问题：\n{question}\n\n"
            f"--- 文档内容 ---\n{context_md}"
        )

    return [
        {"role": "system", "content": system_base},
        {"role": "user", "content": user_msg},
    ]


def run_ai_analysis(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    action: AiAction,
    prompt: Optional[str] = None,
    target_lang: Optional[str] = "zh",
) -> AiProcessResponse:
    base_url = (config.ai_base_url or "").strip().rstrip("/")
    if not base_url:
        raise ValueError("未配置 AI 模型 Base URL，请在「解析配置」中填写 OpenAI 兼容接口地址。")

    api_key = (config.ai_api_key or "").strip()
    is_local = any(h in base_url.lower() for h in ("127.0.0.1", "localhost", "0.0.0.0"))
    if not api_key and not is_local:
        raise ValueError("未配置 AI API Key：请在「解析配置 → AI 扩展」中填写 API Key（本地 Ollama/vLLM 无需填写）。")

    model = (config.ai_model or "gpt-4o-mini").strip()
    context_md, truncated = _prepare_context(doc.full_markdown)
    messages = build_ai_messages(
        action=action,
        file_name=task.file_name,
        context_md=context_md,
        custom_prompt=prompt,
        target_lang=target_lang,
    )

    endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    with httpx.Client(timeout=120.0, follow_redirects=True) as client:
        resp = client.post(
            endpoint,
            headers=headers,
            json={
                "model": model,
                "messages": messages,
                "temperature": 0.2 if action == "extract_json" else 0.4,
            },
        )
        if resp.status_code in (401, 403):
            raise ValueError(f"AI 接口鉴权失败 (HTTP {resp.status_code})，请检查 AI API Key 是否有效。")
        if resp.status_code >= 400:
            raise ValueError(f"AI 接口调用失败 (HTTP {resp.status_code})：{resp.text[:300]}")
        data = resp.json()

    choices = data.get("choices") or []
    if not choices:
        raise ValueError("AI 接口未返回有效内容")
    content = str((choices[0].get("message") or {}).get("content") or "").strip()
    return AiProcessResponse(
        action=action,
        model=model,
        content=content,
        truncated=truncated,
    )
