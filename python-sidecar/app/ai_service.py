import json
import re
from typing import Optional
import httpx

from .schemas import (
    AiAction,
    AiChatResponse,
    AiProcessResponse,
    ChatCitation,
    ChatMessage,
    CollectionChatResponse,
    CollectionCitation,
    ParseConfig,
    ParsedBlock,
    ParsedDocument,
    TaskItem,
)
from .semantic_service import hybrid_search
from .storage import TaskStorage

MAX_CONTEXT_CHARS = 32000
MAX_TRANSLATE_BATCH_BLOCKS = 10
MAX_TRANSLATE_BATCH_CHARS = 4500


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


def _resolve_ai_client_params(config: ParseConfig) -> tuple[str, dict[str, str], str]:
    base_url = (config.ai_base_url or "").strip().rstrip("/")
    if not base_url:
        raise ValueError("未配置 AI 模型 Base URL，请在「解析配置」中填写 OpenAI 兼容接口地址。")

    api_key = (config.ai_api_key or "").strip()
    is_local = any(h in base_url.lower() for h in ("127.0.0.1", "localhost", "0.0.0.0"))
    if not api_key and not is_local:
        raise ValueError("未配置 AI API Key：请在「解析配置 → AI 扩展」中填写 API Key（本地 Ollama/vLLM 无需填写）。")

    model = (config.ai_model or "gpt-4o-mini").strip()
    endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return endpoint, headers, model


def _call_chat_completion(
    endpoint: str,
    headers: dict[str, str],
    model: str,
    messages: list[dict[str, str]],
    temperature: float = 0.3,
) -> str:
    with httpx.Client(timeout=120.0, follow_redirects=True) as client:
        resp = client.post(
            endpoint,
            headers=headers,
            json={
                "model": model,
                "messages": messages,
                "temperature": temperature,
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
    return str((choices[0].get("message") or {}).get("content") or "").strip()


def run_ai_analysis(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    action: AiAction,
    prompt: Optional[str] = None,
    target_lang: Optional[str] = "zh",
) -> AiProcessResponse:
    endpoint, headers, model = _resolve_ai_client_params(config)
    context_md, truncated = _prepare_context(doc.full_markdown)
    messages = build_ai_messages(
        action=action,
        file_name=task.file_name,
        context_md=context_md,
        custom_prompt=prompt,
        target_lang=target_lang,
    )
    content = _call_chat_completion(
        endpoint=endpoint,
        headers=headers,
        model=model,
        messages=messages,
        temperature=0.2 if action == "extract_json" else 0.4,
    )
    return AiProcessResponse(
        action=action,
        model=model,
        content=content,
        truncated=truncated,
    )


def _is_translatable_block(block: ParsedBlock) -> bool:
    if block.type == "formula":
        return False
    stripped = block.content.strip()
    if not stripped:
        return False
    # Skip image-only figure blocks with no readable caption text
    if block.type == "figure":
        without_imgs = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", stripped).strip()
        if not without_imgs:
            return False
    return True


def _extract_json_mapping(raw_text: str) -> dict[str, str]:
    text = raw_text.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.DOTALL)
    if fenced:
        text = fenced.group(1)
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            text = text[start : end + 1]

    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("翻译模型返回格式非 JSON 对象")
    result: dict[str, str] = {}
    for k, v in parsed.items():
        if isinstance(v, str) and v.strip():
            result[str(k)] = v.strip()
    return result


def translate_document_blocks(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    target_lang: str = "zh",
    page_index: Optional[int] = None,
    block_ids: Optional[list[str]] = None,
    overwrite: bool = False,
) -> tuple[dict[str, str], int, int, int, str]:
    """Batch-translate parsed blocks while preserving block IDs for BBox sync."""
    endpoint, headers, model = _resolve_ai_client_params(config)
    id_filter = set(block_ids) if block_ids else None

    candidates: list[ParsedBlock] = []
    for blk in doc.blocks:
        if page_index is not None and blk.page_index != page_index:
            continue
        if id_filter is not None and blk.id not in id_filter:
            continue
        if not _is_translatable_block(blk):
            continue
        candidates.append(blk)

    if not candidates:
        return {}, 0, 0, 0, model

    to_translate: list[ParsedBlock] = []
    skipped = 0
    for blk in candidates:
        if blk.translated_content and not overwrite:
            skipped += 1
            continue
        to_translate.append(blk)

    if not to_translate:
        return {}, 0, skipped, len(candidates), model

    # Partition into safe batches
    batches: list[list[ParsedBlock]] = []
    cur_batch: list[ParsedBlock] = []
    cur_chars = 0
    for blk in to_translate:
        blen = len(blk.content)
        if cur_batch and (
            len(cur_batch) >= MAX_TRANSLATE_BATCH_BLOCKS
            or cur_chars + blen > MAX_TRANSLATE_BATCH_CHARS
        ):
            batches.append(cur_batch)
            cur_batch = []
            cur_chars = 0
        cur_batch.append(blk)
        cur_chars += blen
    if cur_batch:
        batches.append(cur_batch)

    lang_label = "简体中文" if target_lang.lower().startswith("zh") else "English"
    all_translations: dict[str, str] = {}

    for batch in batches:
        payload_map = {blk.id: blk.content for blk in batch}
        messages = [
            {
                "role": "system",
                "content": (
                    f"你是专业学术与技术文档翻译助手。请将输入 JSON 对象中每个区块的 Markdown 文本精准翻译为{lang_label}。\n"
                    "严格遵守：\n"
                    "1. 仅输出合法 JSON 对象，键名（block_id）必须与输入完全一致，值为对应的翻译结果字符串。\n"
                    "2. 完整保留 Markdown 标题前缀（#）、加粗、列表、表格结构以及所有 LaTeX 数学公式（$...$ / $$...$$）与图片语法。\n"
                    "3. 不要输出任何 JSON 以外的解释文字。"
                ),
            },
            {
                "role": "user",
                "content": (
                    f"文档：《{task.file_name}》\n"
                    f"请翻译以下区块并返回 JSON 对象：\n"
                    f"{json.dumps(payload_map, ensure_ascii=False, indent=2)}"
                ),
            },
        ]

        raw_out = _call_chat_completion(
            endpoint=endpoint,
            headers=headers,
            model=model,
            messages=messages,
            temperature=0.2,
        )
        mapping = _extract_json_mapping(raw_out)
        for blk in batch:
            if blk.id in mapping:
                all_translations[blk.id] = mapping[blk.id]

    return all_translations, len(all_translations), skipped, len(candidates), model


def _build_indexed_block_catalog(doc: ParsedDocument) -> tuple[str, bool]:
    """Format parsed blocks with explicit [P{page} · #{block_id}] anchors for citation grounding."""
    if not doc.blocks:
        return _prepare_context(doc.full_markdown)

    lines: list[str] = []
    total_chars = 0
    truncated = False
    for blk in doc.blocks:
        content = blk.content.strip()
        if not content:
            continue
        entry = f"[P{blk.page_index} · #{blk.id} | {blk.type}]\n{content}"
        if total_chars + len(entry) + 2 > MAX_CONTEXT_CHARS:
            truncated = True
            break
        lines.append(entry)
        total_chars += len(entry) + 2

    if truncated:
        lines.append(f"... [后续区块因上下文长度上限已截断，文档共 {len(doc.blocks)} 个区块] ...")
    return "\n\n".join(lines), truncated


def extract_citations_from_reply(reply: str, doc: ParsedDocument) -> list[ChatCitation]:
    """Resolve inline citation tags like [P3 · #b_012] or [#b_012] back to real ParsedBlocks."""
    if not doc.blocks:
        return []

    block_by_id = {b.id: b for b in doc.blocks}
    seen: set[str] = set()
    citations: list[ChatCitation] = []

    # Match [P3 · #b_12], [P3 #b_12], [#b_12], [P3 · b_12]
    pattern = re.compile(r"\[(?:P\d+\s*[·•,:\s-]*\s*)?#?([A-Za-z0-9_:-]+)\]")
    for match in pattern.finditer(reply):
        candidate_id = match.group(1)
        blk = block_by_id.get(candidate_id)
        if not blk or blk.id in seen:
            continue
        seen.add(blk.id)
        clean_snippet = re.sub(r"\s+", " ", blk.content).strip()
        if len(clean_snippet) > 90:
            clean_snippet = clean_snippet[:90] + "..."
        citations.append(
            ChatCitation(
                blockId=blk.id,
                pageIndex=blk.page_index,
                blockType=blk.type,
                snippet=clean_snippet,
            )
        )
    return citations


def run_ai_chat(
    task: TaskItem,
    doc: ParsedDocument,
    config: ParseConfig,
    history: list[ChatMessage],
) -> AiChatResponse:
    """Multi-turn Chat with PDF grounded in parsed block IDs for clickable BBox citations."""
    if not history:
        raise ValueError("对话消息不能为空")

    endpoint, headers, model = _resolve_ai_client_params(config)
    catalog, truncated = _build_indexed_block_catalog(doc)

    system_prompt = (
        f"你是 PrismDoc 的文档伴读助手，正在帮助用户深度阅读文档《{task.file_name}》（共 {doc.page_count} 页）。\n"
        "下面是按页码与区块编号组织的已解析文档原文，每个区块以 `[P页码 · #区块ID | 类型]` 开头。\n"
        "回答要求：\n"
        "1. 严格依据文档原文作答，若文档未提及请明确说明。\n"
        "2. 凡引用文档中的观点、数据、表格或公式时，请在对应句末使用 `[P页码 · #区块ID]` 格式标明出处（例如 `[P2 · #b_005]`），以便用户一键高亮原图红框。\n"
        "3. 数学公式请使用标准 LaTeX（$...$ 或 $$...$$），回答保持清晰、精炼。\n\n"
        f"--- 文档区块索引 ---\n{catalog}"
    )

    api_messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    for msg in history[-12:]:
        text = msg.content.strip()
        if text:
            api_messages.append({"role": msg.role, "content": text})

    reply = _call_chat_completion(
        endpoint=endpoint,
        headers=headers,
        model=model,
        messages=api_messages,
        temperature=0.3,
    )
    citations = extract_citations_from_reply(reply, doc)
    return AiChatResponse(
        model=model,
        reply=reply,
        citations=citations,
        truncated=truncated,
    )


def run_collection_chat(
    items: list[tuple[TaskItem, ParsedDocument]],
    storage: TaskStorage,
    config: ParseConfig,
    history: list[ChatMessage],
) -> CollectionChatResponse:
    """Multi-document comparative Chat with Collection grounded in [D{i} · P{page} · #{block_id}] citations."""
    if not items:
        raise ValueError("请至少选择 1 篇已解析完成的文档")
    if not history:
        raise ValueError("对话消息不能为空")

    endpoint, headers, model = _resolve_ai_client_params(config)
    last_user_q = next(
        (m.content.strip() for m in reversed(history) if m.role == "user" and m.content.strip()),
        "",
    )
    task_ids = [t.id for t, _ in items]

    # Use hybrid search to prioritize the most relevant blocks across selected docs
    relevant_keys: set[tuple[str, str]] = set()
    if last_user_q:
        try:
            hits = hybrid_search(
                storage=storage,
                query=last_user_q,
                config=config,
                limit=28,
                mode="hybrid",
                task_ids=task_ids,
            )
            relevant_keys = {(h.task_id, h.block_id) for h in hits}
        except Exception:
            relevant_keys = set()

    doc_meta_lines: list[str] = []
    catalog_parts: list[str] = []
    doc_ref_map: dict[str, tuple[TaskItem, ParsedDocument, dict[str, ParsedBlock]]] = {}
    per_doc_budget = max(3500, MAX_CONTEXT_CHARS // max(1, len(items)))
    truncated = False

    for idx, (task, doc) in enumerate(items, start=1):
        ref = f"D{idx}"
        doc_meta_lines.append(f"- `{ref}`: 《{task.file_name}》（{doc.page_count} 页，{len(doc.blocks)} 个区块）")
        by_id = {b.id: b for b in doc.blocks}
        doc_ref_map[ref] = (task, doc, by_id)

        # Prioritize relevant blocks first, then fill with leading/title blocks in reading order
        chosen: list[ParsedBlock] = []
        seen_ids: set[str] = set()
        used_chars = 0

        ordered_candidates = [
            b for b in doc.blocks if (task.id, b.id) in relevant_keys
        ] + [
            b for b in doc.blocks if b.type == "title" and (task.id, b.id) not in relevant_keys
        ] + [
            b for b in doc.blocks if (task.id, b.id) not in relevant_keys and b.type != "title"
        ]

        for blk in ordered_candidates:
            if blk.id in seen_ids or not blk.content.strip():
                continue
            entry = f"[{ref} · P{blk.page_index} · #{blk.id} | {blk.type}]\n{blk.content.strip()}"
            if used_chars + len(entry) + 2 > per_doc_budget:
                truncated = True
                continue
            seen_ids.add(blk.id)
            chosen.append(blk)
            used_chars += len(entry) + 2

        chosen.sort(key=lambda b: (b.page_index, b.bbox[1]))
        section_lines = [f"### 文档 {ref}：《{task.file_name}》"]
        for blk in chosen:
            section_lines.append(
                f"[{ref} · P{blk.page_index} · #{blk.id} | {blk.type}]\n{blk.content.strip()}"
            )
        catalog_parts.append("\n\n".join(section_lines))

    system_prompt = (
        "你是 PrismDoc 的多文档对比研究助手。用户同时选中了以下多篇已解析文档：\n"
        + "\n".join(doc_meta_lines)
        + "\n\n回答要求：\n"
        "1. 结合多篇文档原文进行横向对比、归纳或问答，明确指出每篇文档的异同点与数据来源。\n"
        "2. 凡引用某篇文档的观点、数据、公式或表格，请在句末使用 `[D文档序号 · P页码 · #区块ID]` 格式标明出处（例如 `[D1 · P3 · #b_012]`），以便用户跨文档一键高亮原图红框。\n"
        "3. 善用 Markdown 对比表格与 LaTeX 公式（$...$ / $$...$$），内容严谨精炼。\n\n"
        "--- 多文档区块索引 ---\n"
        + "\n\n".join(catalog_parts)
    )

    api_messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    for msg in history[-12:]:
        text = msg.content.strip()
        if text:
            api_messages.append({"role": msg.role, "content": text})

    reply = _call_chat_completion(
        endpoint=endpoint,
        headers=headers,
        model=model,
        messages=api_messages,
        temperature=0.3,
    )

    # Extract cross-document citations like [D1 · P3 · #b_012]
    citations: list[CollectionCitation] = []
    seen_cite: set[tuple[str, str]] = set()
    cite_pat = re.compile(r"\[(D\d+)\s*[·•,:\s-]*\s*(?:P\d+\s*[·•,:\s-]*\s*)?#?([A-Za-z0-9_:-]+)\]")
    for match in cite_pat.finditer(reply):
        ref = match.group(1)
        bid = match.group(2)
        entry = doc_ref_map.get(ref)
        if not entry:
            continue
        task, _, by_id = entry
        blk = by_id.get(bid)
        if not blk or (task.id, blk.id) in seen_cite:
            continue
        seen_cite.add((task.id, blk.id))
        snippet = re.sub(r"\s+", " ", blk.content).strip()
        if len(snippet) > 90:
            snippet = snippet[:90] + "..."
        citations.append(
            CollectionCitation(
                docRef=ref,
                taskId=task.id,
                fileName=task.file_name,
                blockId=blk.id,
                pageIndex=blk.page_index,
                blockType=blk.type,
                snippet=snippet,
            )
        )

    return CollectionChatResponse(
        model=model,
        reply=reply,
        citations=citations,
        truncated=truncated,
    )
