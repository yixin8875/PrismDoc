import json
import os
from pathlib import Path
from threading import Lock

from .schemas import ParseConfig

_config_lock = Lock()


def get_app_data_dir() -> Path:
    custom = os.environ.get("MINERU_STUDIO_DATA_DIR")
    if custom:
        base = Path(custom)
    else:
        base = Path.home() / ".mineru-studio"
    base.mkdir(parents=True, exist_ok=True)
    return base


def get_default_output_dir() -> Path:
    path = get_app_data_dir() / "outputs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_default_cache_dir() -> Path:
    path = get_app_data_dir() / "cache"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_default_model_dir() -> Path:
    # Align with MinerU 4.x default model directory (~/.mineru/models)
    path = Path.home() / ".mineru" / "models"
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_config_file() -> Path:
    return get_app_data_dir() / "config.json"


def _with_defaults(cfg: ParseConfig) -> ParseConfig:
    if not cfg.output_dir:
        cfg.output_dir = str(get_default_output_dir())
    if not cfg.model_dir:
        cfg.model_dir = str(get_default_model_dir())
    return cfg


def load_config() -> ParseConfig:
    with _config_lock:
        path = get_config_file()
        if path.is_file():
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                return _with_defaults(ParseConfig.model_validate(raw))
            except Exception:
                pass
        cfg = _with_defaults(ParseConfig())
        path.write_text(
            json.dumps(cfg.model_dump(by_alias=True), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return cfg


def save_config(new_config: ParseConfig) -> ParseConfig:
    with _config_lock:
        cfg = _with_defaults(new_config)
        path = get_config_file()
        path.write_text(
            json.dumps(cfg.model_dump(by_alias=True), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return cfg
