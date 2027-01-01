# 02. 系统架构设计 — Tauri 2 + React + Python

## 1. 进程拓扑图

```text
+-------------------------------------------------------------------+
|  Tauri 2 Desktop App (Rust Core)                                  |
|  - 窗口管理 / 原生文件选择器 / 拖拽路径捕获 / 系统目录打开        |
|  - Sidecar 进程管理器 (启动、动态端口分配、健康检查、退出清理)    |
+------------------------+-----------------------+------------------+
                         | Tauri IPC             | Spawn & Lifecycle
                         v                       v
+----------------------------------+   +----------------------------+
|  React + Tailwind Frontend       |   |  Python FastAPI Sidecar    |
|  - Zustand 全局状态              |   |  - 127.0.0.1:{PORT}        |
|  - 三栏工作区 + BBox 双向联动    |-->|  - 任务队列 (SQLite/内存)  |
|  - EventSource (SSE) 接收进度    |   |  - pypdfium2 页面渲染      |
+----------------------------------+   |  - MinerU 解析引擎适配器   |
                                       +----------------------------+
```

## 2. 推荐项目目录结构

```text
mineru-studio/
├── docs/handoff/                 # 本交付包文档
├── src/                          # React + TypeScript 前端
│   ├── components/
│   │   ├── layout/               # TopBar, SplitWorkspace
│   │   ├── sidebar/              # DropZone, TaskList, TaskCard
│   │   ├── canvas/               # PageCanvas, BBoxOverlay, CanvasToolbar
│   │   ├── preview/              # PreviewPane, BlockRenderer, CodeView, JsonView
│   │   └── settings/             # SettingsDrawer
│   ├── store/                    # useAppStore.ts (Zustand)
│   ├── services/                 # api.ts (FastAPI client), tauri.ts (IPC)
│   ├── types/                    # types.ts (复制自 templates/types.ts)
│   ├── App.tsx
│   └── main.tsx
├── src-tauri/                    # Tauri 2 Rust 后端
│   ├── src/
│   │   ├── main.rs
│   │   ├── lib.rs
│   │   ├── sidecar.rs            # Python 进程拉起、端口探测、退出 kill
│   │   └── commands.rs           # Tauri IPC 命令
│   ├── Cargo.toml
│   └── tauri.conf.json
├── python-sidecar/               # Python FastAPI + MinerU 服务
│   ├── app/
│   │   ├── main.py               # FastAPI 入口、CORS、生命周期
│   │   ├── schemas.py            # Pydantic 模型 (复制自 templates/schemas.py)
│   │   ├── config.py             # 配置持久化 (config.json)
│   │   ├── queue_manager.py      # 异步任务队列 + SSE 事件广播
│   │   ├── pdf_renderer.py       # pypdfium2 将 PDF 页渲染为 PNG 缓存
│   │   └── mineru_adapter.py     # MinerU 调用封装 (含 Mock 与 Real 两种模式)
│   ├── requirements.txt
│   └── run_server.py             # 接收 --port 参数启动 uvicorn
├── package.json
├── tailwind.config.ts
└── tsconfig.json
```

## 3. Python Sidecar 启动与管理策略

### 开发模式（Dev）
- Rust `sidecar.rs` 检测环境变量 `MINERU_DEV_SERVER_URL`（如 `http://127.0.0.1:8765`）；若存在则直接复用开发者手动启动的 Python 进程，方便热重载调试。
- 若未设置，则自动寻找本地 `.venv/bin/python`（Windows 为 `.venv\Scripts\python.exe`）启动 `python-sidecar/run_server.py --port <free_port>`。

### 生产模式（Release）
- 支持两种打包策略（推荐初期先走方案 A，稳定后可选方案 B）：
  - **方案 A（推荐，体积极小）**：应用首次启动时检测或引导配置本地 Python/uv 环境，或通过内置脚本自动创建独立虚拟环境。
  - **方案 B（全内置）**：使用 PyInstaller / Nuitka 将 `python-sidecar` 打包为独立可执行文件，通过 Tauri `externalBin` 随应用分发（注意模型文件仍需放用户数据目录，不要打进安装包）。

### 端口与退出安全
- Rust 侧使用 `TcpListener::bind("127.0.0.1:0")` 申请一个空闲端口，传给 Python `--port`。
- 前端启动时调用 Tauri Command `get_sidecar_info()` 获取 `{ baseUrl, status }`。
- 在 Tauri `RunEvent::Exit` / `WindowEvent::Destroyed` 中强制 `child.kill()`，确保不留后台残留。
