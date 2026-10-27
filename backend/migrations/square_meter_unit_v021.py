"""Acrescenta unidade de venda sem alterar produtos existentes ou seus identificadores."""
import re
import sqlite3

VERSION = "021_square_meter_unit"
RUN_ON_POSTGRES = True
SQLITE_FOREIGN_KEYS_OFF = True


def _rebuild_sqlite(connection, reverse=False):
    if connection.execute("PRAGMA foreign_keys").fetchone()[0]:
        raise ValueError("A migração precisa da transação exclusiva sem validação intermediária de referências.")
    definition = connection.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='produtos'").fetchone()[0]
    indexes = [row[0] for row in connection.execute("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='produtos' AND sql IS NOT NULL")]
    if reverse:
        definition = definition.replace("'metro_quadrado_unitario', ", "")
    else:
        definition = definition.replace("'metro_quadrado',", "'metro_quadrado_unitario', 'metro_quadrado',")
    definition = re.sub(r'CREATE TABLE ["`\[]?produtos["`\]]?', "CREATE TABLE produtos_square_unit_tmp", definition, count=1, flags=re.I)
    connection.execute(definition)
    columns = ','.join(row[1] for row in connection.execute("PRAGMA table_info(produtos)"))
    connection.execute(f"INSERT INTO produtos_square_unit_tmp ({columns}) SELECT {columns} FROM produtos")
    connection.execute("DROP TABLE produtos")
    connection.execute("ALTER TABLE produtos_square_unit_tmp RENAME TO produtos")
    for statement in indexes:
        connection.execute(statement)


def upgrade(connection):
    if isinstance(connection, sqlite3.Connection):
        _rebuild_sqlite(connection)
    else:
        connection.execute("ALTER TABLE produtos DROP CONSTRAINT produtos_unidade_venda_check")
        connection.execute("ALTER TABLE produtos ADD CONSTRAINT produtos_unidade_venda_check CHECK (unidade_venda IN ('unidade','metro','metro_linear','metro_quadrado','metro_quadrado_unitario','centimetro','pacote','servico'))")
    connection.execute("ALTER TABLE pedido_itens ADD COLUMN preco_m2 DOUBLE PRECISION")


def downgrade(connection):
    if (connection.execute("SELECT 1 FROM produtos WHERE unidade_venda='metro_quadrado_unitario' LIMIT 1").fetchone()
        or connection.execute("SELECT 1 FROM pedido_itens WHERE unidade='metro_quadrado_unitario' LIMIT 1").fetchone()):
        raise ValueError("Reversão recusada: existem produtos ou pedidos que utilizam esta modalidade.")
    connection.execute("ALTER TABLE pedido_itens DROP COLUMN preco_m2")
    if isinstance(connection, sqlite3.Connection):
        _rebuild_sqlite(connection, reverse=True)
    else:
        connection.execute("ALTER TABLE produtos DROP CONSTRAINT produtos_unidade_venda_check")
        connection.execute("ALTER TABLE produtos ADD CONSTRAINT produtos_unidade_venda_check CHECK (unidade_venda IN ('unidade','metro','metro_linear','metro_quadrado','centimetro','pacote','servico'))")
    connection.execute("DELETE FROM schema_migrations WHERE versao=?", (VERSION,))
