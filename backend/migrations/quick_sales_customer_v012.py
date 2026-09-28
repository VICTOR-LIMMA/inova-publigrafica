"""Guarda cliente e vínculo do atendente nas novas vendas rápidas."""

VERSION = "012_quick_sales_customer"
RUN_ON_POSTGRES = True


def upgrade(connection) -> None:
    connection.execute("ALTER TABLE vendas_rapidas ADD COLUMN cliente_nome TEXT NOT NULL DEFAULT 'Cliente Balcão'")
    connection.execute("ALTER TABLE vendas_rapidas ADD COLUMN vendedor_id TEXT REFERENCES usuarios(id) ON DELETE SET NULL")


def downgrade(connection) -> None:
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN vendedor_id")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN cliente_nome")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
