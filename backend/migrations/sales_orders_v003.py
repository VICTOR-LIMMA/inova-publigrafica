"""Cria pedidos vendidos independentes dos documentos legados."""
import sqlite3
VERSION = "003_sales_orders"
def upgrade(c: sqlite3.Connection) -> None:
    c.executescript("""
    CREATE TABLE sequencia_pedidos (id INTEGER PRIMARY KEY CHECK(id=1), proximo_numero INTEGER NOT NULL CHECK(proximo_numero>=1));
    INSERT INTO sequencia_pedidos(id,proximo_numero) VALUES(1,1);
    CREATE TABLE pedidos (
      id TEXT PRIMARY KEY, numero TEXT NOT NULL UNIQUE, cliente_id TEXT, loja_id TEXT, vendedor_id TEXT, origem_orcamento_id TEXT,
      data_pedido TEXT NOT NULL, prazo_entrega TEXT, status TEXT NOT NULL, subtotal REAL NOT NULL, desconto_valor REAL NOT NULL DEFAULT 0,
      desconto_percentual REAL NOT NULL DEFAULT 0, total REAL NOT NULL, valor_pago REAL NOT NULL DEFAULT 0, saldo REAL NOT NULL,
      forma_pagamento TEXT, quantidade_parcelas INTEGER, data_vencimento TEXT, observacoes TEXT, criado_por TEXT,
      criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL, cancelado_em TEXT, motivo_cancelamento TEXT,
      FOREIGN KEY(cliente_id) REFERENCES clientes(id) ON DELETE RESTRICT
    );
    CREATE TABLE pedido_itens (
      id TEXT PRIMARY KEY, pedido_id TEXT NOT NULL, produto_id TEXT, descricao TEXT NOT NULL, quantidade REAL NOT NULL,
      unidade TEXT NOT NULL, largura REAL, altura REAL, area REAL, valor_unitario REAL NOT NULL, valor_total REAL NOT NULL,
      acabamento TEXT, observacoes TEXT, ordem INTEGER NOT NULL,
      FOREIGN KEY(pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE,
      FOREIGN KEY(produto_id) REFERENCES produtos(id) ON DELETE RESTRICT
    );
    CREATE TABLE pedido_alteracoes (id TEXT PRIMARY KEY, pedido_id TEXT NOT NULL, tipo TEXT NOT NULL, detalhes TEXT, criado_em TEXT NOT NULL, FOREIGN KEY(pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE);
    CREATE INDEX idx_pedidos_numero ON pedidos(numero); CREATE INDEX idx_pedidos_status_data ON pedidos(status,data_pedido); CREATE INDEX idx_pedido_itens_pedido ON pedido_itens(pedido_id);
    """)
def downgrade(c: sqlite3.Connection) -> None:
    c.executescript("DROP TABLE IF EXISTS pedido_alteracoes; DROP TABLE IF EXISTS pedido_itens; DROP TABLE IF EXISTS pedidos; DROP TABLE IF EXISTS sequencia_pedidos;")
    c.execute("DELETE FROM schema_migrations WHERE versao=?", (VERSION,))
