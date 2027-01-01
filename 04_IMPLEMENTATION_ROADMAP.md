# 04. 分阶段开发路线图（Implementation Roadmap）

请 Agent 严格按以下 5 个阶段推进，每完成一个阶段先自检再进入下一阶段。

---

## Phase 1: 项目脚手架与 Tauri-Python 通信打通
- [x] 初始化 Tauri 2 + React + TypeScript + Tailwind CSS 项目。
- [x] 在 `src-tauri/src/sidecar.rs` 实现空闲端口分配、Python 进程拉起、`/api/health` 轮询与退出清理。
- [x] 在 `python-sidecar/` 搭建 FastAPI 骨架，实现 `/api/health` 与 `/api/config`。
- [x] 复制 `templates/types.ts` 与 `templates/schemas.py` 到对应目录。
- **验收标准**：`npm run tauri dev` 启动后，前端顶栏显示绿灯及后端硬件设备信息；关闭窗口后 Python 进程自动退出。

## Phase 2: 三栏 UI 工作区与 Mock 数据闭环
- [x] 实现深浅色主题切换（Tailwind `dark` class + CSS 变量）。
- [x] 实现左栏（DropZone + Tauri 文件选择 + 任务列表）、中栏（画布 + 工具栏 + BBox Overlay）、右栏（渲染预览 / 源码 MD / 结构化 JSON Tab）以及右侧「解析配置」抽屉。
- [x] Python 侧先实现 `MockMinerUAdapter`：接收任意本地 PDF，用 `pypdfium2` 渲染真实页面图片，返回模拟的 `blocks[]` 与 SSE 进度流。
- **验收标准**：拖入本地 PDF 后，能看到进度条推进、真实 PDF 页面渲染、彩色 BBox 叠加以及右侧多格式预览。

## Phase 3: 双向视觉联动与富文本渲染完善
- [x] 实现中栏 BBox 与右栏 Block 的 Hover / Click 双向高亮与平滑滚动定位（跨页自动翻页）。
- [x] 接入 `react-markdown` + `remark-math` + `rehype-katex` + `rehype-raw`，确保 LaTeX 行内/块级公式与复杂 HTML 表格正确渲染。
- [x] 实现单块复制、全文 Markdown 复制、导出 `.md` / `.zip`（含提取图片）以及「在文件管理器中打开」。
- **验收标准**：点击画布公式框，右侧精准定位并高亮公式块；点击单块复制能拿到干净的 LaTeX/Markdown。

## Phase 4: 接入真实 MinerU 解析引擎
- [x] 在 `python-sidecar/app/mineru_adapter.py` 实现 `RealMinerUAdapter`，调用本地安装的 `mineru` CLI 或 Python API。
- [x] 将 MinerU 输出的 `middle.json` / `content_list.json` 映射转换为统一的 `ParsedDocument`（重点做好 `bbox` 坐标系归一化到 `0.0 ~ 1.0`）。
- [x] 支持配置抽屉中的 `tier`（Flash/Basic/Standard/Advanced）、`backend`（Local / Remote vLLM HTTP）与公式/表格开关透传。
- **验收标准**：拖入一篇含公式和表格的学术论文 PDF，真实解析并准确对齐所有 BBox 与渲染内容。

## Phase 5: 健壮性、错误处理与打包验证
- [x] 完善异常提示（模型未下载提示、显存不足降级提示、Sidecar 崩溃一键重启）。
- [x] 任务历史持久化（本地 SQLite 或 JSON 索引），重启应用后保留历史任务记录。
- [x] 运行 `npm run build` 与 `cargo check` 确保零 TypeScript / Rust 编译错误。
