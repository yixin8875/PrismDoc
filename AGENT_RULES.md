# MinerU Studio — AI Coding Agent Rules

## 1. 技术栈锁定
- **Desktop Shell**: Tauri v2 (Rust)
- **Frontend**: React 18/19 + TypeScript + Vite + Tailwind CSS + Lucide Icons + Zustand
- **Markdown / Math 渲染**: `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `rehype-raw`（用于 MinerU 输出的 HTML 表格）
- **Backend Sidecar**: Python 3.12 + FastAPI + Uvicorn + MinerU (`mineru>=4.0,<5`)

## 2. 架构红线
1. **禁止通过 HTTP 上传大文件二进制**：桌面端通过 Tauri `dialog` 或拖拽事件获取**本地文件绝对路径**，仅将路径字符串传给 Python Sidecar。
2. **坐标归一化规范**：Python 后端返回的所有版面检测框 `bbox` 必须统一归一化为 `[x1, y1, x2, y2]`（范围 `0.0 ~ 1.0`，相对于页面宽高），前端画布直接按百分比定位，严禁硬编码像素。
3. **非阻塞解析队列**：MinerU 解析属于 CPU/GPU 密集型任务，Python 侧必须使用独立后台 Worker 线程/进程执行，严禁阻塞 FastAPI 主事件循环；进度通过 SSE (`/api/tasks/{id}/events`) 实时推送。
4. **优雅退出**：Tauri 主窗口关闭时，Rust 侧必须终止 Python Sidecar 子进程，防止僵尸进程残留。
5. **主题系统**：使用 Tailwind `darkMode: 'class'`，所有颜色优先使用语义化 CSS 变量，确保深浅色模式对比度清晰。

## 3. 代码质量要求
- TypeScript 严格模式 (`strict: true`)，禁止滥用 `any`。
- 所有前后端接口字段必须与 `templates/types.ts` 和 `templates/schemas.py` 保持 100% 一致。
- 开发初期可先提供 Mock MinerU Adapter 跑通全链路 UI 与双向联动，但必须保留真实 `MinerUAdapter` 的清晰接口，并在 Phase 3 接入真实解析。

- **视觉还原基准**：所有页面布局、配色、BBox 语义色与交互状态请以 `docs/handoff/prototype/mineru_studio_ui.html` 为视觉参考基准。
