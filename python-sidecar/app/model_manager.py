import os
from pathlib import Path
import re
import subprocess
import sys
from threading import Lock, Thread
from typing import Literal, Optional

from .config import load_config
from .mineru_adapter import find_mineru_kit_executable
from .schemas import ModelRepoStatus, ModelsStatusResponse

KNOWN_MODEL_REPOS: list[tuple[str, str, str]] = [
    ("MinerU-4.5_models_onnx", "basic / standard", "版面检测、OCR 与表格识别 ONNX 模型（支持 DirectML GPU / CPU）"),
    ("MinerU2.5-Pro-2605-1.2B-GGUF", "standard / advanced", "MinerU 2.5 Pro 1.2B 视觉语言模型（Vulkan GPU / llama.cpp）"),
    ("MinerU-4.5_models_torch", "torch (可选)", "PyTorch 版小模型集合（需额外安装 PyTorch CUDA）"),
    ("MinerU2.5-Pro-2605-1.2B", "torch VLM (可选)", "FP16 原始权重 VLM 模型（需 PyTorch / vLLM）"),
]

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_PCT_RE = re.compile(r"(?<!\d)(\d{1,3})(?:\.\d+)?%")


def _clean_terminal_line(raw: str) -> str:
    return _ANSI_RE.sub("", raw).strip()


def _dir_size_mb(path: Path) -> float:
    if not path.is_dir():
        return 0.0
    total = 0
    for f in path.rglob("*"):
        if f.is_file():
            try:
                total += f.stat().st_size
            except OSError:
                pass
    return round(total / (1024 * 1024), 1)


def _is_repo_installed(path: Path) -> bool:
    if not path.is_dir():
        return False
    # Verify directory actually contains model weight files (> 1MB)
    return _dir_size_mb(path) >= 1.0


class ModelManager:
    def __init__(self) -> None:
        self._lock = Lock()
        self._downloading = False
        self._download_tier: str = "standard"
        self._download_progress: int = 0
        self._download_message: Optional[str] = None
        self._download_error: Optional[str] = None
        self._download_logs: list[str] = []

    def _append_log_locked(self, line: str) -> None:
        if not line:
            return
        # Replace the last line if both are live progress bar ticks to keep logs clean
        if self._download_logs and "%" in line and "%" in self._download_logs[-1]:
            self._download_logs[-1] = line[-180:]
        else:
            self._download_logs.append(line[-180:])
            if len(self._download_logs) > 30:
                self._download_logs = self._download_logs[-30:]

    def get_status(self) -> ModelsStatusResponse:
        cfg = load_config()
        base_dir = Path(cfg.model_dir) if cfg.model_dir else (Path.home() / ".mineru" / "models")
        repos: list[ModelRepoStatus] = []
        for name, tier, desc in KNOWN_MODEL_REPOS:
            p = base_dir / name
            size_mb = _dir_size_mb(p)
            installed = size_mb >= 1.0
            repos.append(
                ModelRepoStatus(
                    name=name,
                    tier=tier,
                    description=desc,
                    installed=installed,
                    path=str(p),
                    sizeMb=size_mb,
                )
            )

        downloaded_mb = _dir_size_mb(base_dir)
        all_required_ready = all(
            r.installed
            for r in repos
            if r.name in ("MinerU-4.5_models_onnx", "MinerU2.5-Pro-2605-1.2B-GGUF")
        )

        with self._lock:
            downloading = self._downloading
            progress = self._download_progress
            msg = self._download_message
            err = self._download_error
            logs = list(self._download_logs)
            active_tier = self._download_tier

        if downloading:
            # Blend disk-size growth heuristic so the progress bar never appears stuck at 0%
            expected_mb = 320.0 if active_tier == "basic" else 1250.0
            disk_est = min(94, max(3, int((downloaded_mb / expected_mb) * 94)))
            progress = max(progress, disk_est)
        elif all_required_ready and not err:
            progress = 100

        return ModelsStatusResponse(
            baseDir=str(base_dir),
            smallBackend="onnx",
            vlmEngine="llama-cpp",
            downloading=downloading,
            downloadProgress=progress,
            downloadedMb=downloaded_mb,
            downloadMessage=msg,
            downloadError=err,
            downloadLogs=logs,
            allRequiredReady=all_required_ready,
            repos=repos,
        )

    def start_download(
        self,
        tier: Literal["basic", "standard"] = "standard",
        source: Literal["modelscope", "huggingface", "auto"] = "modelscope",
    ) -> ModelsStatusResponse:
        with self._lock:
            if self._downloading:
                return self.get_status()
            self._downloading = True
            self._download_tier = tier
            self._download_progress = 3
            self._download_error = None
            self._download_message = f"正在连接 {source}，准备下载 {tier} 档位模型权重..."
            self._download_logs = [f"[PrismDoc] 启动模型下载：tier={tier}, source={source}"]

        t = Thread(
            target=self._run_download,
            args=(tier, source),
            daemon=True,
            name="mineru-model-download",
        )
        t.start()
        return self.get_status()

    def _run_download(self, tier: str, source: str) -> None:
        kit_bin = find_mineru_kit_executable()
        if kit_bin:
            cmd = [kit_bin, "models", "download", "--tier", tier, "--source", source, "--verbose"]
        else:
            try:
                import mineru_kit  # type: ignore  # noqa: F401
            except ImportError:
                with self._lock:
                    self._downloading = False
                    self._download_progress = 0
                    self._download_message = None
                    self._download_error = (
                        "未检测到本地 mineru 引擎（mineru-kit 未安装），请先在「新手引导」中选择「完整本地 GPU 环境」完成安装后再下载模型。"
                    )
                return
            cmd = [
                sys.executable,
                "-m",
                "mineru_kit.cli",
                "models",
                "download",
                "--tier",
                tier,
                "--source",
                source,
                "--verbose",
            ]

        cfg = load_config()
        base_dir = Path(cfg.model_dir) if cfg.model_dir else (Path.home() / ".mineru" / "models")
        base_dir.mkdir(parents=True, exist_ok=True)
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        env["TQDM_MININTERVAL"] = "0.5"
        if cfg.model_dir:
            env["MINERU_MODELS_DIR"] = cfg.model_dir
            env["MINERU_MODEL_BASE_DIR"] = cfg.model_dir
            env["HF_HOME"] = cfg.model_dir
            env["MODELSCOPE_CACHE"] = cfg.model_dir

        with self._lock:
            self._append_log_locked(f"[PrismDoc] 模型保存目录：{base_dir}")

        creation_flags = 0x08000000 if os.name == "nt" else 0
        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                env=env,
                creationflags=creation_flags,
            )
            last_lines: list[str] = []
            buf = ""
            assert proc.stdout is not None
            try:
                # Read binary chunks and split on both \r and \n so tqdm progress bars stream live
                while True:
                    chunk = proc.stdout.read(256)
                    if not chunk:
                        break
                    buf += chunk.decode("utf-8", errors="replace")
                    while True:
                        r_idx = buf.find("\r")
                        n_idx = buf.find("\n")
                        idxs = [i for i in (r_idx, n_idx) if i != -1]
                        if not idxs:
                            break
                        cut = min(idxs)
                        raw_line = buf[:cut]
                        buf = buf[cut + 1 :]
                        line = _clean_terminal_line(raw_line)
                        if not line:
                            continue
                        last_lines.append(line)
                        if len(last_lines) > 25:
                            last_lines.pop(0)
                        pct_match = _PCT_RE.search(line)
                        with self._lock:
                            self._append_log_locked(line)
                            if pct_match:
                                pct = min(98, max(3, int(pct_match.group(1))))
                                self._download_progress = max(self._download_progress, pct)
                                self._download_message = line[-120:]
                            elif any(
                                kw in line
                                for kw in (
                                    "Downloading",
                                    "Download",
                                    "下载",
                                    "Fetching",
                                    "Saving",
                                    "MinerU",
                                    "Completed",
                                    "完成",
                                )
                            ):
                                self._download_message = line[-120:]
                if buf.strip():
                    tail_line = _clean_terminal_line(buf)
                    if tail_line:
                        last_lines.append(tail_line)
                        with self._lock:
                            self._append_log_locked(tail_line)
            finally:
                proc.stdout.close()

            rc = proc.wait()
            if rc == 0:
                expected_repos = (
                    ["MinerU-4.5_models_onnx"]
                    if tier == "basic"
                    else ["MinerU-4.5_models_onnx", "MinerU2.5-Pro-2605-1.2B-GGUF"]
                )
                any_installed = any(_is_repo_installed(base_dir / repo) for repo in expected_repos)
                total_mb = _dir_size_mb(base_dir)
                with self._lock:
                    self._downloading = False
                    if any_installed:
                        self._download_progress = 100
                        self._download_message = f"{tier} 档位模型已准备就绪（共 {total_mb:.1f} MB）"
                        self._download_error = None
                        self._append_log_locked(f"[PrismDoc] ✓ 模型下载并校验完成（{total_mb:.1f} MB）")
                    else:
                        tail = "\n".join(last_lines[-3:])
                        self._download_progress = 0
                        self._download_error = (
                            f"下载命令退出码为 0，但在模型目录 {base_dir} 中未检测到有效模型文件。"
                            + (f"\n{tail}" if tail else "")
                        )
                        self._download_message = None
            else:
                with self._lock:
                    self._downloading = False
                    self._download_error = "\n".join(last_lines[-4:]) or f"下载退出码 {rc}"
                    self._download_message = None
        except Exception as exc:
            with self._lock:
                self._downloading = False
                self._download_error = str(exc)
                self._download_message = None


model_manager = ModelManager()
