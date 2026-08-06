import sqlite3
VERSION='004_auth'
def upgrade(c:sqlite3.Connection)->None:
 c.executescript("""
 CREATE TABLE lojas(id TEXT PRIMARY KEY,nome TEXT NOT NULL,codigo TEXT NOT NULL UNIQUE,endereco TEXT,telefone TEXT,ativo INTEGER NOT NULL DEFAULT 1,criado_em TEXT NOT NULL,atualizado_em TEXT NOT NULL);
 CREATE TABLE usuarios(id TEXT PRIMARY KEY,nome TEXT NOT NULL,login TEXT NOT NULL UNIQUE,senha_hash TEXT NOT NULL,perfil TEXT NOT NULL CHECK(perfil IN ('administrador','gerente','vendedor','producao')),loja_id TEXT,ativo INTEGER NOT NULL DEFAULT 1,ultimo_acesso TEXT,criado_em TEXT NOT NULL,atualizado_em TEXT NOT NULL,FOREIGN KEY(loja_id) REFERENCES lojas(id));
 CREATE TABLE sessoes(id TEXT PRIMARY KEY,usuario_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,expira_em TEXT NOT NULL,criado_em TEXT NOT NULL,FOREIGN KEY(usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE);
 CREATE TABLE tentativas_login(login TEXT PRIMARY KEY,quantidade INTEGER NOT NULL,primeira_em TEXT NOT NULL,bloqueado_ate TEXT);
 CREATE INDEX idx_usuarios_loja ON usuarios(loja_id); CREATE INDEX idx_sessoes_token ON sessoes(token_hash);
 """)
def downgrade(c:sqlite3.Connection)->None:
 c.executescript('DROP TABLE IF EXISTS tentativas_login;DROP TABLE IF EXISTS sessoes;DROP TABLE IF EXISTS usuarios;DROP TABLE IF EXISTS lojas;')
 c.execute('DELETE FROM schema_migrations WHERE versao=?',(VERSION,))
