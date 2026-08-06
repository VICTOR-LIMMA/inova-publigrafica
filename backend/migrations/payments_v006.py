import sqlite3
VERSION='006_payments'
def upgrade(c:sqlite3.Connection)->None:
 c.executescript("""
 CREATE TABLE pagamentos(id TEXT PRIMARY KEY,pedido_id TEXT NOT NULL,data_pagamento TEXT NOT NULL,valor REAL NOT NULL CHECK(valor>0),forma_pagamento TEXT NOT NULL,quantidade_parcelas INTEGER,observacao TEXT,recebido_por TEXT,criado_em TEXT NOT NULL,cancelado_em TEXT,motivo_cancelamento TEXT,FOREIGN KEY(pedido_id) REFERENCES pedidos(id) ON DELETE RESTRICT);
 CREATE INDEX idx_pagamentos_pedido ON pagamentos(pedido_id);CREATE INDEX idx_pagamentos_data ON pagamentos(data_pagamento);
 """)
def downgrade(c:sqlite3.Connection)->None:c.execute('DROP TABLE IF EXISTS pagamentos');c.execute('DELETE FROM schema_migrations WHERE versao=?',(VERSION,))
