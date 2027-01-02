<div align="center">
  <a href="https://yixin8875.github.io/PrismDoc/">
    <img src="docs/assets/logo.svg" alt="PrismDoc Logo" width="88" height="88" />
  </a>

  <h1>PrismDoc</h1>

  <p>
    <strong>面向科研、知识库与开发者的本地 + 云端 AI 文档版面解析桌面工作台</strong><br/>
    Local &amp; Cloud AI Document Layout Parser Workbench — Built with Tauri 2, React, FastAPI &amp; MinerU 4.5
  </p>

  <p>
    <a href="https://github.com/yixin8875/PrismDoc/releases/latest">
      <img src="https://img.shields.io/github/v/release/yixin8875/PrismDoc?style=flat-square&color=111317&labelColor=22252C" alt="Latest Release" />
    </a>
    <a href="https://yixin8875.github.io/PrismDoc/">
      <img src="https://img.shields.io/badge/Website-PrismDoc_Docs-111317?style=flat-square&logo=githubpages&logoColor=white" alt="Official Website" />
    </a>
    <a href="https://github.com/yixin8875/PrismDoc/actions/workflows/release.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/yixin8875/PrismDoc/release.yml?style=flat-square&label=Build&color=10b981" alt="Release CI" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-334155?style=flat-square" alt="Platform" />
    <img src="https://img.shields.io/badge/Engine-MinerU%204.5%20%2B%20Cloud%20API-0ea5e9?style=flat-square" alt="Engine" />
  </p>

  <p>
    <a href="https://yixin8875.github.io/PrismDoc/"><strong>访问官网</strong></a> &nbsp;·&nbsp;
    <a href="https://github.com/yixin8875/PrismDoc/releases/latest"><strong>下载安装包</strong></a> &nbsp;·&nbsp;
    <a href="#核心能力">核心能力</a> &nbsp;·&nbsp;
    <a href="#mcp-server-集成">MCP 集成</a> &nbsp;·&nbsp;
    <a href="#本地开发指南">本地开发</a>
  </p>
</div>

---

## 简介

**PrismDoc** 是一款高颜值、轻量级、开箱即用的跨平台桌面文档解析工作台（基于 **Tauri 2 + React 18 + TypeScript + Python FastAPI Sidecar**）。它把 **本地 MinerU 4.5 GPU 推理** 与 **远程 MinerU Cloud API v4** 无缝融合到一套极简三栏交互界面中，帮助你把复杂 PDF、学术论文、扫描件、财报与图表，高精度还原为结构化 Markdown、LaTeX 公式、HTML 表格与 RAG 知识库切片。

---

## 快速安装

前往 [**GitHub Releases**](https://github.com/yixin8875/PrismDoc/releases/latest) 直接下载对应平台签名安装包：

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `PrismDoc_*_x64-setup.exe` | NSIS 一键安装，支持应用内静默检测与在线热更新 |
| **macOS (Apple Silicon)** | `PrismDoc_*_aarch64.dmg` | 原生 ARM64 构建，支持应用内签名在线更新 |
| **macOS (Intel x64)** | `PrismDoc_*_x64.dmg` | 原生 Intel 构建，支持应用内签名在线更新 |
| **Linux (x64)** | `PrismDoc_*_amd64.AppImage` / `.deb` | 支持 Debian/Ubuntu 及通用 Linux 发行版，支持自动更新 |

> **零配置首次启动引导（uv Bootstrapper）**：全新电脑安装打开后，若未检测到本地 Python 环境，PrismDoc 将自动弹出**运行环境向导**，内置一键下载独立 `uv`、创建隔离 Python 3.12 环境（`~/.prismdoc/.venv`）并安装 Sidecar 核心依赖（支持清华 PyPI 镜像加速，约 30 秒即可启用云端模式，也可一键勾选安装本地 `mineru` 引擎）。

---

## 核心能力

### 1. 本地 + 云端双引擎，突破 200 页单次限制
- **本地 MinerU 4.5 GPU 推理**：原生支持 Windows ONNX DirectML / llama.cpp Vulkan、CUDA、Apple MPS 及 CPU 回退；内置**应用内模型管理器**（支持 ModelScope / HuggingFace 一键下载与校验，告别命令行）。
- **远程 MinerU Cloud API v4 & 自建 API**：针对官方 API 单次 200 页上限，内置**无损 ≤200 页自动拆片**、**1–4x 并发上传轮询**与**分片级断点续传**（`chunks_state.json`），重试自动跳过已完成分片，不浪费 API 额度，最终自动合并全局页码与图片资源。
- **智能引擎路由**：可配置页数阈值规则（如 `≤30` 页走本地 GPU 免费解析，超长文档自动路由至云端并发加速）。
- **可控队列**：支持随时一键取消任务、按指定页码范围（如 `1-10, 15`）先试跑再全量解析。

### 2. 三栏高精度检视与 Block 级双语对照
- **双向 BBox 精准联动**：所有解析区块统一采用归一化 `[0.0, 1.0]` 坐标，覆盖 `Title`、`Text`、`Formula`、`Table`、`Figure` 五类语义色框；悬浮或点击原图任意红框，右栏自动平滑滚动定位，反之亦然（支持跨页自动跳转）。
- **Block 级双语对照翻译（保留 BBox 同步）**：接入任意 OpenAI 兼容接口（OpenAI / DeepSeek / Qwen / 本地 Ollama / vLLM），在渲染预览中一键开启「双语对照」，支持**按当前页**、**单块**或**全文**批量翻译，自动跳过公式块并持久化至 SQLite，译文与原图红框保持 100% 精准联动。
- **长文档极致精读与局部精修**：
  - 中栏画布内置可折叠**章节大纲目录树（TOC）**与轻量 **页面缩略图导览**，百页电子书与研报秒级定位；
  - 支持在原图上直接**鼠标框选局部重识（Region Re-OCR）**，单独对复杂公式、跨页表格或段落调用多模态视觉模型（或离线本地 MinerU）高精度替换；
  - 右栏接入 `@tanstack/react-virtual` 虚拟滚动；支持**双击在线微调任意 Block**（`Ctrl+Enter` 写回 SQLite 与磁盘）、`Ctrl+F` 文档内搜索定位原图 BBox、以及跨历史文档全文检索。

### 3. 面向 RAG 知识库与自动化工作流
- **全格式导出**：
  - 标准 Markdown (`.md`)、结构化 JSON (`.json`) 与 **原生可编辑 Word 文档 (`.docx`)**（自动转换插图、原生表格与双语段落）
  - **单文件自包含 Markdown**（图片 Base64 内联）、**双语对照 Markdown (`.md`)** 与 **可打印自包含双语网页 (`.html`)**
  - **RAG 语义切片 (`.jsonl`)**：按标题层级自动切分并附带 `section_path`、页码与 BBox 坐标，直连 Dify / RAGFlow / 向量库
  - **ZIP 资源包** 与 **多选批量导出**
- **笔记软件直推与图床（Obsidian / Notion / 飞书 / S3·R2·OSS）**：一键写入本地 Obsidian Vault（含 YAML Frontmatter 与图片资源）、创建 Notion 页面或推送飞书群机器人卡片，支持配置 S3 / Cloudflare R2 / 阿里云 OSS 图床自动上传插图。
- **目录监听（Watch Folder）**：指定本地文件夹，新拖入的 PDF/图片自动入队解析并归档。
- **多轮 Chat with PDF（原图 BBox 精准溯源）**：兼容 OpenAI / DeepSeek / Ollama 的多轮伴读对话，AI 回答自动标注 `[P页码 · #区块ID]` 引用胶囊，悬浮或点击直接高亮原图 PDF 对应红框。

### 4. MCP Server 集成
PrismDoc 内置零依赖本地 `stdio` **MCP Server**（[`python-sidecar/mcp_server.py`](python-sidecar/mcp_server.py)），可直接让 **Claude Desktop / Cursor / 本地 AI Agent** 检索和读取你已解析的全部文档：

| MCP 工具名 | 功能 |
| --- | --- |
| `prismdoc_list_documents` | 列出 PrismDoc 本地库中所有已解析文档及状态 |
| `prismdoc_search` | 跨文档全文关键词检索，返回命中页码、区块类型与上下文片段 |
| `prismdoc_semantic_search` | 基于本地 SQLite 向量索引的混合语义检索（支持跨语种自然语言召回） |
| `prismdoc_read_document` | 读取指定文档全文或按页码区间截取 Markdown |
| `prismdoc_get_rag_chunks` | 获取按标题层级切分好的结构化 RAG 切片数组 |

在 PrismDoc 客户端内打开 **设置 → 本地 MCP Server**，点击「复制配置」即可一键粘贴到你的 Agent 客户端。

---

## 系统架构

```mermaid
flowchart LR
  UI["React 18 + TS + Tailwind\n三栏交互工作台 / 双语对照 / AI 洞察"]
  TAURI["Tauri 2 (Rust)\n生命周期管理 · uv 环境引导 · Ed25519 自动更新"]
  API["Python FastAPI Sidecar\n非阻塞队列 · SSE 进度流 · SQLite 持久化"]
  LOCAL["本地 MinerU 4.5\nDirectML / Vulkan / CUDA / MPS"]
  CLOUD["远程 MinerU API v4\n≤200页并发分片 · 断点续传"]
  MCP["stdio MCP Server\nClaude / Cursor / Agents"]

  UI <-->|Tauri IPC & Local HTTP/SSE| TAURI
  TAURI -->|Spawn & Health Check| API
  UI <-->|REST + SSE| API
  API --> LOCAL
  API --> CLOUD
  MCP -->|Read SQLite Index| API
```

---

## 本地开发指南

### 环境要求
- **Node.js** `>= 20`
- **Rust** `stable`（用于 Tauri 2 桌面壳）
- **uv**（推荐）或 **Python 3.12**

### 启动步骤

```powershell
# 1. 克隆仓库并安装前端依赖
git clone https://github.com/yixin8875/PrismDoc.git
cd PrismDoc
npm install

# 2. 创建 Python 3.12 虚拟环境并安装 Sidecar 依赖
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -r python-sidecar\requirements.txt

# 3. （可选）安装本地 MinerU 4.5 引擎并下载模型（亦可在应用内一键下载）
uv pip install --python .venv\Scripts\python.exe -U mineru
.venv\Scripts\mineru-kit.exe models download --tier standard --source modelscope

# 4. 启动桌面端开发预览
npm run tauri dev
```

### 运行测试与类型校验

```powershell
# 前端严格 TypeScript 校验与生产打包
npm run build

# Python 后端单元测试（19 项核心用例）
.\.venv\Scripts\python.exe -m unittest discover -s python-sidecar\tests -v

# Rust 编译校验
cargo check --manifest-path src-tauri/Cargo.toml
```

---

## 自动化签名发布（CI/CD）

本项目已配置完整的双端签名发版流水线（[`.github/workflows/release.yml`](.github/workflows/release.yml)）与 GitHub Pages 官网自动部署（[`.github/workflows/pages.yml`](.github/workflows/pages.yml)）：

1. 在仓库 **Settings → Secrets and variables → Actions** 中配置 `TAURI_SIGNING_PRIVATE_KEY`（Ed25519 私钥，公钥已写入 [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json)）；
2. 同步更新 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src/services/updater.ts` 中的版本号；
3. 推送版本标签即可自动完成 Windows + macOS 签名打包并生成 `latest.json`：

```bash
git tag -a v0.2.1 -m "Release PrismDoc v0.2.1"
git push origin v0.2.1
```

---

<div align="center">
  <sub>Built with precision for researchers, engineers, and knowledge workers.</sub>
</div>
