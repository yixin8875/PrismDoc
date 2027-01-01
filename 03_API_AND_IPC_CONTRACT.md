# 03. Tauri IPC 与 Python Sidecar API 契约

## 1. Tauri IPC Commands (Rust -> Frontend)

| Command | 参数 | 返回值 | 说明 |
| :--- | :--- | :--- | :--- |
| `get_sidecar_info` | 无 | `{ baseUrl: string, status: 'starting' \| 'ready' \| 'error', message?: string }` | 获取本地 Python 服务地址与状态 |
| `pick_documents` | 无 | `string[]` | 打开系统文件选择框（过滤 pdf/png/jpg/docx/pptx），返回绝对路径列表 |
| `pick_directory` | 无 | `string \| null` | 打开系统目录选择框（用于配置输出/模型目录） |
| `open_in_file_manager` | `{ path: string }` | `void` | 在 Finder / Explorer 中打开指定文件或输出目录 |
| `restart_sidecar` | 无 | `{ baseUrl: string, status: string }` | 手动重启 Python Sidecar |

---

## 2. Python FastAPI REST & SSE Endpoints

Base URL: `http://127.0.0.1:{PORT}/api`

### 2.1 健康检查与环境信息
- **`GET /api/health`**
  - 返回：
    ```json
    {
      "status": "ok",
      "mineru_version": "4.x.x",
      "device": "cuda",
      "device_name": "NVIDIA RTX 4070",
      "mode": "real"
    }
    ```

### 2.2 任务管理
- **`POST /api/tasks`**
  - 请求体：
    ```json
    {
      "file_paths": ["/abs/path/to/paper.pdf"],
      "config_override": {
        "tier": "standard"
      }
    }
    ```
  - 返回：`TaskItem[]`（刚创建的任务列表，状态为 `queued`）。

- **`GET /api/tasks`**
  - 返回：`TaskItem[]`（按创建时间倒序）。

- **`DELETE /api/tasks/{task_id}`**
  - 删除任务记录并清理临时渲染缓存。

- **`POST /api/tasks/{task_id}/retry`**
  - 重新将失败任务加入解析队列。

### 2.3 实时进度推送（SSE）
- **`GET /api/tasks/{task_id}/events`**
  - `Content-Type: text/event-stream`
  - 事件格式：
    ```text
    data: {"task_id": "t_123", "status": "processing", "stage": "layout", "progress": 45, "message": "正在进行版面分析 (3/8页)"}
    ```
  - 当 `status` 变为 `completed` 或 `failed` 时，服务端推送最后一条事件并关闭流。

### 2.4 页面图片与解析结果
- **`GET /api/tasks/{task_id}/pages/{page_index}/image`**
  - `page_index` 从 `1` 开始。
  - 返回 `image/png`（由 `pypdfium2` 按 150–200 DPI 渲染并缓存到本地目录）。

- **`GET /api/tasks/{task_id}/result`**
  - 返回 `ParsedDocument`（包含 `pages_count`, `full_markdown`, `blocks[]`, `raw_json`）。
  - **关键要求**：每个 `block` 必须包含 `id`, `page_index` (1-based), `type` (`title|text|formula|table|figure`), `bbox` (`[x1, y1, x2, y2]` 归一化到 `0.0 ~ 1.0`), `content` (Markdown/LaTeX/HTML 片段)。

### 2.5 配置管理
- **`GET /api/config`** -> 返回 `ParseConfig`
- **`PUT /api/config`** -> 更新并持久化到用户数据目录的 `config.json`
