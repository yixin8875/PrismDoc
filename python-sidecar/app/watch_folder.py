from pathlib import Path
from threading import Event, Lock, Thread
from typing import Callable, Optional

from .config import load_config
from .schemas import WatchStatusResponse

WATCH_SUPPORTED_EXTS = {".pdf", ".png", ".jpg", ".jpeg", ".docx", ".pptx"}


class WatchFolderService:
    """
    Lightweight background folder watcher:
    Polls the configured `watch_dir` every 3s, waits for file size stability
    (avoiding ingesting half-copied downloads), and auto-queues new documents.
    """

    def __init__(
        self,
        on_new_files: Callable[[list[str]], None],
        poll_interval_sec: float = 3.0,
    ) -> None:
        self._on_new_files = on_new_files
        self._poll_interval = poll_interval_sec
        self._stop_event = Event()
        self._lock = Lock()
        self._seen_signatures: dict[str, tuple[int, int]] = {}  # path -> (size, mtime_ns)
        self._pending_sizes: dict[str, int] = {}
        self._active_dir: str = ""
        self._last_ingested: Optional[str] = None
        self._thread: Optional[Thread] = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = Thread(
            target=self._loop, daemon=True, name="prismdoc-watch-folder"
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def get_status(self) -> WatchStatusResponse:
        cfg = load_config()
        with self._lock:
            tracked = len(self._seen_signatures)
            last_file = self._last_ingested
        return WatchStatusResponse(
            enabled=cfg.watch_enabled,
            watchDir=cfg.watch_dir,
            trackedFilesCount=tracked,
            lastIngestedFile=last_file,
        )

    def scan_once(self) -> list[str]:
        cfg = load_config()
        if not cfg.watch_enabled or not cfg.watch_dir.strip():
            with self._lock:
                self._active_dir = ""
                self._pending_sizes.clear()
            return []

        watch_path = Path(cfg.watch_dir.strip())
        if not watch_path.is_dir():
            return []

        norm_dir = str(watch_path.resolve())
        with self._lock:
            # First time watching a new directory: snapshot existing files so we only auto-parse newly dropped files
            if self._active_dir != norm_dir:
                self._active_dir = norm_dir
                self._seen_signatures.clear()
                self._pending_sizes.clear()
                for f in watch_path.iterdir():
                    if f.is_file() and f.suffix.lower() in WATCH_SUPPORTED_EXTS:
                        try:
                            st = f.stat()
                            self._seen_signatures[str(f.resolve())] = (
                                st.st_size,
                                st.st_mtime_ns,
                            )
                        except OSError:
                            pass
                return []

        ready_files: list[str] = []
        for f in sorted(watch_path.iterdir()):
            if not f.is_file() or f.suffix.lower() not in WATCH_SUPPORTED_EXTS:
                continue
            try:
                st = f.stat()
            except OSError:
                continue
            if st.st_size <= 0:
                continue

            key = str(f.resolve())
            sig = (st.st_size, st.st_mtime_ns)
            with self._lock:
                if self._seen_signatures.get(key) == sig:
                    continue
                prev_size = self._pending_sizes.get(key)
                if prev_size is None or prev_size != st.st_size:
                    # Wait one poll cycle to ensure copy/download completed
                    self._pending_sizes[key] = st.st_size
                    continue
                # Size stabilized -> ingest!
                self._pending_sizes.pop(key, None)
                self._seen_signatures[key] = sig
                self._last_ingested = f.name
                ready_files.append(key)

        if ready_files:
            try:
                self._on_new_files(ready_files)
            except Exception:
                pass
        return ready_files

    def _loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                self.scan_once()
            except Exception:
                pass
            self._stop_event.wait(self._poll_interval)
