(() => {
  const REPO = 'yixin8875/PrismDoc';
  const FALLBACK_VERSION = 'v1.0.0';

  const I18N = {
    zh: {
      navFeatures: '核心能力',
      navMcp: 'MCP & RAG',
      navDownload: '下载安装',
      pillText: 'v1.0.0 正式版发布 · 支持 Win / macOS / Linux 全平台与诊断中心',
      heroTitle: '将复杂 PDF 还原为精准、可交互的结构化知识',
      heroSub:
        'PrismDoc 是基于 Tauri 2 与 MinerU 4.5 打造的跨平台桌面文档解析工作台。融合本地 GPU 推理与远程 ≤200 页自动并发分片、双向 BBox 联动、局部框选重识、本地混合语义检索、多文档对比伴读、Word/RAG 导出、Webhook 回调与本地 MCP Server。',
      dlWin: '下载 Windows 安装包',
      dlMac: '下载 macOS (Apple Silicon)',
      dlMacIntel: 'macOS (Intel)',
      dlLinux: 'Linux (AppImage)',
      viewGh: 'GitHub 仓库',
      heroMeta1: '支持 Windows x64 · macOS (ARM64/Intel) · Linux',
      heroMeta2: '首次启动 uv 自动引导，无需手动配 Python',
      heroMeta3: 'Ed25519 签名在线自动更新',
      demoHint: '点击或悬浮下方 PDF 红框，体验与右侧区块的双向联动',
      tabRendered: '渲染预览',
      tabMd: '源码 MD',
      tabRag: 'RAG JSONL',
      bilingualBtn: '双语对照',
      featEyebrow: 'Capabilities',
      featTitle: '为重度文档解析与知识库工作流而生',
      featSub: '告别命令行黑框与杂乱脚本，从百页学术论文到企业扫描件，一站式完成解析、核对、双语阅读与知识库入库。',
      c1Title: '本地 GPU + 云端双引擎与自动拆片',
      c1Desc: '本地直连 MinerU 4.5 DirectML / Vulkan / CUDA / MPS 推理；远程对接 MinerU API v4，自动突破单次 200 页限制，支持 1–4x 并发分片与断点续传。',
      c2Title: '双向 BBox 联动 & Block 级双语对照',
      c2Desc: '原图归一化语义色框与右栏虚拟滚动区块双向精准定位；开启双语对照后按页或全文批量翻译，译文与原图红框保持 100% 同步。',
      c3Title: '首次启动 uv 零配置引导',
      c3Desc: '干净电脑打开安装包即可自动拉取独立 uv 与隔离 Python 3.12 环境，支持清华镜像源加速，约 30 秒进入工作状态。',
      c4Title: 'RAG 切片、自包含 MD 与目录监听',
      c4Desc: '一键导出标题层级 RAG .jsonl、Base64 内联单文件 Markdown 或批量 ZIP；开启 Watch Folder 后新拖入文件自动入队解析。',
      c5Title: 'AI 洞察与本地 stdio MCP Server',
      c5Desc: '兼容 OpenAI / DeepSeek / Ollama 进行精读摘要与 JSON 抽取；内置本地 MCP Server，让 Claude Desktop 与 Cursor 直接检索你的文档库。',
      c6Title: 'Tauri v2 签名自动更新',
      c6Desc: '原生轻量化桌面壳（仅 ~4.2 MB），内置 Ed25519 公钥校验与 GitHub Releases latest.json 检测，新版本一键静默升级。',
      devEyebrow: 'Integration & Workflow',
      devTitle: '开箱接入 Claude / Cursor 与你的知识库',
      devSub: '在 PrismDoc 设置抽屉中一键复制 MCP 配置 JSON，或直接导出带页码与坐标的 RAG 切片接入 Dify / RAGFlow。',
      mcpCardTitle: 'Claude Desktop / Cursor MCP 配置（应用内一键复制）',
      ragCardTitle: 'RAG 语义切片输出示例（.jsonl）',
      copy: '复制',
      copied: '已复制',
      dlTitle: '立即体验 PrismDoc',
      dlSub: '完全开源，本地数据默认保存在你的硬盘中。下载对应平台安装包，30 秒完成首次运行环境初始化。',
      allReleases: '查看全部版本与更新日志',
      footerNote: 'PrismDoc · 本地 + 云端 AI 文档版面解析工作台',
    },
    en: {
      navFeatures: 'Features',
      navMcp: 'MCP & RAG',
      navDownload: 'Download',
      pillText: 'v1.0.0 Stable · Win / macOS / Linux, Ctrl+K & Diagnostics Center',
      heroTitle: 'Turn Complex PDFs into Precision Structured Knowledge',
      heroSub:
        'PrismDoc is a cross-platform desktop workbench built with Tauri 2 & MinerU 4.5. Combining local GPU inference, automatic ≤200-page concurrent cloud chunking, Region Re-OCR, local hybrid semantic RAG, multi-doc Collection Chat, Word/RAG exports, Webhooks, and a built-in MCP Server.',
      dlWin: 'Download for Windows',
      dlMac: 'Download for macOS (Apple Silicon)',
      dlMacIntel: 'macOS (Intel)',
      dlLinux: 'Linux (AppImage)',
      viewGh: 'View on GitHub',
      heroMeta1: 'Windows x64 · macOS (ARM64/Intel) · Linux',
      heroMeta2: 'First-run uv bootstrapper — zero manual Python setup',
      heroMeta3: 'Ed25519 signed OTA auto-updates',
      demoHint: 'Hover or click any PDF bounding box below to test bidirectional sync',
      tabRendered: 'Rendered',
      tabMd: 'Markdown',
      tabRag: 'RAG JSONL',
      bilingualBtn: 'Bilingual',
      featEyebrow: 'Capabilities',
      featTitle: 'Engineered for Heavy Document & RAG Workflows',
      featSub: 'Replace brittle CLI scripts with one fast, minimalist workbench for parsing, verifying, translating, and indexing complex PDFs.',
      c1Title: 'Local GPU + Cloud Dual Engine & Auto-Chunking',
      c1Desc: 'Run MinerU 4.5 locally on DirectML / Vulkan / CUDA / MPS, or route 200+ page documents to MinerU Cloud API v4 with concurrent lossless chunking and checkpoint resume.',
      c2Title: 'Bidirectional BBox Sync & Bilingual Blocks',
      c2Desc: 'Hover or click any normalized bounding box to jump straight to the parsed block. Toggle Bilingual Mode for page-by-page or full-doc translation with preserved BBox alignment.',
      c3Title: 'Zero-Setup First-Run uv Bootstrapper',
      c3Desc: 'Send the installer to anyone — PrismDoc automatically installs standalone uv, provisions an isolated Python 3.12 venv, and starts the sidecar in ~30 seconds.',
      c4Title: 'RAG Chunks, Self-Contained MD & Watch Folder',
      c4Desc: 'Export heading-aware RAG .jsonl with page & BBox metadata, Base64-embedded Markdown for Obsidian/Notion, batch ZIPs, and auto-ingest dropped files via Watch Folder.',
      c5Title: 'AI Insights & Local stdio MCP Server',
      c5Desc: 'Connect OpenAI, DeepSeek, or local Ollama for summaries and JSON extraction. Expose your local document library directly to Claude Desktop and Cursor over stdio MCP.',
      c6Title: 'Signed Tauri v2 Auto-Updates',
      c6Desc: 'Lightweight ~4.2 MB native shell with Ed25519 signature verification against GitHub Releases latest.json for effortless one-click upgrades.',
      devEyebrow: 'Integration & Workflow',
      devTitle: 'Plug Directly into Claude, Cursor & RAG Pipelines',
      devSub: 'Copy your ready-to-use MCP JSON right from Settings, or export structured JSONL chunks straight into Dify, RAGFlow, or any vector database.',
      mcpCardTitle: 'Claude Desktop / Cursor MCP Config (1-Click Copy in App)',
      ragCardTitle: 'Heading-Aware RAG Chunk Output (.jsonl)',
      copy: 'Copy',
      copied: 'Copied',
      dlTitle: 'Get Started with PrismDoc',
      dlSub: 'Open source and local-first. Download the signed desktop installer and finish first-run setup in under 30 seconds.',
      allReleases: 'All Releases & Changelog',
      footerNote: 'PrismDoc · Local & Cloud AI Document Layout Parser',
    },
  };

  let lang = 'zh';
  let activeBlock = 'b1';
  let activeTab = 'rendered';
  let bilingual = true;

  const DEMO_BLOCKS = [
    {
      id: 'b1',
      type: 'TITLE · P1',
      orig: 'Attention Is All You Need',
      tr: '注意力机制就是你所需要的全部',
    },
    {
      id: 'b2',
      type: 'TEXT · P1',
      orig: 'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.',
      tr: '我们提出了一种全新的简洁网络架构——Transformer，它完全基于注意力机制，彻底摒弃了循环与卷积结构。',
    },
    {
      id: 'b3',
      type: 'FORMULA · P1',
      orig: 'Attention(Q, K, V) = softmax(QKᵀ / √dₖ) V',
      tr: null,
    },
    {
      id: 'b4',
      type: 'TABLE · P1',
      orig: 'Model: Transformer (big) · EN-DE BLEU: 28.4 · EN-FR BLEU: 41.8',
      tr: '模型：Transformer (big) · 英德 BLEU：28.4 · 英法 BLEU：41.8',
    },
  ];

  const DEMO_MD = `# Attention Is All You Need

We propose a new simple network architecture, the **Transformer**, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.

$$
\\mathrm{Attention}(Q, K, V) = \\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right) V
$$

| Model | EN-DE BLEU | EN-FR BLEU |
| --- | --- | --- |
| ConvS2S | 25.16 | 40.46 |
| Transformer (big) | **28.40** | **41.80** |`;

  const DEMO_RAG = `{"doc":"attention_is_all_you_need.pdf","page":1,"section_path":["Attention Is All You Need"],"block_id":"b2","bbox":[0.11,0.22,0.89,0.41],"text":"We propose a new simple network architecture, the Transformer..."}
{"doc":"attention_is_all_you_need.pdf","page":1,"section_path":["Attention Is All You Need"],"block_id":"b3","bbox":[0.18,0.45,0.82,0.56],"type":"formula","latex":"\\\\mathrm{Attention}(Q,K,V)=\\\\mathrm{softmax}(QK^T/\\\\sqrt{d_k})V"}`;

  function applyI18n() {
    const dict = I18N[lang];
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key && dict[key]) {
        el.textContent = dict[key];
      }
    });
    const langBtn = document.getElementById('lang-toggle');
    if (langBtn) {
      langBtn.textContent = lang === 'zh' ? 'EN' : '中文';
    }
    renderPreview();
  }

  function setActiveBlock(id) {
    activeBlock = id;
    document.querySelectorAll('.bbox').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-block') === id);
    });
    document.querySelectorAll('.demo-block').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-block') === id);
    });
  }

  function renderPreview() {
    const body = document.getElementById('demo-preview-body');
    const biBtn = document.getElementById('bilingual-toggle');
    if (biBtn) {
      biBtn.classList.toggle('active', bilingual);
      biBtn.style.display = activeTab === 'rendered' ? 'inline-flex' : 'none';
    }
    document.querySelectorAll('.demo-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === activeTab);
    });
    if (!body) return;

    if (activeTab === 'markdown') {
      body.innerHTML = `<pre class="demo-code"></pre>`;
      body.firstElementChild.textContent = DEMO_MD;
      return;
    }
    if (activeTab === 'rag') {
      body.innerHTML = `<pre class="demo-code"></pre>`;
      body.firstElementChild.textContent = DEMO_RAG;
      return;
    }

    body.innerHTML = DEMO_BLOCKS.map((b) => {
      const trHtml =
        bilingual && b.tr
          ? `<div class="demo-block-tr">${b.tr}</div>`
          : '';
      return `
        <div class="demo-block ${b.id === activeBlock ? 'is-active' : ''}" data-block="${b.id}">
          <div class="demo-block-head">
            <span class="demo-block-chip">${b.type}</span>
          </div>
          <div class="demo-block-text">${b.orig}</div>
          ${trHtml}
        </div>
      `;
    }).join('');

    body.querySelectorAll('.demo-block').forEach((el) => {
      const bid = el.getAttribute('data-block');
      el.addEventListener('mouseenter', () => setActiveBlock(bid));
      el.addEventListener('click', () => setActiveBlock(bid));
    });
  }

  async function hydrateLatestRelease() {
    const verNum = FALLBACK_VERSION.slice(1);
    const fallbackWin = `https://github.com/${REPO}/releases/download/${FALLBACK_VERSION}/PrismDoc_${verNum}_x64-setup.exe`;
    const fallbackMac = `https://github.com/${REPO}/releases/download/${FALLBACK_VERSION}/PrismDoc_${verNum}_aarch64.dmg`;
    const fallbackMacIntel = `https://github.com/${REPO}/releases/download/${FALLBACK_VERSION}/PrismDoc_${verNum}_x64.dmg`;
    const fallbackLinux = `https://github.com/${REPO}/releases/download/${FALLBACK_VERSION}/PrismDoc_${verNum}_amd64.AppImage`;
    setDownloadLinks(
      FALLBACK_VERSION,
      fallbackWin,
      fallbackMac,
      fallbackMacIntel,
      fallbackLinux,
    );

    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) return;
      const data = await res.json();
      const tag = data.tag_name || FALLBACK_VERSION;
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const winAsset = assets.find((a) => /_x64-setup\.exe$/i.test(a.name));
      const macAsset = assets.find((a) => /_aarch64\.dmg$/i.test(a.name));
      const macIntelAsset = assets.find((a) => /_x64\.dmg$/i.test(a.name));
      const linuxAsset = assets.find((a) => /\.AppImage$/i.test(a.name));
      setDownloadLinks(
        tag,
        winAsset?.browser_download_url || fallbackWin,
        macAsset?.browser_download_url || fallbackMac,
        macIntelAsset?.browser_download_url || fallbackMacIntel,
        linuxAsset?.browser_download_url || fallbackLinux,
      );
    } catch {
      // Keep fallback links silently
    }
  }

  function setDownloadLinks(version, winUrl, macUrl, macIntelUrl, linuxUrl) {
    document.querySelectorAll('[data-release-version]').forEach((el) => {
      el.textContent = version;
    });
    document.querySelectorAll('[data-dl="win"]').forEach((el) => {
      el.setAttribute('href', winUrl);
    });
    document.querySelectorAll('[data-dl="mac"]').forEach((el) => {
      el.setAttribute('href', macUrl);
    });
    document.querySelectorAll('[data-dl="mac-intel"]').forEach((el) => {
      el.setAttribute('href', macIntelUrl);
    });
    document.querySelectorAll('[data-dl="linux"]').forEach((el) => {
      el.setAttribute('href', linuxUrl);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('lang-toggle')?.addEventListener('click', () => {
      lang = lang === 'zh' ? 'en' : 'zh';
      applyI18n();
    });

    document.querySelectorAll('.bbox').forEach((el) => {
      const bid = el.getAttribute('data-block');
      el.addEventListener('mouseenter', () => {
        if (activeTab !== 'rendered') {
          activeTab = 'rendered';
          renderPreview();
        }
        setActiveBlock(bid);
      });
      el.addEventListener('click', () => {
        if (activeTab !== 'rendered') {
          activeTab = 'rendered';
          renderPreview();
        }
        setActiveBlock(bid);
      });
    });

    document.querySelectorAll('.demo-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.getAttribute('data-tab') || 'rendered';
        renderPreview();
      });
    });

    document.getElementById('bilingual-toggle')?.addEventListener('click', () => {
      bilingual = !bilingual;
      renderPreview();
    });

    document.querySelectorAll('[data-copy-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-copy-target');
        const target = targetId ? document.getElementById(targetId) : null;
        if (!target) return;
        try {
          await navigator.clipboard.writeText(target.textContent || '');
          const orig = btn.textContent;
          btn.textContent = I18N[lang].copied;
          setTimeout(() => {
            btn.textContent = I18N[lang].copy || orig;
          }, 1600);
        } catch {
          // Ignore clipboard errors
        }
      });
    });

    applyI18n();
    setActiveBlock(activeBlock);
    void hydrateLatestRelease();
  });
})();
