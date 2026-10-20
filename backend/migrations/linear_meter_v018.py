"""Modalidade linear independente do antigo Metro; preserva produtos e referências."""
import sqlite3
import re

VERSION = "018_linear_meter"
RUN_ON_POSTGRES = True
SQLITE_FOREIGN_KEYS_OFF = True


def _rebuild_sqlite(connection, reverse=False):
    if connection.execute("PRAGMA foreign_keys").fetchone()[0]:
        raise ValueError("A migração deve executar com as referências suspensas em transação exclusiva.")
    definition = connection.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='produtos'").fetchone()[0]
    indexes = [row[0] for row in connection.execute("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='produtos' AND sql IS NOT NULL")]
    if reverse:
        definition = definition.replace("'metro_linear', ", "")
    else:
        definition = definition.replace("'metro'", "'metro_linear', 'metro'")
    definition = re.sub(r'CREATE TABLE ["`\[]?produtos["`\]]?', "CREATE TABLE produtos_linear_tmp", definition, count=1, flags=re.I)
    connection.execute(definition)
    columns = ','.join(row[1] for row in connection.execute("PRAGMA table_info(produtos)"))
    connection.execute(f"INSERT INTO produtos_linear_tmp ({columns}) SELECT {columns} FROM produtos")
    connection.execute("DROP TABLE produtos")
    connection.execute("ALTER TABLE produtos_linear_tmp RENAME TO produtos")
    for statement in indexes:
        connection.execute(statement)


def upgrade(connection):
    if isinstance(connection, sqlite3.Connection):
        _rebuild_sqlite(connection)
    else:
        connection.execute("ALTER TABLE produtos DROP CONSTRAINT produtos_unidade_venda_check")
        connection.execute("ALTER TABLE produtos ADD CONSTRAINT produtos_unidade_venda_check CHECK (unidade_venda IN ('unidade','metro','metro_quadrado','metro_linear','centimetro','pacote','servico'))")
    connection.execute("ALTER TABLE produtos ADD COLUMN largura_faixa_cm DOUBLE PRECISION CHECK (largura_faixa_cm > 0)")


def downgrade(connection):
    if connection.execute("SELECT 1 FROM produtos WHERE unidade_venda='metro_linear' OR largura_faixa_cm IS NOT NULL LIMIT 1").fetchone():
        raise ValueError("Existem produtos com configuração linear; reversão recusada para preservar os dados.")
    connection.execute("ALTER TABLE produtos DROP COLUMN largura_faixa_cm")
    if isinstance(connection, sqlite3.Connection):
        _rebuild_sqlite(connection, reverse=True)
    else:
        connection.execute("ALTER TABLE produtos DROP CONSTRAINT produtos_unidade_venda_check")
        connection.execute("ALTER TABLE produtos ADD CONSTRAINT produtos_unidade_venda_check CHECK (unidade_venda IN ('unidade','metro','metro_quadrado','centimetro','pacote','servico'))")
    connection.execute("DELETE FROM schema_migrations WHERE versao=?", (VERSION,))
