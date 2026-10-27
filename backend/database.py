"""Conexões SQLite locais e PostgreSQL para publicação, com API compatível."""

from __future__ import annotations

import sqlite3
import re
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from .migrations import quick_sales_discount_v022, square_meter_unit_v021, commercial_followup_v020, client_credit_v019, linear_meter_v018, auth_v004, cash_out_v017, catalog_v002, dashboard_goal_v016, dashboard_indexes_v007, number_sequences_v001, order_statuses_v011, payments_v006, product_minimum_v015, production_history_v005, quick_sales_cancellation_v010, quick_sales_client_link_v014, quick_sales_customer_v012, quick_sales_payments_v009, quick_sales_v008, sales_orders_v003, sequence_seed_v013


SCHEMA = """
CREATE TABLE IF NOT EXISTS registros (
    id TEXT PRIMARY KEY,
    categoria TEXT NOT NULL CHECK (categoria IN ('documento', 'os')),
    numero TEXT NOT NULL,
    cliente TEXT,
    status TEXT,
    atualizado_em TEXT NOT NULL,
    dados_json TEXT NOT NULL
)
"""

POSTGRES_SCHEMA = """
CREATE TABLE IF NOT EXISTS schema_migrations (versao TEXT PRIMARY KEY, aplicada_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text);
CREATE TABLE IF NOT EXISTS registros (id TEXT PRIMARY KEY, categoria TEXT NOT NULL CHECK (categoria IN ('documento','os')), numero TEXT NOT NULL, cliente TEXT, status TEXT, atualizado_em TEXT NOT NULL, dados_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sequencias (tipo TEXT PRIMARY KEY CHECK (tipo IN ('orcamento','pedido','os')), proximo_numero INTEGER NOT NULL CHECK (proximo_numero >= 1));
CREATE TABLE IF NOT EXISTS clientes (id TEXT PRIMARY KEY, nome TEXT NOT NULL, nome_fantasia TEXT, tipo TEXT NOT NULL CHECK (tipo IN ('fisica','juridica')), documento TEXT, telefone TEXT, whatsapp TEXT, email TEXT, endereco TEXT, bairro TEXT, cidade TEXT, estado TEXT, cep TEXT, observacoes TEXT, ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)), criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text, atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text);
CREATE TABLE IF NOT EXISTS categorias (id TEXT PRIMARY KEY, nome TEXT NOT NULL UNIQUE, descricao TEXT, ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)), criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text, atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text);
CREATE TABLE IF NOT EXISTS produtos (id TEXT PRIMARY KEY, categoria_id TEXT NOT NULL REFERENCES categorias(id) ON DELETE RESTRICT, nome TEXT NOT NULL, descricao TEXT, unidade_venda TEXT NOT NULL CHECK (unidade_venda IN ('unidade','metro','metro_quadrado','centimetro','pacote','servico')), preco_padrao DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (preco_padrao >= 0), permite_medida INTEGER NOT NULL DEFAULT 0 CHECK (permite_medida IN (0,1)), ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0,1)), criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text, atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::text);
CREATE TABLE IF NOT EXISTS lojas (id TEXT PRIMARY KEY, nome TEXT NOT NULL, codigo TEXT NOT NULL UNIQUE, endereco TEXT, telefone TEXT, ativo INTEGER NOT NULL DEFAULT 1, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usuarios (id TEXT PRIMARY KEY, nome TEXT NOT NULL, login TEXT NOT NULL UNIQUE, senha_hash TEXT NOT NULL, perfil TEXT NOT NULL CHECK(perfil IN ('administrador','gerente','vendedor','producao')), loja_id TEXT REFERENCES lojas(id), ativo INTEGER NOT NULL DEFAULT 1, ultimo_acesso TEXT, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessoes (id TEXT PRIMARY KEY, usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, expira_em TEXT NOT NULL, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tentativas_login (login TEXT PRIMARY KEY, quantidade INTEGER NOT NULL, primeira_em TEXT NOT NULL, bloqueado_ate TEXT);
CREATE TABLE IF NOT EXISTS sequencia_pedidos (id INTEGER PRIMARY KEY CHECK(id=1), proximo_numero INTEGER NOT NULL CHECK(proximo_numero>=1));
CREATE TABLE IF NOT EXISTS pedidos (id TEXT PRIMARY KEY, numero TEXT NOT NULL UNIQUE, cliente_id TEXT REFERENCES clientes(id) ON DELETE RESTRICT, loja_id TEXT, vendedor_id TEXT, origem_orcamento_id TEXT, data_pedido TEXT NOT NULL, prazo_entrega TEXT, status TEXT NOT NULL, subtotal DOUBLE PRECISION NOT NULL, desconto_valor DOUBLE PRECISION NOT NULL DEFAULT 0, desconto_percentual DOUBLE PRECISION NOT NULL DEFAULT 0, total DOUBLE PRECISION NOT NULL, valor_pago DOUBLE PRECISION NOT NULL DEFAULT 0, saldo DOUBLE PRECISION NOT NULL, forma_pagamento TEXT, quantidade_parcelas INTEGER, data_vencimento TEXT, observacoes TEXT, criado_por TEXT, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL, cancelado_em TEXT, motivo_cancelamento TEXT);
CREATE TABLE IF NOT EXISTS pedido_itens (id TEXT PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE, produto_id TEXT REFERENCES produtos(id) ON DELETE RESTRICT, descricao TEXT NOT NULL, quantidade DOUBLE PRECISION NOT NULL, unidade TEXT NOT NULL, largura DOUBLE PRECISION, altura DOUBLE PRECISION, area DOUBLE PRECISION, valor_unitario DOUBLE PRECISION NOT NULL, valor_total DOUBLE PRECISION NOT NULL, acabamento TEXT, observacoes TEXT, ordem INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pedido_alteracoes (id TEXT PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE, tipo TEXT NOT NULL, detalhes TEXT, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS historico_pedidos (id TEXT PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos(id) ON DELETE RESTRICT, usuario_id TEXT REFERENCES usuarios(id) ON DELETE SET NULL, acao TEXT NOT NULL, campo TEXT, valor_anterior TEXT, valor_novo TEXT, observacao TEXT, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pagamentos (id TEXT PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos(id) ON DELETE RESTRICT, data_pagamento TEXT NOT NULL, valor DOUBLE PRECISION NOT NULL CHECK(valor>0), forma_pagamento TEXT NOT NULL, quantidade_parcelas INTEGER, observacao TEXT, recebido_por TEXT, criado_em TEXT NOT NULL, cancelado_em TEXT, motivo_cancelamento TEXT);
CREATE TABLE IF NOT EXISTS vendas_rapidas (id TEXT PRIMARY KEY, descricao TEXT NOT NULL, valor_vendido DOUBLE PRECISION NOT NULL CHECK(valor_vendido>0), valor_pago DOUBLE PRECISION NOT NULL CHECK(valor_pago>=0 AND valor_pago<=valor_vendido), vendedor TEXT NOT NULL, usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT, data_venda TEXT NOT NULL, criado_em TEXT NOT NULL, loja TEXT NOT NULL DEFAULT 'Não informado', cancelado_em TEXT, motivo_cancelamento TEXT, cancelado_por TEXT REFERENCES usuarios(id));
CREATE TABLE IF NOT EXISTS vendas_rapidas_pagamentos (id TEXT PRIMARY KEY, venda_rapida_id TEXT NOT NULL REFERENCES vendas_rapidas(id) ON DELETE RESTRICT, valor DOUBLE PRECISION NOT NULL CHECK(valor>0), forma_pagamento TEXT NOT NULL, recebido_por TEXT NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT, criado_em TEXT NOT NULL, cancelado_em TEXT, motivo_cancelamento TEXT);
CREATE INDEX IF NOT EXISTS idx_registros_categoria_atualizado ON registros(categoria, atualizado_em DESC);
CREATE INDEX IF NOT EXISTS idx_clientes_nome ON clientes(nome); CREATE INDEX IF NOT EXISTS idx_clientes_documento ON clientes(documento); CREATE INDEX IF NOT EXISTS idx_categorias_nome ON categorias(nome); CREATE INDEX IF NOT EXISTS idx_produtos_nome ON produtos(nome); CREATE INDEX IF NOT EXISTS idx_produtos_categoria ON produtos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_loja ON usuarios(loja_id); CREATE INDEX IF NOT EXISTS idx_sessoes_token ON sessoes(token_hash); CREATE INDEX IF NOT EXISTS idx_pedidos_numero ON pedidos(numero); CREATE INDEX IF NOT EXISTS idx_pedidos_status_data ON pedidos(status,data_pedido); CREATE INDEX IF NOT EXISTS idx_pedido_itens_pedido ON pedido_itens(pedido_id); CREATE INDEX IF NOT EXISTS idx_historico_pedidos_pedido ON historico_pedidos(pedido_id,criado_em DESC); CREATE INDEX IF NOT EXISTS idx_pagamentos_pedido ON pagamentos(pedido_id); CREATE INDEX IF NOT EXISTS idx_pagamentos_data ON pagamentos(data_pagamento); CREATE INDEX IF NOT EXISTS idx_pedidos_data_loja ON pedidos(data_pedido,loja_id); CREATE INDEX IF NOT EXISTS idx_pedidos_prazo_status ON pedidos(prazo_entrega,status); CREATE INDEX IF NOT EXISTS idx_pagamentos_data_valido ON pagamentos(data_pagamento,cancelado_em); CREATE INDEX IF NOT EXISTS idx_vendas_rapidas_data ON vendas_rapidas(data_venda DESC); CREATE INDEX IF NOT EXISTS idx_vendas_rapidas_usuario ON vendas_rapidas(usuario_id,data_venda DESC); CREATE INDEX IF NOT EXISTS idx_vendas_rapidas_loja_data ON vendas_rapidas(loja,data_venda DESC); CREATE INDEX IF NOT EXISTS idx_vendas_rapidas_pagamentos_venda ON vendas_rapidas_pagamentos(venda_rapida_id); CREATE INDEX IF NOT EXISTS idx_vendas_rapidas_cancelamento ON vendas_rapidas(cancelado_em);
"""

MIGRATIONS = (number_sequences_v001, catalog_v002, sales_orders_v003, auth_v004, production_history_v005, payments_v006, dashboard_indexes_v007, quick_sales_v008, quick_sales_payments_v009, quick_sales_cancellation_v010, order_statuses_v011, quick_sales_customer_v012, sequence_seed_v013, quick_sales_client_link_v014, product_minimum_v015, dashboard_goal_v016, cash_out_v017, linear_meter_v018, client_credit_v019, commercial_followup_v020, square_meter_unit_v021, quick_sales_discount_v022)


def is_postgres(target: Path | str) -> bool:
    return isinstance(target, str) and target.startswith(("postgres://", "postgresql://"))


class CompatRow(dict):
    """Linha que aceita tanto acesso por coluna quanto por índice, como sqlite3.Row."""
    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


class PostgresCursor:
    def __init__(self, cursor): self.cursor = cursor
    @property
    def rowcount(self): return self.cursor.rowcount
    def fetchone(self):
        row = self.cursor.fetchone()
        return CompatRow(row) if row is not None else None
    def fetchall(self): return [CompatRow(row) for row in self.cursor.fetchall()]
    def __iter__(self): return iter(self.fetchall())


class PostgresConnection:
    def __init__(self, connection): self.connection = connection
    def execute(self, query: str, params: tuple | list = ()):
        if query.strip().upper().startswith("BEGIN IMMEDIATE"):
            return PostgresCursor(self.connection.cursor())
        cursor = self.connection.cursor()
        cursor.execute(_postgres_sql(query, named=isinstance(params, dict)), params)
        return PostgresCursor(cursor)
    def executemany(self, query: str, params):
        cursor = self.connection.cursor(); cursor.executemany(_postgres_sql(query), params); return PostgresCursor(cursor)
    def commit(self): self.connection.commit()
    def rollback(self): self.connection.rollback()
    def close(self): self.connection.close()


def _postgres_sql(query: str, named: bool = False) -> str:
    """Os serviços existentes usam placeholders SQLite; psycopg usa %s."""
    result, quoted, index = [], False, 0
    while index < len(query):
        char = query[index]
        if char == "'":
            result.append(char)
            if quoted and index + 1 < len(query) and query[index + 1] == "'":
                result.append("'"); index += 2; continue
            quoted = not quoted
        elif char == "?" and not quoted:
            result.append("%s")
        else:
            result.append(char)
        index += 1
    translated = "".join(result)
    if named:
        # SQLite aceita :nome; psycopg aceita %(nome)s. O lookbehind preserva ::text do PostgreSQL.
        translated = re.sub(r"(?<!:):([A-Za-z_][A-Za-z0-9_]*)", r"%(\1)s", translated)
    return translated


def connect(target: Path | str):
    if is_postgres(target):
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as error:
            raise RuntimeError("Instale as dependências com: pip install -r requirements.txt") from error
        return PostgresConnection(psycopg.connect(target, row_factory=dict_row, connect_timeout=10))
    connection = sqlite3.connect(target, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    return connection


@contextmanager
def database_connection(target: Path | str) -> Iterator[Any]:
    connection = connect(target)
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize(target: Path | str) -> None:
    if is_postgres(target):
        with database_connection(target) as connection:
            for statement in (part.strip() for part in POSTGRES_SCHEMA.split(";") if part.strip()):
                connection.execute(statement)
            for migration in MIGRATIONS:
                if getattr(migration, "RUN_ON_POSTGRES", False):
                    applied = connection.execute("SELECT 1 FROM schema_migrations WHERE versao = ?", (migration.VERSION,)).fetchone()
                    if applied is None:
                        migration.upgrade(connection)
                        connection.execute("INSERT INTO schema_migrations (versao) VALUES (?)", (migration.VERSION,))
                else:
                    connection.execute("INSERT INTO schema_migrations (versao) VALUES (?) ON CONFLICT (versao) DO NOTHING", (migration.VERSION,))
        return
    assert isinstance(target, Path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with database_connection(target) as connection:
        connection.execute(SCHEMA)
        connection.execute("CREATE INDEX IF NOT EXISTS idx_registros_categoria_atualizado ON registros (categoria, atualizado_em DESC)")
        _apply_migrations(connection)


def _apply_migrations(connection: sqlite3.Connection) -> None:
    connection.execute("CREATE TABLE IF NOT EXISTS schema_migrations (versao TEXT PRIMARY KEY, aplicada_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)")
    for migration in MIGRATIONS:
        applied = connection.execute("SELECT 1 FROM schema_migrations WHERE versao = ?", (migration.VERSION,)).fetchone()
        if applied is None:
            rebuild = getattr(migration, "SQLITE_FOREIGN_KEYS_OFF", False)
            if rebuild:
                connection.commit()
                connection.execute("PRAGMA foreign_keys=OFF")
                connection.execute("BEGIN IMMEDIATE")
            try:
                migration.upgrade(connection)
                connection.execute("INSERT INTO schema_migrations (versao) VALUES (?)", (migration.VERSION,))
                if rebuild:
                    if connection.execute("PRAGMA foreign_key_check").fetchone():
                        raise ValueError("A migração produziria referências inválidas.")
                    connection.commit()
            except Exception:
                if rebuild:
                    connection.rollback()
                raise
            finally:
                if rebuild:
                    connection.execute("PRAGMA foreign_keys=ON")

