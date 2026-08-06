"""Cria sequências independentes sem modificar registros existentes."""

from __future__ import annotations

import json
import sqlite3
import unicodedata


VERSION = "001_number_sequences"
SEQUENCE_TYPES = ("orcamento", "pedido", "os")


def upgrade(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE sequencias (
            tipo TEXT PRIMARY KEY CHECK (tipo IN ('orcamento', 'pedido', 'os')),
            proximo_numero INTEGER NOT NULL CHECK (proximo_numero >= 1)
        )
        """
    )

    greatest = {sequence_type: 0 for sequence_type in SEQUENCE_TYPES}
    for row in connection.execute("SELECT categoria, numero, dados_json FROM registros"):
        sequence_type = _sequence_type(row["categoria"], row["dados_json"])
        number = _integer_number(row["numero"])
        if number is not None:
            greatest[sequence_type] = max(greatest[sequence_type], number)

    connection.executemany(
        "INSERT INTO sequencias (tipo, proximo_numero) VALUES (?, ?)",
        [(sequence_type, greatest[sequence_type] + 1) for sequence_type in SEQUENCE_TYPES],
    )


def downgrade(connection: sqlite3.Connection) -> None:
    """Reversão segura: remove somente o mecanismo de sequência criado aqui."""
    connection.execute("DROP TABLE IF EXISTS sequencias")


def _sequence_type(category: str, payload: str) -> str:
    if category == "os":
        return "os"
    try:
        data = json.loads(payload)
    except (TypeError, json.JSONDecodeError):
        return "orcamento"
    document_type = data.get("tipo", data.get("tipoDocumento", "")) if isinstance(data, dict) else ""
    normalized = unicodedata.normalize("NFKD", str(document_type)).encode("ascii", "ignore").decode().lower()
    return "pedido" if normalized.strip() == "pedido" else "orcamento"


def _integer_number(value: object) -> int | None:
    try:
        number = int(str(value))
    except (TypeError, ValueError):
        return None
    return number if number >= 1 else None
