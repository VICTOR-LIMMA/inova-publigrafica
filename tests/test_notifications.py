"""Testes somente com banco temporário, sem tocar na produção."""
import json
import tempfile
import unittest
from pathlib import Path
from backend.database import initialize, database_connection
from backend.services import RecordService
from backend.routes import ApiRoutes, ApiError


class NotificationsTest(unittest.TestCase):
    def test_authenticated_snapshot_is_global_and_read_only(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'test.db'
            initialize(path)
            routes = ApiRoutes(RecordService(path))
            admin_id = routes.auth.create_user('Admin', 'admin', 'senha-segura', 'administrador')
            vendor_id = routes.auth.create_user('Atendimento', 'vendedor', 'senha-segura', 'vendedor')
            admin, _ = routes.auth.login('admin', 'senha-segura')
            vendor, _ = routes.auth.login('vendedor', 'senha-segura')
            with database_connection(path) as c:
                for id, kind in [('d1', 'Pedido'), ('b1', 'Orçamento')]:
                    c.execute('INSERT INTO registros VALUES (?,?,?,?,?,?,?)',
                              (id, 'documento', '1', 'Cliente', 'Arte-Final', '2026-10-10T12:00:00Z', json.dumps({'tipo': kind})))
                c.execute('INSERT INTO pedidos (id,numero,data_pedido,status,subtotal,total,saldo,criado_por,criado_em,atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?)',
                          ('s1', '2', '2026-10-10', 'Produção', 10, 10, 10, admin_id, '2026-10-10', '2026-10-10'))
            with self.assertRaises(ApiError) as caught:
                routes.dispatch('GET', ['api', 'notificacoes'])
            self.assertEqual(caught.exception.status, 401)
            status, first = routes.dispatch('GET', ['api', 'notificacoes'], token=vendor)
            self.assertEqual(status, 200)
            self.assertEqual(first, routes.dispatch('GET', ['api', 'notificacoes'], token=admin)[1])
            self.assertEqual({d['key'] for d in first['dados']}, {'documento:d1', 'pedido:s1'})
            self.assertNotIn('dados_json', first['dados'][0])
            with database_connection(path) as c:
                c.execute("UPDATE registros SET status='Produção' WHERE id='d1'")
                c.execute("UPDATE pedidos SET status='Pronto' WHERE id='s1'")
            updated = routes.dispatch('GET', ['api', 'notificacoes'], token=vendor)[1]
            self.assertEqual({d['key']: d['status'] for d in updated['dados']}, {'documento:d1':'Produção', 'pedido:s1':'Pronto'})
            self.assertEqual(updated, routes.dispatch('GET', ['api', 'notificacoes'], token=vendor)[1])
            with database_connection(path) as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM registros').fetchone()[0], 2)
                self.assertEqual(c.execute('SELECT COUNT(*) FROM pedidos').fetchone()[0], 1)

if __name__ == '__main__':
    unittest.main()
