"""Adaptador WSGI pequeno para servir API e arquivos públicos com Waitress."""

from __future__ import annotations

import json
import logging
import mimetypes
from pathlib import Path
from urllib.parse import parse_qs, unquote

from .errors import ValidationError
from .frontend_routes import frontend_redirect, is_frontend_path
from .routes import ApiError


SENSITIVE_SUFFIXES = {".db", ".sqlite", ".sqlite3", ".py", ".env"}
SENSITIVE_DIRECTORIES = {"backups", "backend", "tests", ".git"}
LOGGER = logging.getLogger("publigraf")


class WsgiApplication:
    def __init__(self, application):
        self.application = application

    def __call__(self, environ, start_response):
        method = environ.get("REQUEST_METHOD", "GET").upper()
        path = unquote(environ.get("PATH_INFO", "/"))
        try:
            if path.startswith("/api/"):
                return self._api(environ, start_response, method, path)
            if method != "GET":
                return self._json(start_response, 405, {"error": {"code": "metodo_nao_permitido", "message": "Método não permitido."}})
            redirect = frontend_redirect(path, environ.get("QUERY_STRING", ""))
            if redirect:
                start_response("308 Permanent Redirect", [("Location", redirect), ("Content-Length", "0")])
                return [b""]
            return self._static(start_response, path)
        except ValidationError as error:
            return self._json(start_response, 400, {"error": {"code": "dados_invalidos", "message": str(error)}})
        except ApiError as error:
            return self._json(start_response, error.status, {"error": {"code": error.code, "message": error.message}})
        except Exception:
            LOGGER.exception("Erro interno ao processar uma requisição WSGI")
            return self._json(start_response, 500, {"error": {"code": "erro_interno", "message": "Não foi possível processar a requisição."}})

    def _api(self, environ, start_response, method, path):
        payload = self._payload(environ) if method in {"POST", "PUT"} else None
        parts = [part for part in path.split("/") if part]
        token = self._token(environ.get("HTTP_COOKIE", ""))
        result = self.application.routes.dispatch(method, parts, payload, parse_qs(environ.get("QUERY_STRING", "")), token)
        status, body, *extra = result
        return self._json(start_response, status, body, extra[0] if extra else {})

    def _payload(self, environ):
        raw = environ.get("CONTENT_LENGTH", "0")
        try:
            length = int(raw)
        except ValueError as error:
            raise ValidationError("Cabeçalho Content-Length inválido.") from error
        if length < 1:
            raise ValidationError("O corpo da requisição é obrigatório.")
        if length > self.application.settings.max_request_bytes:
            raise ApiError(413, "requisicao_muito_grande", "A requisição excede o tamanho permitido.")
        try:
            return json.loads(environ["wsgi.input"].read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValidationError("JSON inválido.") from error

    @staticmethod
    def _token(cookie):
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("publigraf_session="):
                return part.split("=", 1)[1]
        return None

    def _static(self, start_response, path):
        if is_frontend_path(path):
            path = "/orcamento-publigraf.html"
        root = self.application.settings.static_dir.resolve()
        candidate = (root / path.lstrip("/")).resolve()
        try:
            relative = candidate.relative_to(root)
        except ValueError:
            return self._json(start_response, 403, {"error": {"code": "caminho_invalido", "message": "Caminho não permitido."}})
        if not relative.parts or relative.parts[0] in SENSITIVE_DIRECTORIES or candidate.name in {".env", "server.py", "publigraf.db"} or candidate.suffix in SENSITIVE_SUFFIXES:
            return self._json(start_response, 403, {"error": {"code": "caminho_invalido", "message": "Caminho não permitido."}})
        if not candidate.is_file():
            return self._json(start_response, 404, {"error": {"code": "nao_encontrado", "message": "Arquivo não encontrado."}})
        content = candidate.read_bytes()
        content_type = mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
        start_response("200 OK", [("Content-Type", content_type), ("Content-Length", str(len(content))), ("Cache-Control", "no-cache"), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "same-origin")])
        return [content]

    def _json(self, start_response, status, body, headers=None):
        binary = isinstance(body, bytes)
        content = body if binary else json.dumps(body, ensure_ascii=False).encode("utf-8")
        phrases = {200: "OK", 201: "Created", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 413: "Payload Too Large", 500: "Internal Server Error"}
        response_headers = [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(content))), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "same-origin"), ("X-Frame-Options", "DENY")]
        if binary:
            response_headers = [(key, value) for key, value in response_headers if key != "Content-Type"]
        response_headers.extend((key, value) for key, value in (headers or {}).items())
        start_response(f"{status} {phrases.get(status, 'OK')}", response_headers)
        return [content]
