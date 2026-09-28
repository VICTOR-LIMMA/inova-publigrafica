"""Preço mínimo por peça configurável em produtos vendidos por m²."""

VERSION = "015_product_minimum"
RUN_ON_POSTGRES = True


def upgrade(connection) -> None:
    # Produtos existentes por m² continuam com o antigo mínimo de R$ 45.
    connection.execute("ALTER TABLE produtos ADD COLUMN preco_minimo DOUBLE PRECISION NOT NULL DEFAULT 45 CHECK (preco_minimo >= 0)")
    connection.execute("ALTER TABLE pedido_itens ADD COLUMN preco_minimo DOUBLE PRECISION")


def downgrade(connection) -> None:
    if connection.execute("SELECT 1 FROM produtos WHERE unidade_venda = 'metro_quadrado' AND preco_minimo != 45 LIMIT 1").fetchone():
        raise ValueError("Ajuste os mínimos personalizados antes de reverter esta migração.")
    connection.execute("ALTER TABLE pedido_itens DROP COLUMN preco_minimo")
    connection.execute("ALTER TABLE produtos DROP COLUMN preco_minimo")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
