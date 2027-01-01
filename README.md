# PrismDoc

**Local & Cloud AI Document Layout Parser Desktop App** built with **Tauri 2 + React + TypeScript + Tailwind CSS + Python FastAPI + MinerU 4.5**.

## Key Features

- **Dual-Engine Parsing (Local GPU + Remote Cloud API)**
  - **Local MinerU 4.5**: Out-of-the-box DirectML / Vulkan GPU acceleration (or CPU fallback) with in-app Model Manager (`ModelScope` / `HuggingFace`).
  - **Remote MinerU Cloud API v4 (`mineru.net`) & Self-Hosted API**: Automatic lossless **≤200-page PDF chunking**, 1–4x concurrent upload/polling, **checkpoint resume** (`chunks_state.json`) to avoid wasting quota on retries, and seamless global page/image merging.
  - **Smart Engine Routing**: Short documents run locally for free; long documents above your page threshold automatically route to the remote MinerU API.
- **Interactive Three-Pane Inspection Workbench**
  - Normalized `[0.0, 1.0]` bounding-box overlay with 5 semantic categories (Title, Text, Formula, Table, Figure) and **bidirectional hover/click sync** (auto cross-page navigation).
  - Virtualized preview for 400+ page documents, inline block editing (`Ctrl+Enter` saves back to SQLite & disk), `Ctrl+F` in-document search, and cross-document full-text search.
  - KaTeX LaTeX formula rendering + raw HTML table rendering.
- **Knowledge Base / RAG & Workflow Automation**
  - Export to Markdown (`.md`), **Self-Contained Base64 Markdown** (Obsidian/Notion ready), **Heading-Aware RAG Chunks (`.jsonl`)** with page & BBox metadata, structured JSON, ZIP with images, and **Batch Multi-Select Export**.
  - **Watch Folder** auto-ingestion for newly dropped PDFs/images.
- **AI Insights & Local MCP Server**
  - Built-in **AI Insights** tab compatible with any OpenAI-format endpoint (OpenAI, DeepSeek, Ollama, vLLM) for structured summary, translation, JSON extraction, and Q&A.
  - Built-in stdio **MCP Server** (`python-sidecar/mcp_server.py`) exposing `prismdoc_list_documents`, `prismdoc_search`, `prismdoc_read_document`, and `prismdoc_get_rag_chunks` to Claude Desktop / Cursor / AI Agents.
- **Auto-Updates & Signed Releases**
  - Integrated Tauri v2 Updater (`tauri-plugin-updater`) checking GitHub Releases `latest.json`, with GitHub Actions CI (`.github/workflows/release.yml`).

## Quick Start (Development)

```powershell
# 1. Install frontend dependencies
npm install

# 2. Setup Python 3.12 virtual environment & install MinerU 4.x
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r python-sidecar\requirements.txt

# 3. Download local MinerU 4.5 models (or use the in-app Model Manager)
.venv\Scripts\mineru-kit.exe models download --tier standard --source modelscope

# 4. Launch desktop app
npm run tauri dev
```

## Building & Publishing Auto-Update Releases

1. Set repository secrets on GitHub (`Settings -> Secrets and variables -> Actions`):
   - `TAURI_SIGNING_PRIVATE_KEY`: contents of your local Tauri Ed25519 private key (`~/.tauri/prismdoc.key`)
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: key password (leave empty if generated without password)
2. Bump `"version"` in `src-tauri/tauri.conf.json`, `package.json`, `src-tauri/Cargo.toml`, and `src/services/updater.ts`, then tag and push:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
   GitHub Actions builds signed Windows/macOS installers and publishes `latest.json` automatically.
