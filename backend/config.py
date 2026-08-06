"""Configurações carregadas por ambiente, sem dependências externas."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _path_from_env(name: str, default: Path, base_dir: Path) -> Path:
    value = os.getenv(name)
    path = Path(value) if value else default
    if not path.is_absolute():
        path = base_dir / path
    return path.resolve()


def _port_from_env() -> int:
    value = os.getenv("PUBLIGRAF_PORT", os.getenv("PORT", "8000"))
    try:
        port = int(value)
    except ValueError as error:
        raise ValueError("PUBLIGRAF_PORT deve ser um número inteiro.") from error
    if not 1 <= port <= 65535:
        raise ValueError("PUBLIGRAF_PORT deve estar entre 1 e 65535.")
    return port


def _max_request_bytes_from_env() -> int:
    value = os.getenv("PUBLIGRAF_MAX_REQUEST_BYTES", str(6 * 1024 * 1024))
    try:
        size = int(value)
    except ValueError as error:
        raise ValueError("PUBLIGRAF_MAX_REQUEST_BYTES deve ser um número inteiro.") from error
    if size < 1:
        raise ValueError("PUBLIGRAF_MAX_REQUEST_BYTES deve ser maior que zero.")
    return size


def _database_url_from_env() -> str | None:
    """Aceita a URL pura e o formato ``DATABASE_URL=...`` copiado de provedores."""
    value = os.getenv("DATABASE_URL", "").strip()
    key, separator, assigned_value = value.partition("=")
    if separator and key.strip().lower() == "database_url":
        value = assigned_value.strip()
    return value.strip().strip("\"'") or None


@dataclass(frozen=True)
class Settings:
    base_dir: Path
    database_path: Path
    static_dir: Path
    host: str
    port: int
    max_request_bytes: int
    database_url: str | None = None
    environment: str = "development"
    cookie_secure: bool = False

    @classmethod
    def from_environment(cls, base_dir: Path | None = None) -> "Settings":
        root = (base_dir or Path(__file__).resolve().parent.parent).resolve()
        static_dir = _path_from_env("PUBLIGRAF_STATIC_DIR", root, root)
        if not static_dir.is_dir():
            raise ValueError("PUBLIGRAF_STATIC_DIR deve apontar para uma pasta existente.")

        environment = os.getenv("PUBLIGRAF_ENV", "development").strip().lower()
        database_url = _database_url_from_env()
        if environment == "production" and not database_url:
            raise ValueError("DATABASE_URL é obrigatória em produção para evitar perda de dados no disco temporário.")
        if database_url and not database_url.startswith(("postgres://", "postgresql://")):
            raise ValueError("DATABASE_URL deve ser uma conexão PostgreSQL válida.")
        cookie_secure = os.getenv("PUBLIGRAF_COOKIE_SECURE", "").strip().lower() in {"1", "true", "yes"}
        return cls(
            base_dir=root,
            database_path=_path_from_env("PUBLIGRAF_DB_PATH", root / "publigraf.db", root),
            static_dir=static_dir,
            host=os.getenv("PUBLIGRAF_HOST", "127.0.0.1"),
            port=_port_from_env(),
            max_request_bytes=_max_request_bytes_from_env(),
            database_url=database_url,
            environment=environment,
            cookie_secure=cookie_secure,
        )
