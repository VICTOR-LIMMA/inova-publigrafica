import unittest

from backend.database import _postgres_sql


class PostgresCompatibilityTest(unittest.TestCase):
    def test_converte_placeholders_sqlite_e_nomeados(self):
        self.assertEqual(_postgres_sql("SELECT * FROM clientes WHERE id = ?"), "SELECT * FROM clientes WHERE id = %s")
        self.assertEqual(
            _postgres_sql("INSERT INTO vendas (id, nome) VALUES (:id, :nome)", named=True),
            "INSERT INTO vendas (id, nome) VALUES (%(id)s, %(nome)s)",
        )

    def test_preserva_cast_do_postgresql(self):
        self.assertEqual(_postgres_sql("SELECT CURRENT_TIMESTAMP::text"), "SELECT CURRENT_TIMESTAMP::text")
