from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BASE_DIR.parent
DATA_DIR = PROJECT_DIR / "data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="ZAVRO_",
        env_file=str(PROJECT_DIR / ".env"),
        extra="ignore",
    )

    app_name: str = "Zavro AI Office"
    host: str = "127.0.0.1"
    port: int = 8787
    data_dir: Path = DATA_DIR
    db_path: Path | None = None

    secret_key: str = ""
    admin_username: str = "admin"
    admin_password: str = ""
    session_hours: int = 24
    cookie_secure: bool = False

    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_num_thread: int = 4
    ollama_num_ctx: int = 4096
    default_model: str = "qwen2.5:3b-instruct"

    free_mode: bool = True
    max_workers: int = 2
    task_timeout: int = 600
    max_tokens: int = 700
    temperature: float = 0.4

    workspace_dir: Path = DATA_DIR / "workspace"
    frontend_dist: Path = PROJECT_DIR / "frontend" / "dist"

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.workspace_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()
if settings.db_path is None:
    settings.db_path = settings.data_dir / "zavro.db"
