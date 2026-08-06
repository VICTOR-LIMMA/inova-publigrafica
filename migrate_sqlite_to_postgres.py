"""Migração explícita e conferida SQLite -> PostgreSQL; nunca altera a origem."""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from backend.database import POSTGRES_SCHEMA, connect


def arguments():
    parser = argparse.ArgumentParser(description="Importa uma cópia do SQLite da Publigraf para PostgreSQL.")
    parser.add_argument("--sqlite", default="publigraf.db", help="Arquivo SQLite de origem (somente leitura).")
    parser.add_argument("--database-url", required=True, help="URL PostgreSQL. Prefira informar por variável de ambiente.")
    parser.add_argument("--report", default="migration-report.json", help="Relatório JSON sem dados sensíveis.")
    return parser.parse_args()


def quote(identifier: str) -> str:
    if not identifier.replace("_", "").isalnum():
        raise ValueError("Nome de tabela/coluna inválido na origem.")
    return f'"{identifier}"'


def main() -> int:
    args = arguments()
    sqlite_path = Path(args.sqlite).resolve()
    if not sqlite_path.is_file():
        print("Banco SQLite de origem não encontrado.", file=sys.stderr)
        return 2
    if not args.database_url.startswith(("postgres://", "postgresql://")):
        print("DATABASE_URL PostgreSQL inválida.", file=sys.stderr)
        return 2

    source = sqlite3.connect(f"file:{sqlite_path.as_posix()}?mode=ro", uri=True)
    source.row_factory = sqlite3.Row
    report = {"origem": str(sqlite_path), "tabelas": {}, "falhas": [], "validado": False}
    try:
        with _target_connection(args.database_url) as target:
            _create_schema(target)
            found = [row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
            preferred_order = [
                "schema_migrations", "registros", "sequencias", "lojas", "usuarios", "sessoes",
                "tentativas_login", "clientes", "categorias", "produtos", "sequencia_pedidos",
                "pedidos", "pedido_itens", "pedido_alteracoes", "historico_pedidos", "pagamentos",
                "vendas_rapidas", "vendas_rapidas_pagamentos",
            ]
            tables = [table for table in preferred_order if table in found] + sorted(set(found) - set(preferred_order))
            for table in tables:
                rows = source.execute(f"SELECT * FROM {quote(table)}").fetchall()
                report["tabelas"][table] = {"origem": len(rows), "destino": 0}
                if not rows:
                    continue
                columns = list(rows[0].keys())
                sql = f"INSERT INTO {quote(table)} ({', '.join(quote(column) for column in columns)}) VALUES ({', '.join('%s' for _ in columns)}) ON CONFLICT DO NOTHING"
                for row in rows:
                    target.execute(sql, tuple(row[column] for column in columns))
                report["tabelas"][table]["destino"] = target.execute(f"SELECT COUNT(*) AS total FROM {quote(table)}").fetchone()["total"]
            report["validado"] = all(item["origem"] == item["destino"] for item in report["tabelas"].values())
            if not report["validado"]:
                raise RuntimeError("A contagem de registros não confere; a migração foi desfeita.")
    except Exception as error:
        report["falhas"].append({"erro": str(error)})
    finally:
        source.close()

    Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["validado"] else 1


class _target_connection:
    def __init__(self, url): self.url = url; self.connection = None
    def __enter__(self): self.connection = connect(self.url); return self.connection
    def __exit__(self, kind, value, traceback):
        if kind is None: self.connection.commit()
        else: self.connection.rollback()
        self.connection.close()


def _create_schema(connection) -> None:
    for statement in (part.strip() for part in POSTGRES_SCHEMA.split(";") if part.strip()):
        connection.execute(statement)


if __name__ == "__main__":
    raise SystemExit(main())
