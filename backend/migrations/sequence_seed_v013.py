"""Repara sequências vazias no PostgreSQL sem retroceder números já reservados."""

from .number_sequences_v001 import SEQUENCE_TYPES, _integer_number, _sequence_type


VERSION = "013_sequence_seed"
RUN_ON_POSTGRES = True


def upgrade(connection) -> None:
    greatest = {sequence_type: 0 for sequence_type in SEQUENCE_TYPES}
    for row in connection.execute("SELECT categoria, numero, dados_json FROM registros"):
        number = _integer_number(row["numero"])
        if number is not None:
            sequence_type = _sequence_type(row["categoria"], row["dados_json"])
            greatest[sequence_type] = max(greatest[sequence_type], number)

    for sequence_type, number in greatest.items():
        connection.execute(
            """INSERT INTO sequencias (tipo, proximo_numero) VALUES (?, ?)
               ON CONFLICT(tipo) DO UPDATE SET proximo_numero =
               CASE WHEN sequencias.proximo_numero < excluded.proximo_numero
                    THEN excluded.proximo_numero ELSE sequencias.proximo_numero END""",
            (sequence_type, number + 1),
        )

    greatest_order = 0
    for row in connection.execute("SELECT numero FROM pedidos"):
        number = _integer_number(row["numero"])
        if number is not None:
            greatest_order = max(greatest_order, number)
    connection.execute(
        """INSERT INTO sequencia_pedidos (id, proximo_numero) VALUES (1, ?)
           ON CONFLICT(id) DO UPDATE SET proximo_numero =
           CASE WHEN sequencia_pedidos.proximo_numero < excluded.proximo_numero
                THEN excluded.proximo_numero ELSE sequencia_pedidos.proximo_numero END""",
        (greatest_order + 1,),
    )


def downgrade(connection) -> None:
    # Os contadores são monotônicos: removê-los permitiria repetir números já usados.
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
