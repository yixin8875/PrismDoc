import os
from pathlib import Path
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
        self._download_message: Optional[str] = None
        self._download_error: Optional[str] = None

    def get_status(self) -> ModelsStatusResponse:
        cfg = load_config()
        base_dir = Path(cfg.model_dir) if cfg.model_dir else (Path.home() / ".mineru" / "models")
        repos: list[ModelRepoStatus] = []
        for name, tier, desc in KNOWN_MODEL_REPOS:
            p = base_dir / name
            installed = _is_repo_installed(p)
            repos.append(
                ModelRepoStatus(
                    name=name,
                    tier=tier,
                    description=desc,
                    installed=installed,
                    path=str(p),
                    sizeMb=_dir_size_mb(p) if installed else 0.0,
                )
            )
        with self._lock:
            downloading = self._downloading
            msg = self._download_message
            err = self._download_error
        return ModelsStatusResponse(
            baseDir=str(base_dir),
            smallBackend="onnx",
            vlmEngine="llama-cpp",
            downloading=downloading,
            downloadMessage=msg,
            downloadError=err,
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
            self._download_error = None
            self._download_message = f"正在从 {source} 下载 {tier} 档位模型..."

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
            cmd = [kit_bin, "models", "download", "--tier", tier, "--source", source]
        else:
            try:
                import mineru_kit  # type: ignore  # noqa: F401
            except ImportError:
                with self._lock:
                    self._downloading = False
                    self._download_message = None
                    self._download_error = (
                        "未检测到本地 mineru 引擎（mineru-kit 未安装），请先在「新手引导」中选择「完整本地 GPU 环境」完成安装后再下载模型。"
                    )
                return
            cmd = [sys.executable, "-m", "mineru_kit.cli", "models", "download", "--tier", tier, "--source", source]

        cfg = load_config()
        base_dir = Path(cfg.model_dir) if cfg.model_dir else (Path.home() / ".mineru" / "models")
        base_dir.mkdir(parents=True, exist_ok=True)
        env = os.environ.copy()
        if cfg.model_dir:
            env["MINERU_MODELS_DIR"] = cfg.model_dir
            env["MINERU_MODEL_BASE_DIR"] = cfg.model_dir
            env["HF_HOME"] = cfg.model_dir
            env["MODELSCOPE_CACHE"] = cfg.model_dir

        creation_flags = 0x08000000 if os.name == "nt" else 0
        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creation_flags,
            )
            last_lines: list[str] = []
            assert proc.stdout is not None
            try:
                for raw in proc.stdout:
                    line = raw.strip()
                    if not line:
                        continue
                    last_lines.append(line)
                    if len(last_lines) > 20:
                        last_lines.pop(0)
                    # Surface concise progress lines
                    if "%" in line or "Downloading" in line or "已下载" in line:
                        with self._lock:
                            self._download_message = line[-120:]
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
                with self._lock:
                    self._downloading = False
                    if any_installed:
                        self._download_message = f"{tier} 档位模型下载完成"
                        self._download_error = None
                    else:
                        tail = "\n".join(last_lines[-3:])
                        self._download_error = (
                            f"下载命令退出码为 0，但在模型目录 {base_dir} 中未检测到有效模型文件。"
                            + (f"\n{tail}" if tail else "")
                        )
                        self._download_message = None
            else:
                with self._lock:
                    self._downloading = False
                    self._download_error = "\n".join(last_lines[-3:]) or f"下载退出码 {rc}"
                    self._download_message = None
        except Exception as exc:
            with self._lock:
                self._downloading = False
                self._download_error = str(exc)
                self._download_message = None


model_manager = ModelManager()
