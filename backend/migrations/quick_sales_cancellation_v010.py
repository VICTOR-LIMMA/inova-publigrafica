"""Permite cancelar uma venda rápida inteira sem apagar o histórico."""

import sqlite3


VERSION = "010_quick_sales_cancellation"


def upgrade(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        ALTER TABLE vendas_rapidas ADD COLUMN cancelado_em TEXT;
        ALTER TABLE vendas_rapidas ADD COLUMN motivo_cancelamento TEXT;
        ALTER TABLE vendas_rapidas ADD COLUMN cancelado_por TEXT REFERENCES usuarios(id);
        CREATE INDEX idx_vendas_rapidas_cancelamento ON vendas_rapidas(cancelado_em);
        """
    )


def downgrade(connection: sqlite3.Connection) -> None:
    connection.execute("DROP INDEX IF EXISTS idx_vendas_rapidas_cancelamento")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN cancelado_por")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN motivo_cancelamento")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN cancelado_em")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
