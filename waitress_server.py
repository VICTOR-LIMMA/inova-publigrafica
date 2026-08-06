"""Entrada WSGI para Render/Waitress. Não use o servidor de desenvolvimento em produção."""

from __future__ import annotations

import os

from backend.app import create_application
from backend.wsgi import WsgiApplication


def create_app():
    return WsgiApplication(create_application())


if __name__ == "__main__":
    from waitress import serve

    serve(application, host="0.0.0.0", port=int(os.getenv("PORT", "8000")), threads=4)
