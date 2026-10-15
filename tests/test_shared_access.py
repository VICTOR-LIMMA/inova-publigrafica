"""Contas e registros exclusivamente temporários; nenhum acesso à produção."""
import copy
import json
import sqlite3
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from tests import test_api
from backend.services import PROVENANCE_FIELDS


class SharedAccessTest(unittest.TestCase):
    tearDown = test_api.ApiTestCase.tearDown

    def setUp(self):
        test_api.ApiTestCase.setUp(self)
        self.users = {}
        for login, role in [('a', 'vendedor'), ('b', 'vendedor'), ('p', 'producao'), ('g', 'gerente')]:
            self.auth.create_user(login.upper(), login, 'temporaria-segura', role)
            self.users[login] = self.auth.login(login, 'temporaria-segura')

    def call(self, who, path, method='GET', data=None):
        token = self.users[who][0] if who else ''
        req = Request(self.base_url + path, method=method,
                      data=json.dumps(data).encode() if data is not None else None,
                      headers={'Content-Type':'application/json', 'Cookie':f'publigraf_session={token}'})
        try:
            with urlopen(req, timeout=10) as response:
                self.assertEqual(response.headers['Cache-Control'], 'no-store')
                return response.status, json.load(response)
        except HTTPError as error:
            return error.code, json.load(error)

    def budget(self, identifier):
        status, doc = self.call('a', '/api/documentos', 'POST', {
            'id':identifier, 'tipo':'Orçamento', 'status':'Aprovado', 'data':'2026-10-14',
            'cliente':{'nome':'Cliente temporário'}, 'items':[{'desc':'Banner', 'qtd':1, 'valor':100}],
            'total':100, 'criadoPor':{'id':'forjado'}, 'convertidoPor':{'id':'forjado'},
            'convertidoEm':'1900-01-01', 'orcamentoOrigemNumero':'999'})
        self.assertEqual(status, 200)
        self.assertEqual(doc['criadoPor']['id'], self.users['a'][1]['id'])
        self.assertNotIn('convertidoPor', doc)
        return doc

    def convert(self, who, doc):
        return self.call(who, f"/api/documentos/{doc['id']}/converter-pedido", 'POST',
                         dict(doc, tipo='Pedido', prazoEntrega='2099-10-15'))

    def test_conversion_all_roles_metadata_edit_and_legacy(self):
        for who in ['a', 'b', 'p', 'g']:
            budget = self.budget('budget-' + who)
            status, order = self.convert(who, budget)
            self.assertEqual(status, 200, order)
            self.assertEqual(order['criadoPor']['id'], self.users['a'][1]['id'])
            self.assertEqual(order['convertidoPor']['id'], self.users[who][1]['id'])
            self.assertEqual(order['cliente']['vendedor'], self.users[who][1]['nome'])
            self.assertEqual(order['orcamentoOrigemNumero'], budget['number'])
            self.assertEqual(order['pedidoGeradoNumero'], order['number'])
            self.assertTrue(order['convertidoEm'].endswith('+00:00'))
            provenance = {key:order[key] for key in PROVENANCE_FIELDS}
            for forged in [False, True]:
                edited = copy.deepcopy(order)
                for key in PROVENANCE_FIELDS:
                    edited.pop(key, None)
                    if forged: edited[key] = {'id':'fraude'}
                status, saved = self.call('b', '/api/documentos', 'POST', edited)
                self.assertEqual(status, 200, saved)
                self.assertEqual({key:saved[key] for key in PROVENANCE_FIELDS}, provenance)
        old = self.budget('old')
        old.pop('criadoPor')
        with sqlite3.connect(self.auth.path) as connection:
            connection.execute('UPDATE registros SET dados_json=? WHERE id=?',(json.dumps(old),old['id']))
        status, saved = self.call('b', '/api/documentos', 'POST', old)
        self.assertEqual(status, 200)
        self.assertNotIn('criadoPor', saved)
        status, order = self.convert('b', old)
        self.assertEqual(status, 200)
        self.assertIsNone(order['criadoPor'])

    def test_simultaneous_conversion_same_record_and_single_event(self):
        budget = self.budget('concurrent')
        barrier = threading.Barrier(2)
        def attempt(who):
            barrier.wait()
            return self.convert(who, budget)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(attempt, ['a', 'b']))
        self.assertEqual(sorted(r[0] for r in results), [200, 400])
        docs = self.call('b', '/api/documentos')[1]
        self.assertEqual(len(docs), 1)
        self.assertEqual(docs[0]['tipo'], 'Pedido')
        # A conversão é um evento único no próprio documento, exibido pelo histórico existente.
        self.assertEqual(docs[0], next(r[1] for r in results if r[0] == 200))
        self.assertEqual(self.convert('b', budget)[0], 400)

    def test_shared_sales_payments_filters_read_only_and_financial_permissions(self):
        ids = []
        for day, store in [('2026-10-14', 'Loja G1'), ('2020-01-01', 'Quiosque')]:
            status, sale = self.call('a','/api/vendas-rapidas','POST', {
                'descricao':'Teste isolado', 'valor_vendido':100, 'loja':store,
                'data_venda':day, 'forma_pagamento':'PIX', 'vendedor_id':self.users['b'][1]['id']})
            self.assertEqual(status, 201)
            ids.append(sale['id'])
        # Legado com saldo: B não ganha recebimento ao ganhar consulta.
        with sqlite3.connect(self.auth.path) as connection:
            connection.execute('UPDATE vendas_rapidas SET valor_pago=50 WHERE id=?', (ids[0],))
            connection.execute('UPDATE vendas_rapidas_pagamentos SET valor=50 WHERE venda_rapida_id=?', (ids[0],))
        def snapshot():
            with sqlite3.connect(self.auth.path) as connection: return list(connection.iterdump())
        before = snapshot()
        for query, count in [('',2),('?inicio=2026-10-14&fim=2026-10-14',1),('?loja=Quiosque',1),('?loja=Loja%20G1&fim=2020-01-01',0)]:
            a = self.call('a','/api/vendas-rapidas'+query)[1]
            for who in ['b','p','g']:
                self.assertEqual(self.call(who,'/api/vendas-rapidas'+query)[1], a)
            self.assertEqual(len(a), count)
        for sale_id in ids:
            self.assertEqual(self.call('a',f'/api/vendas-rapidas/{sale_id}/pagamentos')[1],
                             self.call('b',f'/api/vendas-rapidas/{sale_id}/pagamentos')[1])
        self.assertEqual(self.call('b',f'/api/vendas-rapidas/{ids[0]}/pagamentos','POST',{'valor':10,'forma_pagamento':'PIX'})[0],400)
        self.assertEqual(self.call('b',f'/api/vendas-rapidas/{ids[0]}/cancelar','POST',{'login':'b','senha':'temporaria-segura','motivo':'teste'})[0],403)
        for path in ['/api/usuarios','/api/lojas','/api/financeiro']:
            self.assertEqual(self.call('b', path)[0],403)
        self.assertEqual(snapshot(), before)
        self.assertEqual(self.call('a',f'/api/vendas-rapidas/{ids[0]}/pagamentos','POST',{'valor':10,'forma_pagamento':'PIX'})[0],201)
        self.assertEqual(self.call('b',f'/api/vendas-rapidas/{ids[0]}/cancelar','POST',{'login':'admin','senha':'senha-segura','motivo':'teste isolado'})[0],200)

    def test_unauthenticated_and_inactive_are_blocked(self):
        budget = self.budget('blocked')
        with sqlite3.connect(self.auth.path) as connection:
            connection.execute('UPDATE usuarios SET ativo=0 WHERE id=?',(self.users['b'][1]['id'],))
        for who in [None, 'b']:
            for path in ['/api/documentos', '/api/vendas-rapidas', '/api/vendas-rapidas/missing/pagamentos']:
                self.assertEqual(self.call(who,path)[0],401)
            self.assertEqual(self.convert(who,budget)[0],401)
