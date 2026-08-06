import sqlite3
VERSION='005_production_history'
def upgrade(c:sqlite3.Connection)->None:
 c.executescript("""
 CREATE TABLE historico_pedidos(id TEXT PRIMARY KEY,pedido_id TEXT NOT NULL,usuario_id TEXT,acao TEXT NOT NULL,campo TEXT,valor_anterior TEXT,valor_novo TEXT,observacao TEXT,criado_em TEXT NOT NULL,FOREIGN KEY(pedido_id) REFERENCES pedidos(id) ON DELETE RESTRICT,FOREIGN KEY(usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL);
 CREATE INDEX idx_historico_pedidos_pedido ON historico_pedidos(pedido_id,criado_em DESC);
 """)
def downgrade(c:sqlite3.Connection)->None:
 c.execute('DROP TABLE IF EXISTS historico_pedidos');c.execute('DELETE FROM schema_migrations WHERE versao=?',(VERSION,))
