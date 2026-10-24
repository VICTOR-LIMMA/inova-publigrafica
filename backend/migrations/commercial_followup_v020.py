"""Acompanhamento opt-in; não altera nem percorre documentos anteriores."""
VERSION = '020_commercial_followup'
RUN_ON_POSTGRES = True


def upgrade(c):
    c.execute('CREATE TABLE comercial_novos (documento_id TEXT PRIMARY KEY)')
    c.execute('''CREATE TABLE comercial_acompanhamentos (
        documento_id TEXT PRIMARY KEY, ciclo INTEGER NOT NULL, versao INTEGER NOT NULL,
        estado TEXT NOT NULL, motivo TEXT NOT NULL, etapa INTEGER NOT NULL,
        inicio TEXT NOT NULL, responsavel_id TEXT NOT NULL, responsavel_nome TEXT NOT NULL,
        datas_json TEXT NOT NULL)''')
    c.execute('''CREATE TABLE comercial_eventos (
        id TEXT PRIMARY KEY, documento_id TEXT NOT NULL, ciclo INTEGER NOT NULL,
        chave TEXT NOT NULL UNIQUE, assinatura TEXT NOT NULL, acao TEXT NOT NULL,
        etapa INTEGER, dados_json TEXT NOT NULL, usuario_id TEXT NOT NULL,
        usuario_nome TEXT NOT NULL, criado_em TEXT NOT NULL)''')
    c.execute('CREATE INDEX idx_comercial_eventos_doc ON comercial_eventos(documento_id,criado_em)')


def downgrade(c):
    if c.execute('SELECT 1 FROM comercial_eventos LIMIT 1').fetchone():
        raise ValueError('Reversão recusada: preserve o histórico comercial antes de remover a estrutura.')
    for table in ('comercial_eventos', 'comercial_acompanhamentos', 'comercial_novos'):
        c.execute('DROP TABLE '+table)
    c.execute('DELETE FROM schema_migrations WHERE versao=?', (VERSION,))
