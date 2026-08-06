"""Registros simples de vendas rápidas, sem criação de pedido completo."""

import sqlite3


VERSION = "008_quick_sales"


def upgrade(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        CREATE TABLE vendas_rapidas (
            id TEXT PRIMARY KEY,
            descricao TEXT NOT NULL,
            valor_vendido REAL NOT NULL CHECK (valor_vendido > 0),
            valor_pago REAL NOT NULL CHECK (valor_pago >= 0 AND valor_pago <= valor_vendido),
            vendedor TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            data_venda TEXT NOT NULL,
            criado_em TEXT NOT NULL,
            FOREIGN KEY(usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT
        );
        CREATE INDEX idx_vendas_rapidas_data ON vendas_rapidas(data_venda DESC);
        CREATE INDEX idx_vendas_rapidas_usuario ON vendas_rapidas(usuario_id, data_venda DESC);
        """
    )


def downgrade(connection: sqlite3.Connection) -> None:
    connection.execute("DROP TABLE IF EXISTS vendas_rapidas")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
