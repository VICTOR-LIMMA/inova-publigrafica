import sqlite3
VERSION='007_dashboard_indexes'
def upgrade(c:sqlite3.Connection)->None:c.executescript('CREATE INDEX idx_pedidos_data_loja ON pedidos(data_pedido,loja_id);CREATE INDEX idx_pedidos_prazo_status ON pedidos(prazo_entrega,status);CREATE INDEX idx_pagamentos_data_valido ON pagamentos(data_pagamento,cancelado_em);')
def downgrade(c:sqlite3.Connection)->None:c.executescript('DROP INDEX IF EXISTS idx_pedidos_data_loja;DROP INDEX IF EXISTS idx_pedidos_prazo_status;DROP INDEX IF EXISTS idx_pagamentos_data_valido;');c.execute('DELETE FROM schema_migrations WHERE versao=?',(VERSION,))
