import unittest
import sqlite3
import tempfile
from pathlib import Path

from backend.database import _postgres_sql, initialize, MIGRATIONS
from backend.migrations import sequence_seed_v013


class PostgresCompatibilityTest(unittest.TestCase):
    def test_converte_placeholders_sqlite_e_nomeados(self):
        self.assertEqual(_postgres_sql("SELECT * FROM clientes WHERE id = ?"), "SELECT * FROM clientes WHERE id = %s")
        self.assertEqual(
            _postgres_sql("INSERT INTO vendas (id, nome) VALUES (:id, :nome)", named=True),
            "INSERT INTO vendas (id, nome) VALUES (%(id)s, %(nome)s)",
        )

    def test_preserva_cast_do_postgresql(self):
        self.assertEqual(_postgres_sql("SELECT CURRENT_TIMESTAMP::text"), "SELECT CURRENT_TIMESTAMP::text")

    def test_repara_sequencias_ausentes_sem_retroceder_contadores(self):
        self.assertIn(sequence_seed_v013, MIGRATIONS)
        self.assertTrue(sequence_seed_v013.RUN_ON_POSTGRES)
        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / "teste.db"
            initialize(database_path)
            with sqlite3.connect(database_path) as connection:
                connection.row_factory = sqlite3.Row
                connection.execute("DELETE FROM sequencias WHERE tipo IN ('pedido','os')")
                connection.execute("UPDATE sequencias SET proximo_numero=50 WHERE tipo='orcamento'")
                connection.execute("DELETE FROM sequencia_pedidos")
                records = [
                    ("budget", "documento", "000007", '{"tipo":"Orçamento"}'),
                    ("order", "documento", "000021", '{"tipo":"Pedido"}'),
                    ("service", "os", "000004", '{}'),
                ]
                connection.executemany(
                    "INSERT INTO registros (id,categoria,numero,cliente,status,atualizado_em,dados_json) "
                    "VALUES (?,?,?,'','','',?)", records,
                )
                connection.execute(
                    "INSERT INTO pedidos (id,numero,data_pedido,status,subtotal,total,saldo,criado_em,atualizado_em) "
                    "VALUES ('legacy','000005','2026-09-01','Aprovado',10,10,10,'','')"
                )
                sequence_seed_v013.upgrade(connection)
                sequence_seed_v013.upgrade(connection)
                counters = {row["tipo"]: row["proximo_numero"] for row in connection.execute("SELECT * FROM sequencias")}
                separate_order = connection.execute("SELECT proximo_numero FROM sequencia_pedidos WHERE id=1").fetchone()[0]
                original = connection.execute("SELECT numero,dados_json FROM registros WHERE id='order'").fetchone()
            self.assertEqual(counters, {"orcamento": 50, "pedido": 22, "os": 5})
            self.assertEqual(separate_order, 6)
            self.assertEqual((original["numero"], original["dados_json"]), ("000021", '{"tipo":"Pedido"}'))
