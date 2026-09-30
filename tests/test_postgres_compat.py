import unittest
import sqlite3
import tempfile
from pathlib import Path

from backend.database import _postgres_sql, initialize, MIGRATIONS
from backend.migrations import sequence_seed_v013, quick_sales_client_link_v014, product_minimum_v015, dashboard_goal_v016, cash_out_v017


class PostgresCompatibilityTest(unittest.TestCase):
    def test_migracao_de_saidas_e_reversivel_sem_apagar_lancamentos(self):
        self.assertIn(cash_out_v017, MIGRATIONS)
        self.assertTrue(cash_out_v017.RUN_ON_POSTGRES)
        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / 'teste.db'
            initialize(database_path)
            with sqlite3.connect(database_path) as connection:
                connection.execute(
                    "INSERT INTO usuarios (id,nome,login,senha_hash,perfil,ativo,criado_em,atualizado_em) "
                    "VALUES ('u','Isaac','isaac','hash','vendedor',1,'','')"
                )
                cash_out_v017.downgrade(connection)
                cash_out_v017.upgrade(connection)
                self.assertEqual(connection.execute("SELECT nome FROM usuarios WHERE id='u'").fetchone()[0], 'Isaac')
                connection.execute(
                    "INSERT INTO saidas_caixa VALUES ('s','Fornecedor','Papel',30,'2026-09-30','u','Isaac','')"
                )
                with self.assertRaises(ValueError):
                    cash_out_v017.downgrade(connection)

    def test_meta_diaria_tem_migracao_reversivel_para_postgres(self):
        self.assertIn(dashboard_goal_v016, MIGRATIONS)
        self.assertTrue(dashboard_goal_v016.RUN_ON_POSTGRES)
        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / 'teste.db'
            initialize(database_path)
            with sqlite3.connect(database_path) as connection:
                self.assertEqual(connection.execute(
                    "SELECT valor FROM dashboard_configuracao WHERE chave='meta_diaria'"
                ).fetchone()[0], 1000)
                connection.execute("UPDATE dashboard_configuracao SET valor=1500 WHERE chave='meta_diaria'")
                with self.assertRaises(ValueError):
                    dashboard_goal_v016.downgrade(connection)
                connection.execute("UPDATE dashboard_configuracao SET valor=1000 WHERE chave='meta_diaria'")
                dashboard_goal_v016.downgrade(connection)
                dashboard_goal_v016.upgrade(connection)
                self.assertEqual(connection.execute(
                    "SELECT valor FROM dashboard_configuracao WHERE chave='meta_diaria'"
                ).fetchone()[0], 1000)

    def test_preco_minimo_preserva_produtos_existentes(self):
        self.assertIn(product_minimum_v015, MIGRATIONS)
        self.assertTrue(product_minimum_v015.RUN_ON_POSTGRES)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'teste.db'
            initialize(path)
            with sqlite3.connect(path) as connection:
                connection.execute("INSERT INTO categorias (id,nome) VALUES ('c','Banners')")
                connection.execute("INSERT INTO produtos (id,categoria_id,nome,unidade_venda,preco_padrao) VALUES ('p','c','Lona','metro_quadrado',100)")
                product_minimum_v015.downgrade(connection)
                product_minimum_v015.upgrade(connection)
                self.assertEqual(connection.execute("SELECT preco_minimo FROM produtos WHERE id='p'").fetchone()[0], 45)
                connection.execute("UPDATE produtos SET preco_minimo=70 WHERE id='p'")
                with self.assertRaises(ValueError):
                    product_minimum_v015.downgrade(connection)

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

    def test_vinculo_do_cliente_preserva_vendas_antigas_na_migracao(self):
        self.assertIn(quick_sales_client_link_v014, MIGRATIONS)
        self.assertTrue(quick_sales_client_link_v014.RUN_ON_POSTGRES)
        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / "teste.db"
            initialize(database_path)
            with sqlite3.connect(database_path) as connection:
                connection.execute("INSERT INTO usuarios (id,nome,login,senha_hash,perfil,ativo,criado_em,atualizado_em) VALUES ('u','Admin','admin','hash','administrador',1,'','')")
                connection.execute("INSERT INTO vendas_rapidas (id,descricao,valor_vendido,valor_pago,vendedor,usuario_id,data_venda,criado_em,loja,cliente_nome) VALUES ('v','Xerox',3,3,'Admin','u','2026-09-28','','Loja G1','Cliente Balcão')")
                quick_sales_client_link_v014.downgrade(connection)
                quick_sales_client_link_v014.upgrade(connection)
                sale = connection.execute("SELECT cliente_nome,cliente_id FROM vendas_rapidas WHERE id='v'").fetchone()
                self.assertEqual(sale, ('Cliente Balcão', None))
                connection.execute("INSERT INTO clientes (id,nome,tipo,ativo) VALUES ('c','Maria','fisica',1)")
                connection.execute("UPDATE vendas_rapidas SET cliente_id='c' WHERE id='v'")
                with self.assertRaises(ValueError):
                    quick_sales_client_link_v014.downgrade(connection)
