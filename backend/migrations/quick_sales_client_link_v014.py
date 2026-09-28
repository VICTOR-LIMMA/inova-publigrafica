"""Vincula vendas rápidas a clientes cadastrados, mantendo o nome histórico."""


VERSION = "014_quick_sales_client_link"
RUN_ON_POSTGRES = True


def upgrade(connection) -> None:
    connection.execute("ALTER TABLE vendas_rapidas ADD COLUMN cliente_id TEXT REFERENCES clientes(id) ON DELETE SET NULL")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_vendas_rapidas_cliente ON vendas_rapidas(cliente_id)")


def downgrade(connection) -> None:
    linked = connection.execute("SELECT 1 FROM vendas_rapidas WHERE cliente_id IS NOT NULL LIMIT 1").fetchone()
    if linked:
        raise ValueError("Desvincule as vendas de clientes antes de reverter esta migração.")
    connection.execute("DROP INDEX IF EXISTS idx_vendas_rapidas_cliente")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN cliente_id")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
