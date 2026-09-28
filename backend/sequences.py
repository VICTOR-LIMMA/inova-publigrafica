"""Alocação transacional de números únicos por tipo de documento."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from .database import database_connection
from .errors import ValidationError


SEQUENCE_TYPES = frozenset({"orcamento", "pedido", "os"})
MAX_NUMBER = 999_999


class SequenceService:
    def __init__(self, database_path: Path):
        self.database_path = database_path

    def next(self, sequence_type: str) -> dict[str, str]:
        self._validate_type(sequence_type)
        with database_connection(self.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            number = self.allocate(connection, sequence_type)
        return {"tipo": sequence_type, "numero": number}

    def allocate(self, connection: sqlite3.Connection, sequence_type: str) -> str:
        """Reserva o número dentro da transação do chamador (inclusive no PostgreSQL)."""
        self._validate_type(sequence_type)
        updated = connection.execute(
            "UPDATE sequencias SET proximo_numero = proximo_numero + 1 "
            "WHERE tipo = ? AND proximo_numero <= ?",
            (sequence_type, MAX_NUMBER),
        )
        if updated.rowcount != 1:
            raise ValidationError("A sequência atingiu o limite de seis dígitos.")
        number = connection.execute(
            "SELECT proximo_numero - 1 AS numero FROM sequencias WHERE tipo = ?", (sequence_type,)
        ).fetchone()["numero"]
        return f"{number:06d}"

    def register_existing(self, connection: sqlite3.Connection, sequence_type: str, number: int) -> None:
        """Mantém a sequência à frente de dados legados salvos pelo frontend."""
        self._validate_type(sequence_type)
        if not 1 <= number <= MAX_NUMBER:
            raise ValidationError("O número deve possuir entre 000001 e 999999.")
        connection.execute(
            """
            UPDATE sequencias
            SET proximo_numero = CASE WHEN proximo_numero <= ? THEN ? ELSE proximo_numero END
            WHERE tipo = ?
            """,
            (number, number + 1, sequence_type),
        )

    @staticmethod
    def _validate_type(sequence_type: str) -> None:
        if sequence_type not in SEQUENCE_TYPES:
            raise ValidationError("Tipo de sequência inválido.")
