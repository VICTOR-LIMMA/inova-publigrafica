"""Conferência diária: pagamentos reais, autoria e acesso somente de leitura."""
import json
import sqlite3
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

from tests import test_api
from backend.payment_dates import local_today


class DashboardReceiptsTest(unittest.TestCase):
    setUp = test_api.ApiTestCase.setUp
    tearDown = test_api.ApiTestCase.tearDown
    request = test_api.ApiTestCase.request

    def order(self, **extra):
        return self.request('/api/pedidos', 'POST', {
            'data_pedido': '2020-01-01',
            'itens': [{'descricao': 'Banner', 'quantidade': 1, 'valor_unitario': 100}], **extra,
        })[1]

    def conference(self, day=None, extra=''):
        return self.request('/api/dashboard/recebimentos?dia=' + (day or local_today()) + extra)[1]

    def test_mixed_payments_shared_scope_and_financial_totals(self):
        today = local_today()
        order = self.order()
        self.order(data_pedido=today)  # Sem pagamento: não entra na conferência.
        self.request(f"/api/pagamentos/{order['id']}", 'POST', {'valor': 20, 'forma_pagamento': 'PIX'})
        actor_id = self.auth.create_user('Beatriz', 'b', 'senha-segura', 'vendedor')
        admin_token = self.token
        self.token, _ = self.auth.login('b', 'senha-segura')
        self.request(f"/api/pagamentos/{order['id']}", 'POST', {'valor': 30, 'forma_pagamento': 'cartao_credito',
                     'recebido_por': 'forged', 'criado_em': '2000-01-01T00:00:00Z'})
        sale = self.request('/api/vendas-rapidas', 'POST', {'descricao': 'Cópias', 'valor_vendido': 15,
                            'forma_pagamento': 'PIX', 'loja': 'Loja G1'})[1]
        b = self.conference()
        self.token = admin_token
        a = self.conference()
        self.assertEqual(a, b)
        self.assertEqual((a['quantidade'], a['total']), (3, 65))
        payment = next(row for row in a['itens'] if row['valor'] == 30)
        self.assertEqual((payment['responsavel_id'], payment['responsavel_nome']), (actor_id, 'Beatriz'))
        self.assertEqual(payment['data_registro'], today)
        self.assertRegex(payment['horario'], r'^\d{2}:\d{2}:\d{2}$')
        self.assertEqual(sum(x['total'] for x in a['por_forma']), 65)
        for filters in ['', '&loja=Loja%20G1', '&vendedor=' + actor_id, '&status=Produ%C3%A7%C3%A3o']:
            dashboard = self.request(f'/api/dashboard?inicio={today}&fim={today}{filters}')[1]
            self.assertEqual(self.conference(extra=filters)['total'], dashboard['pago_total'])
        # Consulta compartilhada não concede recebimento nem permissões administrativas.
        other_id = self.auth.create_user('Carlos', 'c', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('c', 'senha-segura')
        self.assertEqual(len(self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos")[1]), 1)
        with self.assertRaises(HTTPError):
            self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos", 'POST', {'valor': 1, 'forma_pagamento': 'PIX'})
        with self.assertRaises(HTTPError) as denied:
            self.request('/api/financeiro')
        self.assertEqual(denied.exception.code, 403)
        with self.assertRaises(HTTPError):
            self.request(f"/api/vendas-rapidas/{sale['id']}/cancelar", 'POST', {'motivo': 'Teste'})
        self.assertEqual(self.conference(), a)

    def test_document_metadata_is_server_owned_and_survives_edits(self):
        document = {'id': 'doc', 'tipo': 'Pedido', 'data': '2020-01-01', 'prazoEntrega': '2099-01-01',
                    'status': 'Produção', 'total': 100, 'cliente': {'nome': 'Cliente'},
                    'items': [{'desc': 'Banner', 'qtd': 1, 'valor': 100}],
                    'pagamentos': [{'valor': 20, 'forma': 'PIX', 'registradoEm': '2000-01-01',
                                    'registradoPor': {'id': 'forged', 'nome': 'Falso'}}]}
        saved = self.request('/api/documentos', 'POST', document)[1]
        first = saved['pagamentos'][0]
        self.assertEqual(first['registradoPor']['nome'], 'Administrador')
        self.assertNotEqual(first['registradoEm'], '2000-01-01')
        self.auth.create_user('Outro administrador', 'other', 'senha-segura', 'administrador')
        self.token, _ = self.auth.login('other', 'senha-segura')
        edited = self.request('/api/documentos', 'POST', {**saved, 'pagamentos': [
            {**first, 'registradoEm': '2099-01-01', 'registradoPor': {'id': 'forged'}},
            {'valor': 30, 'forma': 'Dinheiro'}]})[1]
        self.assertEqual(edited['pagamentos'][0], first)
        self.assertEqual(edited['pagamentos'][1]['registradoPor']['nome'], 'Outro administrador')
        without_metadata = {**edited}; without_metadata.pop('pagamentos')
        self.assertEqual(self.request('/api/documentos', 'POST', without_metadata)[1]['pagamentos'], edited['pagamentos'])
        data = self.conference()
        self.assertEqual((data['quantidade'], data['total']), (2, 50))
        self.assertEqual({row['responsavel_nome'] for row in data['itens']}, {'Administrador','Outro administrador'})

    def test_cancellation_unknown_metadata_backdating_and_midnight(self):
        order = self.order()
        payments = self.request(f"/api/pagamentos/{order['id']}", 'POST',
                                {'valor': 20, 'forma_pagamento': 'PIX', 'data_pagamento': '2026-10-14'})[1]
        path = self.server.application.settings.database_path
        with sqlite3.connect(path) as c:
            c.execute('UPDATE pagamentos SET criado_em=? WHERE id=?', ('2026-10-16T02:59:59Z', payments[0]['id']))
        row = self.conference('2026-10-14')['itens'][0]
        self.assertEqual((row['horario'], row['data_registro'], row['data_divergente']), ('23:59:59','2026-10-15',True))
        self.assertEqual(self.conference('2026-10-15')['total'], 0)
        self.request(f"/api/pagamentos/{payments[0]['id']}/cancelar", 'POST', {'motivo_cancelamento': 'Teste isolado'})
        self.assertEqual(self.conference('2026-10-14')['total'], 0)
        sale = self.request('/api/vendas-rapidas', 'POST', {'descricao': 'Cópia', 'valor_vendido': 10,
                     'forma_pagamento': 'PIX', 'loja': 'Loja G1'})[1]
        with sqlite3.connect(path) as c:
            c.execute('UPDATE vendas_rapidas_pagamentos SET criado_em=? WHERE venda_rapida_id=?',
                      ('2026-10-16T03:00:01Z', sale['id']))
        self.assertEqual(self.conference('2026-10-16')['itens'][0]['horario'], '00:00:01')
        with sqlite3.connect(path) as c:
            c.execute("UPDATE vendas_rapidas_pagamentos SET forma_pagamento='Não informado' WHERE venda_rapida_id=?", (sale['id'],))
        unknown = self.conference('2026-10-16')['itens'][0]
        self.assertIsNone(unknown['horario'])
        self.assertIsNone(unknown['responsavel_nome'])
        with sqlite3.connect(path) as c:
            c.execute("UPDATE vendas_rapidas SET cancelado_em='2026-10-16' WHERE id=?", (sale['id'],))
        self.assertEqual(self.conference('2026-10-16')['quantidade'], 0)

    def test_initial_payment_legacy_backfill_empty_validation_and_auth(self):
        order = self.order(valor_pago=20, forma_pagamento='PIX')
        initial = self.conference()['itens'][0]
        self.assertEqual(initial['responsavel_nome'], 'Administrador')
        self.assertIsNotNone(initial['horario'])
        with sqlite3.connect(self.server.application.settings.database_path) as c:
            c.execute('UPDATE pagamentos SET observacao=NULL WHERE pedido_id=?', (order['id'],))
        self.assertIsNone(self.conference()['itens'][0]['horario'])
        self.assertEqual(self.conference('2000-01-01')['total'], 0)
        with self.assertRaises(HTTPError) as error:
            self.conference('invalid')
        self.assertEqual(error.exception.code, 400)
        before = self.request('/api/pedidos')[1]
        self.conference()
        self.assertEqual(self.request('/api/pedidos')[1], before)
        self.token = ''
        with self.assertRaises(HTTPError) as error:
            self.conference()
        self.assertEqual(error.exception.code, 401)
        uid = self.auth.create_user('Inativo', 'inactive', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('inactive','senha-segura')
        with sqlite3.connect(self.server.application.settings.database_path) as c:
            c.execute('UPDATE usuarios SET ativo=0 WHERE id=?', (uid,))
        with self.assertRaises(HTTPError) as error:
            self.conference()
        self.assertEqual(error.exception.code, 401)
