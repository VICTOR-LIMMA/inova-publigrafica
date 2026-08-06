"""Adiciona clientes, categorias e produtos/serviços."""

from __future__ import annotations

import sqlite3


VERSION = "002_catalog"


def upgrade(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        CREATE TABLE clientes (
            id TEXT PRIMARY KEY,
            nome TEXT NOT NULL,
            nome_fantasia TEXT,
            tipo TEXT NOT NULL CHECK (tipo IN ('fisica', 'juridica')),
            documento TEXT,
            telefone TEXT,
            whatsapp TEXT,
            email TEXT,
            endereco TEXT,
            bairro TEXT,
            cidade TEXT,
            estado TEXT,
            cep TEXT,
            observacoes TEXT,
            ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
            criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE categorias (
            id TEXT PRIMARY KEY,
            nome TEXT NOT NULL UNIQUE,
            descricao TEXT,
            ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
            criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE produtos (
            id TEXT PRIMARY KEY,
            categoria_id TEXT NOT NULL,
            nome TEXT NOT NULL,
            descricao TEXT,
            unidade_venda TEXT NOT NULL CHECK (unidade_venda IN ('unidade', 'metro', 'metro_quadrado', 'centimetro', 'pacote', 'servico')),
            preco_padrao REAL NOT NULL DEFAULT 0 CHECK (preco_padrao >= 0),
            permite_medida INTEGER NOT NULL DEFAULT 0 CHECK (permite_medida IN (0, 1)),
            ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
            criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE RESTRICT
        );

        CREATE INDEX idx_clientes_nome ON clientes(nome);
        CREATE INDEX idx_clientes_documento ON clientes(documento);
        CREATE INDEX idx_categorias_nome ON categorias(nome);
        CREATE INDEX idx_produtos_nome ON produtos(nome);
        CREATE INDEX idx_produtos_categoria ON produtos(categoria_id);
        """
    )


def downgrade(connection: sqlite3.Connection) -> None:
    """Remove apenas as estruturas criadas por esta migração, na ordem das FKs."""
    connection.executescript(
        """
        DROP TABLE IF EXISTS produtos;
        DROP TABLE IF EXISTS categorias;
        DROP TABLE IF EXISTS clientes;
        """
    )
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
