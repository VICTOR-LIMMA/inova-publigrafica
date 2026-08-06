"""Atualiza o fluxo de status dos pedidos para a nomenclatura da Inova Publigráfica."""

import sqlite3


VERSION = "011_order_statuses"
RUN_ON_POSTGRES = True

OLD_TO_NEW = (
    ("Pedido INOVA", "Arte-Final"),
    ("Em produção", "Produção"),
    ("Parcialmente entregue", "Parcialmente Entregue"),
    ("Disponível para retirada", "Disponível para Retirada"),
    ("Retirado", "Entregue"),
)


def _replace_statuses(connection, mapping) -> None:
    for old_status, new_status in mapping:
        connection.execute(
            "UPDATE pedidos SET status = ? WHERE status = ?",
            (new_status, old_status),
        )
        connection.execute(
            "UPDATE registros SET status = ? WHERE status = ?",
            (new_status, old_status),
        )
        connection.execute(
            "UPDATE registros SET dados_json = REPLACE(dados_json, ?, ?) WHERE dados_json LIKE ?",
            (f'"{old_status}"', f'"{new_status}"', f'%"{old_status}"%'),
        )


def upgrade(connection: sqlite3.Connection) -> None:
    _replace_statuses(connection, OLD_TO_NEW)


def downgrade(connection: sqlite3.Connection) -> None:
    _replace_statuses(connection, tuple((new, old) for old, new in reversed(OLD_TO_NEW)))
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
