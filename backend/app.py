"""Inicialização HTTP, API, arquivos estáticos e tratamento centralizado de erros."""

from __future__ import annotations

import json
import logging
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .config import Settings
from .database import initialize, is_postgres
from .errors import ValidationError
from .frontend_routes import frontend_redirect, is_frontend_path
from .routes import ApiError, ApiRoutes
from .services import RecordService

LOGGER = logging.getLogger("publigraf")
SENSITIVE_NAMES = {"publigraf.db", ".env", "server.py", "requirements.txt"}


class PubligrafServer(ThreadingHTTPServer):
    # Aguarda o fim das requisições antes de liberar recursos do servidor.
    # Isso impede que conexões SQLite temporárias fiquem abertas nos testes.
    daemon_threads = False
    block_on_close = True

    def __init__(self, address: tuple[str, int], handler_type, application: "Application"):
        super().__init__(address, handler_type)
        self.application = application


class Application:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.database = settings.database_url or settings.database_path
        database_engine = "postgresql" if is_postgres(self.database) else "sqlite"
        database_url_status = "postgresql" if database_engine == "postgresql" else ("invalida" if settings.database_url else "ausente")
        initialize(self.database)
        self.routes = ApiRoutes(
            RecordService(self.database),
            cookie_secure=settings.cookie_secure,
            database_engine=database_engine,
            database_url_status=database_url_status,
        )

    def create_server(self) -> PubligrafServer:
        static_dir = str(self.settings.static_dir)

        class Handler(PubligrafHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=static_dir, **kwargs)

        return PubligrafServer((self.settings.host, self.settings.port), Handler, self)


class PubligrafHandler(SimpleHTTPRequestHandler):
    server: PubligrafServer

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_DELETE(self):
        self._handle("DELETE")

    def _handle(self, method: str) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self._handle_api(method, parsed.path)
            return
        if method != "GET":
            self._send_error_json(405, "metodo_nao_permitido", "Método não permitido.")
            return
        self._serve_static(parsed.path)

    def _handle_api(self, method: str, path: str) -> None:
        try:
            payload = self._read_json() if method in {"POST", "PUT"} else None
            parts = [unquote(part) for part in path.split("/") if part]
            token = next((part.split('=',1)[1] for part in self.headers.get('Cookie','').split(';') if part.strip().startswith('publigraf_session=')), None)
            result = self.server.application.routes.dispatch(method, parts, payload, parse_qs(urlparse(self.path).query), token)
            status,response,*extra=result; self._send_json(status,response,extra[0] if extra else {})
        except ValidationError as error:
            self._send_error_json(400, "dados_invalidos", str(error))
        except ApiError as error:
            self._send_error_json(error.status, error.code, error.message)
        except Exception:
            LOGGER.exception("Erro interno ao processar uma requisição da API")
            self._send_error_json(500, "erro_interno", "Não foi possível processar a requisição.")

    def _read_json(self) -> Any:
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError as error:
            raise ValidationError("Cabeçalho Content-Length inválido.") from error
        if length < 1:
            raise ValidationError("O corpo da requisição é obrigatório.")
        if length > self.server.application.settings.max_request_bytes:
            raise ApiError(413, "requisicao_muito_grande", "A requisição excede o tamanho permitido.")
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValidationError("JSON inválido.") from error

    def _serve_static(self, request_path: str) -> None:
        redirect = frontend_redirect(unquote(request_path), urlparse(self.path).query)
        if redirect:
            self.send_response(308)
            self.send_header("Location", redirect)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        target = self._safe_static_path(request_path)
        if target is None:
            self._send_error_json(403, "caminho_invalido", "Caminho não permitido.")
            return
        if is_frontend_path(unquote(request_path)) and (self.server.application.settings.static_dir / "orcamento-publigraf.html").is_file():
            self.path = "/orcamento-publigraf.html"
        super().do_GET()

    def _safe_static_path(self, request_path: str) -> Path | None:
        if "\x00" in request_path:
            return None
        root = self.server.application.settings.static_dir.resolve()
        candidate = (root / unquote(request_path).lstrip("/")).resolve()
        try:
            candidate.relative_to(root)
        except ValueError:
            return None
        relative = candidate.relative_to(root)
        if not relative.parts:
            return candidate
        if relative.parts[0] in {"backups", "backend", "tests"} or candidate.name in SENSITIVE_NAMES or candidate.suffix in {".db", ".sqlite", ".sqlite3", ".py", ".env"}:
            return None
        return candidate

    def _send_json(self, status: int, content: Any, headers: dict[str,str] | None = None) -> None:
        binary = isinstance(content, bytes)
        body = content if binary else json.dumps(content, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        if not binary:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key,value in (headers or {}).items(): self.send_header(key,value)
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, status: int, code: str, message: str) -> None:
        self._send_json(status, {"error": {"code": code, "message": message}})

    def log_message(self, format: str, *args) -> None:
        LOGGER.info("HTTP %s", format % args)


def configure_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def create_application(settings: Settings | None = None) -> Application:
    configure_logging()
    return Application(settings or Settings.from_environment())
