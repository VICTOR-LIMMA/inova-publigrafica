import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from urllib.error import HTTPError

from tests import test_api
from backend.database import initialize, connect
from backend.migrations import linear_meter_v018
from backend.pricing import linear_meter_line_total


class LinearMeterTest(unittest.TestCase):
    setUp = test_api.ApiTestCase.setUp
    tearDown = test_api.ApiTestCase.tearDown
    request = test_api.ApiTestCase.request

    def product(self, width=27, price=90):
        category = self.request('/api/categorias', 'POST', {'nome': 'Categoria ' + str(width)})[1]
        return self.request('/api/produtos','POST',{'nome':'Produto genérico '+str(width), 'categoria_id':category['id'],
            'unidade_venda':'metro_linear','largura_faixa_cm':width,'preco_padrao':price,'ativo':True})[1]

    def budget(self, product, length=20, quantity=1, identifier='doc'):
        return {'id':identifier,'tipo':'Orçamento','status':'Aguardando aprovação','data':'2026-10-20',
                'items':[{'id':'item-1','desc':product['nome'],'qtd':quantity,'valor':0,
                          'unidade':'metro_linear','produto_id':product['id'],
                          'largura_faixa_cm':999, 'comprimento_cm':length,'preco_metro_linear':product['preco_padrao']}],
                'total':0,'subtotal':0,'valorPago':0,'cliente':{'nome':'Teste'}}

    def test_product_edit_validation_and_all_examples(self):
        product=self.product()
        self.assertEqual((product['largura_faixa_cm'],product['preco_padrao'],product['preco_minimo']),(27,90,0))
        reopened=self.request('/api/produtos/'+product['id'])[1]
        self.assertEqual(reopened['unidade_venda'],'metro_linear')
        for index,(length,quantity,total) in enumerate([(20,1,18),(50,1,45),(100,1,90),(200,1,180),(20,3,54),(20.555,3,55.50)]):
            with self.subTest(length=length,quantity=quantity):
                saved=self.request('/api/documentos','POST',self.budget(product,length,quantity,'doc'+str(index)))[1]
                self.assertEqual(saved['total'],total)
                self.assertEqual(saved['items'][0]['valorTotal'],total)
                self.assertEqual(saved['items'][0]['largura_faixa_cm'],27)
        updated=self.request('/api/produtos/'+product['id'],'PUT',{**product,'largura_faixa_cm':28,'preco_padrao':95})[1]
        self.assertEqual((updated['largura_faixa_cm'],updated['preco_padrao']),(28,95))
        for width in [0,-1,None,'abc',float('inf')]:
            with self.assertRaises(HTTPError):
                self.request('/api/produtos/'+product['id'],'PUT',{**product,'largura_faixa_cm':width})
        other=self.product(60,150)
        self.assertEqual(self.request('/api/documentos','POST',self.budget(other,50,2,'wide'))[1]['total'],150)

    def test_snapshots_conversion_discounts_and_zero_rate(self):
        product=self.product()
        saved=self.request('/api/documentos','POST',{**self.budget(product,20,3),'descReais':4,'descPerc':10})[1]
        self.assertEqual((saved['subtotal'],saved['total']),(54,44.60))
        self.request('/api/produtos/'+product['id'],'PUT',{**product,'largura_faixa_cm':60,'preco_padrao':200})
        reopened=self.request('/api/documentos')[1][0]
        self.assertEqual(reopened,saved)
        edited=self.request('/api/documentos','POST',reopened)[1]
        self.assertEqual(edited['items'],saved['items'])
        converted=self.request('/api/documentos/'+saved['id']+'/converter-pedido','POST',
                               {**edited,'tipo':'Pedido','prazoEntrega':'2099-12-31'})[1]
        self.assertEqual(converted['items'],saved['items'])
        self.assertEqual(converted['total'],44.60)
        changed={**converted,'items':[{**converted['items'][0],'comprimento_cm':50}]}
        changed=self.request('/api/documentos','POST',changed)[1]
        self.assertEqual(changed['items'][0]['largura_faixa_cm'],27)
        self.assertEqual(changed['items'][0]['valorTotal'],135)
        self.assertEqual(len(self.request('/api/documentos')[1]),1)
        free=self.product(28,0)
        self.assertEqual(self.request('/api/documentos','POST',self.budget(free,100,1,'free'))[1]['total'],0)

    def test_structured_orders_legacy_modes_and_snapshot(self):
        product=self.product()
        payload={'itens':[{'produto_id':product['id'],'descricao':'Faixa','unidade':'metro_linear',
                  'largura':999,'altura':20.555,'medida_unidade':'cm','quantidade':3,'valor_unitario':90}]}
        saved=self.request('/api/pedidos','POST',payload)[1]
        item=saved['itens'][0]
        self.assertEqual(saved['total'],55.50)
        self.assertEqual(item['largura'],.27)
        self.assertIsNone(item['area'])
        self.assertIsNone(item['preco_minimo'])
        self.request('/api/produtos/'+product['id'],'PUT',{**product,'largura_faixa_cm':60,'preco_padrao':200})
        edited=self.request('/api/pedidos/'+saved['id'],'PUT',saved)[1]
        self.assertEqual((edited['total'],edited['itens'][0]['largura'],edited['itens'][0]['valor_unitario']),(55.50,.27,90))
        for unit in ['unidade','metro','pacote','servico']:
            saved=self.request('/api/pedidos','POST',{'itens':[{'descricao':unit,'unidade':unit,'quantidade':3,'valor_unitario':90}]})[1]
            self.assertEqual(saved['total'],270)
        for length in [0,-1,None,'x',float('nan')]:
            with self.assertRaises(HTTPError):
                self.request('/api/documentos','POST',self.budget(product,length,1,'bad'))


class LinearMigrationTest(unittest.TestCase):
    def test_existing_products_references_and_reversible_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'isolated.db';initialize(path)
            c=connect(path)
            # Reversão sem dados lineares e aplicação sobre cadastros históricos.
            c.execute('PRAGMA foreign_keys=OFF');c.execute('BEGIN IMMEDIATE')
            linear_meter_v018.downgrade(c);c.commit();c.execute('PRAGMA foreign_keys=ON')
            c.execute("INSERT INTO categorias(id,nome) VALUES('cat','Teste')")
            c.execute("INSERT INTO produtos(id,categoria_id,nome,unidade_venda,preco_padrao) VALUES('prod','cat','Metro antigo','metro',90)")
            c.execute("INSERT INTO pedidos(id,numero,data_pedido,status,subtotal,total,valor_pago,saldo,criado_em,atualizado_em) VALUES('order','1','2020-01-01','Produção',90,90,0,90,'old','old')")
            c.execute("INSERT INTO pedido_itens(id,pedido_id,produto_id,descricao,quantidade,unidade,valor_unitario,valor_total,ordem) VALUES('item','order','prod','Antigo',1,'metro',90,90,0)")
            c.commit(); before=tuple(c.execute("SELECT * FROM pedido_itens").fetchone());c.close()
            initialize(path);initialize(path)
            c=connect(path)
            self.assertEqual(tuple(c.execute('SELECT * FROM pedido_itens').fetchone()),before)
            self.assertEqual(c.execute("SELECT unidade_venda FROM produtos WHERE id='prod'").fetchone()[0],'metro')
            self.assertFalse(c.execute('PRAGMA foreign_key_check').fetchall())
            c.execute("UPDATE produtos SET unidade_venda='metro_linear',largura_faixa_cm=27 WHERE id='prod'")
            with self.assertRaises(ValueError): linear_meter_v018.downgrade(c)
            self.assertEqual(c.execute("SELECT largura_faixa_cm FROM produtos").fetchone()[0],27)
            c.close()

    def test_round_only_final_money(self):
        for length,quantity,price,expected in [(20,1,90,18),(20,3,90,54),(1,1,.5,.01),(20.555,3,90,55.50),(100,1,90,90)]:
            self.assertEqual(linear_meter_line_total(length,quantity,price),expected)
