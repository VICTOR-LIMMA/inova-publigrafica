"""Registra saídas do caixa com autoria preservada."""

VERSION = "017_cash_out"
RUN_ON_POSTGRES = True


def upgrade(connection) -> None:
    connection.execute(
        "CREATE TABLE IF NOT EXISTS saidas_caixa ("
        "id TEXT PRIMARY KEY, "
        "categoria TEXT NOT NULL CHECK (categoria IN ('Material Loja','Fornecedor','Motoboy','Adiantamentos')), "
        "descricao TEXT NOT NULL, "
        "valor DOUBLE PRECISION NOT NULL CHECK (valor > 0), "
        "data_saida TEXT NOT NULL, "
        "usuario_id TEXT REFERENCES usuarios(id) ON DELETE SET NULL, "
        "usuario_nome TEXT NOT NULL, "
        "criado_em TEXT NOT NULL)"
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_saidas_caixa_data ON saidas_caixa(data_saida)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_saidas_caixa_categoria_data ON saidas_caixa(categoria, data_saida)")


def downgrade(connection) -> None:
    if connection.execute("SELECT 1 FROM saidas_caixa LIMIT 1").fetchone():
        raise ValueError("Não é possível reverter a migração enquanto houver saídas registradas.")
    connection.execute("DROP TABLE IF EXISTS saidas_caixa")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
