# MinerU Studio — AI Agent 开发交付包 (v2)

本交付包用于指导 AI 编程 Agent（Cursor / Trae / Claude Code / Windsurf 等）基于 **Tauri 2 + React + TypeScript + Tailwind CSS + Python (FastAPI + MinerU)** 落地 **MinerU Studio** 桌面端应用。

## 包内文件说明

| 文件 | 用途 |
| :--- | :--- |
| `prototype/mineru_studio_ui.html` | **高保真交互式 UI 原型**（可直接用浏览器打开预览，供 Agent 1:1 还原视觉、颜色与交互逻辑） |
| `AGENT_RULES.md` | 可直接复制为 `.cursorrules` / `CLAUDE.md` / 项目级 Agent 规则，约束代码风格与架构红线 |
| `01_PRD_AND_UI_SPEC.md` | 完整 UI/UX 规范、设计 Token、三栏布局、双向视觉联动与配置抽屉交互说明 |
| `02_ARCHITECTURE_TAURI2_PYTHON.md` | Tauri 2 + React + Python Sidecar 进程架构、生命周期管理与目录结构 |
| `03_API_AND_IPC_CONTRACT.md` | Tauri IPC 命令与 Python FastAPI REST/SSE 接口契约 |
| `04_IMPLEMENTATION_ROADMAP.md` | 分阶段开发里程碑（Phase 1–5）与验收标准 |
| `templates/types.ts` | 前端 TypeScript 核心数据结构定义（可直接放入 `src/types/`） |
| `templates/schemas.py` | 后端 Pydantic v2 数据模型定义（可直接放入 `python-sidecar/app/schemas.py`） |

## 推荐给 Agent 的启动 Prompt

将本目录解压到项目根目录下的 `docs/handoff/`，然后对 Agent 发送：

> 请先阅读 `docs/handoff/AGENT_RULES.md`、`docs/handoff/01_PRD_AND_UI_SPEC.md`、`docs/handoff/02_ARCHITECTURE_TAURI2_PYTHON.md`，并参考 `docs/handoff/prototype/mineru_studio_ui.html` 的视觉布局与交互细节，严格按照 `docs/handoff/04_IMPLEMENTATION_ROADMAP.md` 从 Phase 1 开始逐步搭建 MinerU Studio。每个 Phase 完成后运行构建/类型检查并汇报验收结果，不要跳过步骤。
