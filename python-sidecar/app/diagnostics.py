from collections import deque
import logging
from pathlib import Path
import platform
import shutil
import sys
from threading import Lock
import time
from typing import Optional
import httpx

from .config import (
    get_app_data_dir,
    get_default_cache_dir,
    get_default_model_dir,
    get_default_output_dir,
)
from .schemas import (
    CacheClearResponse,
    ConnectivityCheckItem,
    DiagnosticsReport,
    ParseConfig,
    SidecarHealth,
)
from .storage import TaskStorage

APP_VERSION = "1.0.0"

_log_lock = Lock()
_recent_logs: deque[str] = deque(maxlen=120)
_logging_installed = False


class _RingBufferHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        try:
            msg = self.format(record)
            with _log_lock:
                _recent_logs.append(msg)
        except Exception:
            pass


def install_diagnostics_logging() -> None:
    global _logging_installed
    if _logging_installed:
        return
    _logging_installed = True

    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s", "%H:%M:%S")
    ring = _RingBufferHandler()
    ring.setFormatter(fmt)

    root_logger = logging.getLogger()
    root_logger.addHandler(ring)
    if root_logger.level == logging.NOTSET or root_logger.level > logging.INFO:
        root_logger.setLevel(logging.INFO)

    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "prismdoc"):
        lg = logging.getLogger(name)
        lg.addHandler(ring)

    logging.getLogger("prismdoc").info("PrismDoc Sidecar v%s initialized", APP_VERSION)


def record_diagnostic_log(message: str) -> None:
    logging.getLogger("prismdoc").info(message)


def get_recent_logs() -> list[str]:
    with _log_lock:
        return list(_recent_logs)


def _dir_size_bytes(path: Optional[Path]) -> int:
    if not path or not path.exists():
        return 0
    if path.is_file():
        try:
            return path.stat().st_size
        except OSError:
            return 0
    total = 0
    try:
        for item in path.rglob("*"):
            if item.is_file():
                try:
                    total += item.stat().st_size
                except OSError:
                    pass
    except OSError:
        pass
    return total


def _to_mb(size_bytes: int) -> float:
    return round(size_bytes / (1024.0 * 1024.0), 2)


def build_diagnostics_report(
    storage: TaskStorage,
    config: ParseConfig,
    health: SidecarHealth,
) -> DiagnosticsReport:
    data_dir = get_app_data_dir()
    cache_dir = get_default_cache_dir()
    output_dir = Path(config.output_dir) if config.output_dir.strip() else get_default_output_dir()
    model_dir = Path(config.model_dir) if config.model_dir.strip() else get_default_model_dir()
    db_path = data_dir / "tasks.db"

    tasks_map, _ = storage.load_all_tasks()
    tasks = list(tasks_map.values())
    completed = sum(1 for t in tasks if t.status == "completed")
    failed = sum(1 for t in tasks if t.status == "failed")
    sem_stats = storage.get_embedding_stats()

    return DiagnosticsReport(
        appVersion=APP_VERSION,
        pythonVersion=platform.python_version(),
        pythonExecutable=str(Path(sys.executable).resolve()),
        platform=f"{platform.system()} {platform.release()} ({platform.machine()})",
        mineruMode=health.mode,
        mineruVersion=health.mineru_version,
        device=health.device,
        deviceName=health.device_name,
        dataDir=str(data_dir),
        cacheDir=str(cache_dir),
        outputDir=str(output_dir),
        modelDir=str(model_dir),
        cacheSizeMb=_to_mb(_dir_size_bytes(cache_dir)),
        outputsSizeMb=_to_mb(_dir_size_bytes(output_dir)),
        modelsSizeMb=_to_mb(_dir_size_bytes(model_dir)),
        dbSizeMb=_to_mb(_dir_size_bytes(db_path)),
        tasksTotal=len(tasks),
        tasksCompleted=completed,
        tasksFailed=failed,
        indexedTasks=sem_stats.indexed_tasks,
        indexedBlocks=sem_stats.indexed_blocks,
        recentLogs=get_recent_logs(),
    )


def clear_render_cache() -> CacheClearResponse:
    """Safely clear rendered page PNGs, JPEG thumbnails, and chunk staging files."""
    cache_dir = get_default_cache_dir()
    if not cache_dir.is_dir():
        return CacheClearResponse(freedMb=0.0, removedFiles=0, message="缓存目录为空，无需清理")

    freed_bytes = 0
    removed_files = 0
    for child in list(cache_dir.iterdir()):
        try:
            if child.is_file():
                freed_bytes += child.stat().st_size
                child.unlink(missing_ok=True)
                removed_files += 1
            elif child.is_dir():
                for f in child.rglob("*"):
                    if f.is_file():
                        try:
                            freed_bytes += f.stat().st_size
                            removed_files += 1
                        except OSError:
                            pass
                shutil.rmtree(child, ignore_errors=True)
        except OSError:
            pass

    freed_mb = _to_mb(freed_bytes)
    record_diagnostic_log(f"Cleared render cache: {removed_files} files, {freed_mb} MB freed")
    return CacheClearResponse(
        freedMb=freed_mb,
        removedFiles=removed_files,
        message=f"已清理 {removed_files} 个缓存文件，释放 {freed_mb} MB 磁盘空间",
    )


def _probe_url(name: str, url: str) -> ConnectivityCheckItem:
    clean = url.strip()
    if not clean:
        return ConnectivityCheckItem(
            name=name,
            url="",
            status="unconfigured",
            detail="未配置",
        )
    start = time.perf_counter()
    try:
        with httpx.Client(timeout=6.0, follow_redirects=True) as client:
            resp = client.get(clean)
            ms = int((time.perf_counter() - start) * 1000)
            # Even 401/404/405 proves network + TLS + endpoint reachability
            if resp.status_code < 500:
                return ConnectivityCheckItem(
                    name=name,
                    url=clean,
                    status="ok",
                    latencyMs=ms,
                    detail=f"网络可达 (HTTP {resp.status_code})",
                )
            return ConnectivityCheckItem(
                name=name,
                url=clean,
                status="error",
                latencyMs=ms,
                detail=f"服务端异常 (HTTP {resp.status_code})",
            )
    except Exception as exc:
        ms = int((time.perf_counter() - start) * 1000)
        return ConnectivityCheckItem(
            name=name,
            url=clean,
            status="error",
            latencyMs=ms,
            detail=f"无法连接: {str(exc)[:100]}",
        )


def check_endpoints_connectivity(config: ParseConfig) -> list[ConnectivityCheckItem]:
    items: list[ConnectivityCheckItem] = []

    cloud_url = (config.remote_base_url or "https://mineru.net/api/v4").strip()
    items.append(_probe_url("MinerU 云端 API", cloud_url))

    ai_url = (config.ai_base_url or "").strip()
    items.append(_probe_url("AI 对话 / 伴读接口", ai_url))

    emb_url = (config.embedding_base_url or config.ai_base_url or "").strip() if config.embedding_enabled else ""
    items.append(_probe_url("语义向量 Embedding", emb_url))

    wh_url = (config.webhook_url or "").strip() if config.webhook_enabled else ""
    items.append(_probe_url("Webhook 自动化回调", wh_url))

    return items
