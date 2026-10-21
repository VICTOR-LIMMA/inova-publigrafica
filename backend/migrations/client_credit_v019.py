"""Crédito manual em centavos; nenhuma conversão de saldos históricos."""
VERSION = '019_client_credit'
RUN_ON_POSTGRES = True

def upgrade(c):
    c.execute('''CREATE TABLE cliente_creditos (
        id TEXT PRIMARY KEY, cliente_id TEXT NOT NULL, tipo TEXT NOT NULL,
        centavos BIGINT NOT NULL CHECK (centavos != 0), motivo TEXT NOT NULL,
        usuario_id TEXT NOT NULL, usuario_nome TEXT NOT NULL, criado_em TEXT NOT NULL,
        origem TEXT, pedido_id TEXT, pedido_numero TEXT,
        chave TEXT NOT NULL UNIQUE, assinatura TEXT NOT NULL)''')
    c.execute('CREATE INDEX idx_credito_cliente ON cliente_creditos(cliente_id,criado_em)')
    c.execute('CREATE INDEX idx_credito_pedido ON cliente_creditos(origem,pedido_id)')
    c.execute('ALTER TABLE pedidos ADD COLUMN credito_utilizado DOUBLE PRECISION NOT NULL DEFAULT 0')

def downgrade(c):
    if c.execute('SELECT 1 FROM cliente_creditos LIMIT 1').fetchone():
        raise ValueError('Existem movimentações de crédito; reversão recusada para preservar o histórico.')
    c.execute('DROP TABLE cliente_creditos')
    c.execute('ALTER TABLE pedidos DROP COLUMN credito_utilizado')
    c.execute('DELETE FROM schema_migrations WHERE versao=?',(VERSION,))
