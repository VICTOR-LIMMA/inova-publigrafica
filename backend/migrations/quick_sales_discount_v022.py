"""Guarda subtotal e desconto de vendas rápidas sem reescrever vendas antigas."""

VERSION = "022_quick_sales_discount"
RUN_ON_POSTGRES = True


def upgrade(connection):
    connection.execute("ALTER TABLE vendas_rapidas ADD COLUMN subtotal_bruto DOUBLE PRECISION")
    connection.execute("ALTER TABLE vendas_rapidas ADD COLUMN desconto_valor DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (desconto_valor >= 0)")


def downgrade(connection):
    if connection.execute("SELECT 1 FROM vendas_rapidas WHERE desconto_valor > 0 LIMIT 1").fetchone():
        raise ValueError("Reversão recusada: existem vendas com desconto registrado.")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN desconto_valor")
    connection.execute("ALTER TABLE vendas_rapidas DROP COLUMN subtotal_bruto")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
