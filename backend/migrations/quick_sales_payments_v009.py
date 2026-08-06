"""Complementa vendas rápidas com loja e lançamentos de pagamento auditáveis."""

import sqlite3
from uuid import uuid4


VERSION = "009_quick_sales_payments"


def upgrade(connection: sqlite3.Connection) -> None:
    connection.execute("ALTER TABLE vendas_rapidas ADD COLUMN loja TEXT NOT NULL DEFAULT 'Não informado'")
    connection.executescript(
        """
        CREATE TABLE vendas_rapidas_pagamentos (
            id TEXT PRIMARY KEY,
            venda_rapida_id TEXT NOT NULL,
            valor REAL NOT NULL CHECK(valor > 0),
            forma_pagamento TEXT NOT NULL,
            recebido_por TEXT NOT NULL,
            criado_em TEXT NOT NULL,
            cancelado_em TEXT,
            motivo_cancelamento TEXT,
            FOREIGN KEY(venda_rapida_id) REFERENCES vendas_rapidas(id) ON DELETE RESTRICT,
            FOREIGN KEY(recebido_por) REFERENCES usuarios(id) ON DELETE RESTRICT
        );
        CREATE INDEX idx_vendas_rapidas_loja_data ON vendas_rapidas(loja, data_venda DESC);
        CREATE INDEX idx_vendas_rapidas_pagamentos_venda ON vendas_rapidas_pagamentos(venda_rapida_id);
        """
    )
    rows = connection.execute(
        "SELECT id, valor_pago, usuario_id, criado_em FROM vendas_rapidas WHERE valor_pago > 0"
    ).fetchall()
    for row in rows:
        connection.execute(
            """INSERT INTO vendas_rapidas_pagamentos
            (id,venda_rapida_id,valor,forma_pagamento,recebido_por,criado_em)
            VALUES (?,?,?,?,?,?)""",
            (str(uuid4()), row["id"], row["valor_pago"], "Não informado", row["usuario_id"], row["criado_em"]),
        )


def downgrade(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        DROP TABLE IF EXISTS vendas_rapidas_pagamentos;
        DROP INDEX IF EXISTS idx_vendas_rapidas_loja_data;
        CREATE TABLE vendas_rapidas_reversa (
            id TEXT PRIMARY KEY,
            descricao TEXT NOT NULL,
            valor_vendido REAL NOT NULL CHECK (valor_vendido > 0),
            valor_pago REAL NOT NULL CHECK (valor_pago >= 0 AND valor_pago <= valor_vendido),
            vendedor TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            data_venda TEXT NOT NULL,
            criado_em TEXT NOT NULL,
            FOREIGN KEY(usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT
        );
        INSERT INTO vendas_rapidas_reversa
        (id,descricao,valor_vendido,valor_pago,vendedor,usuario_id,data_venda,criado_em)
        SELECT id,descricao,valor_vendido,valor_pago,vendedor,usuario_id,data_venda,criado_em FROM vendas_rapidas;
        DROP TABLE vendas_rapidas;
        ALTER TABLE vendas_rapidas_reversa RENAME TO vendas_rapidas;
        CREATE INDEX idx_vendas_rapidas_data ON vendas_rapidas(data_venda DESC);
        CREATE INDEX idx_vendas_rapidas_usuario ON vendas_rapidas(usuario_id, data_venda DESC);
        """
    )
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
