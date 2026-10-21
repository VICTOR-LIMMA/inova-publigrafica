import json
import uuid
import unittest
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from tests.test_api import ApiTestCase
from backend.database import database_connection, initialize
from backend.migrations import client_credit_v019
from backend.payment_dates import local_today

class ClientCreditTests(ApiTestCase):
    # Reuse the isolated HTTP fixture without inheriting the legacy test cases.
    def client(self,name='Cliente'):
        return self.request('/api/clientes','POST',{'nome':name,'tipo':'fisica','ativo':True})[1]['id']
    def doc(self,c,total=300,paid=0,kind='Pedido'):
        return self.request('/api/documentos','POST',{'id':str(uuid.uuid4()),'tipo':kind,'data':local_today(),'cliente':{'id':c,'nome':'Cliente'},'status':'Arte-Final' if kind=='Pedido' else 'Aguardando aprovação','prazoEntrega':'2099-12-31','items':[{'desc':'Item','qtd':1,'valor':total}],'total':total,'valorPago':paid,'formaPagamento':'PIX' if paid else ''})[1]
    def balance(self,c):return self.request('/api/clientes/'+c+'/saldo')[1]
    def move(self,c,value,kind='adicao',doc=None,origin='documento',key=None):
        return self.request('/api/clientes/'+c+'/saldo','POST',{'tipo':kind,'valor':value,'motivo':'Teste isolado','chave':key or str(uuid.uuid4()),**({'pedido_id':doc['id'],'origem':origin} if doc else {})})[1]
    def save(self,d):return self.request('/api/documentos','POST',d)[1]
    def test_debt_never_becomes_credit(self):
        for total,part in [(300,150),(200,100)]:
            c=self.client();self.assertEqual(self.balance(c)['saldo'],0)
            d=self.doc(c,total);self.assertEqual(self.balance(c)['saldo'],-total)
            d['pagamentos']=[{'valor':part,'forma':'PIX'}];d=self.save(d)
            self.assertEqual(self.balance(c)['saldo'],-part)
            d['pagamentos'].append({'valor':part,'forma':'PIX'});d=self.save(d)
            self.assertEqual(self.balance(c)['saldo'],0);self.assertEqual(self.balance(c)['credito_disponivel'],0)
            listing=self.request('/api/clientes')[1]['dados']
            self.assertEqual(next(x for x in listing if x['id']==c)['saldo_cliente']['saldo'],0)
            self.doc(c,80,kind='Orçamento');self.assertEqual(self.balance(c)['saldo'],0)
            self.doc(c,90,10);self.doc(c,60,20);self.assertEqual(self.balance(c)['saldo'],-120)
    def test_manual_credit_and_use_preserved(self):
        c=self.client();d=self.doc(c,200)
        b=self.move(c,300);self.assertEqual((b['pendencias'],b['credito_disponivel'],b['saldo']),(200,300,100))
        b=self.move(c,100,'uso',d);self.assertEqual((b['pendencias'],b['credito_disponivel']),(100,200))
        # Stale browser snapshot and forged credit cannot erase server settlement.
        d['creditoUtilizado']=999;d=self.save(d);self.assertEqual(d['creditoUtilizado'],100)
        d['pagamentos']=[{'valor':100,'forma':'PIX'}];d=self.save(d)
        self.assertEqual(d['valorRestante'],0);self.assertEqual(self.balance(c)['credito_disponivel'],200)
        before=self.request('/api/dashboard')[1]['pago_total']
        another=self.doc(c,50);self.move(c,50,'uso',another)
        self.assertEqual(self.request('/api/dashboard')[1]['pago_total'],before)
        finance=self.request('/api/financeiro')[1]
        self.assertEqual(finance['resumo']['recebido'],100)
        self.assertEqual(finance['resumo']['a_receber_geral'],0)
        self.assertEqual(self.balance(c)['pendencias'],0)
        d['status']='Cancelado';self.save(d);self.assertEqual(self.balance(c)['credito_disponivel'],150)
        self.move(c,-20,'ajuste');self.assertEqual(self.balance(c)['credito_disponivel'],130)
        self.assertEqual(len(self.balance(c)['movimentacoes']),4)
    def test_idempotency_concurrency_limits_and_atomicity(self):
        c=self.client();d=self.doc(c,200);key=str(uuid.uuid4())
        self.move(c,150,key=key);self.move(c,150,key=key);self.assertEqual(self.balance(c)['credito_disponivel'],150)
        def use(key):
            try:return self.move(c,100,'uso',d,key=key)
            except HTTPError as e:return e.code
        key=str(uuid.uuid4())
        with ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(use,[key,key]))
        self.assertTrue(all(isinstance(r,dict) for r in results));self.assertEqual(self.balance(c)['credito_disponivel'],50)
        self.assertEqual(self.balance(c)['pendencias'],100)
        with self.assertRaises(HTTPError):self.move(c,60,'uso',d)
        self.assertEqual(self.balance(c)['credito_disponivel'],50)
        self.move(c,100);other=self.doc(c,100)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(use,[str(uuid.uuid4()),str(uuid.uuid4())]))
        self.assertEqual(sum(isinstance(r,dict) for r in results),1)
        self.assertEqual(self.balance(c)['credito_disponivel'],50)
        with self.assertRaises(HTTPError):self.move(self.client('Outro'),1,'uso',other)
        self.assertEqual(self.balance(c)['credito_disponivel'],50)
    def test_concurrent_orders_and_cash_payment(self):
        c=self.client();a=self.doc(c,100);b=self.doc(c,100);self.move(c,150)
        def spend(d):
            try:self.move(c,100,'uso',d);return True
            except HTTPError:return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(spend,[a,b]))
        self.assertEqual(sum(results),1)
        self.assertEqual(self.balance(c)['credito_disponivel'],50)
        self.assertEqual(self.balance(c)['pendencias'],100)
        c=self.client();d=self.doc(c,100);self.move(c,100)
        def operation(kind):
            try:
                if kind=='credit':self.move(c,100,'uso',d)
                else:self.save({**d,'pagamentos':[{'valor':100,'forma':'PIX'}]})
                return True
            except HTTPError:return False
        with ThreadPoolExecutor(max_workers=2) as pool: results=list(pool.map(operation,['credit','cash']))
        self.assertEqual(sum(results),1)
        self.assertEqual(self.balance(c)['pendencias'],0)

    def test_permissions_and_persistence(self):
        c=self.client();self.move(c,50);admin=self.token
        self.auth.create_user('Vendedor','vendedor','senha-segura','vendedor');self.token,_=self.auth.login('vendedor','senha-segura')
        self.assertEqual(self.balance(c)['credito_disponivel'],50)
        for kind in ['adicao','ajuste']:
            with self.assertRaises(HTTPError) as e:self.move(c,10,kind)
            self.assertEqual(e.exception.code,403)
        d=self.doc(c,80);self.move(c,20,'uso',d)
        self.token=admin;self.assertEqual(self.balance(c)['credito_disponivel'],30)
        self.token='invalid'
        with self.assertRaises(HTTPError) as e:self.balance(c)
        self.assertEqual(e.exception.code,401)
    def test_structured_cash_reports_and_refund(self):
        c=self.client();d=self.request('/api/pedidos','POST',{'cliente_id':c,'itens':[{'descricao':'Item','quantidade':1,'valor_unitario':200}],'valor_pago':0})[1]
        self.move(c,150);self.move(c,100,'uso',d,'pedido')
        p=self.request('/api/pedidos/'+d['id'])[1];self.assertEqual((p['saldo'],p['valor_pago'],p['credito_utilizado']),(100,0,100))
        self.request('/api/pagamentos/'+d['id'],'POST',{'valor':100,'forma_pagamento':'PIX'})
        self.assertEqual(self.balance(c)['pendencias'],0)
        payments=self.request('/api/pagamentos/'+d['id'])[1];self.request('/api/pagamentos/'+payments[0]['id']+'/cancelar','POST',{'motivo_cancelamento':'Estorno teste'})
        self.assertEqual((self.balance(c)['pendencias'],self.balance(c)['credito_disponivel']),(100,50))
        self.request('/api/pedidos/'+d['id']+'/cancelar','POST',{'motivo_cancelamento':'Teste'})
        self.assertEqual((self.balance(c)['pendencias'],self.balance(c)['credito_disponivel']),(0,50))
    def test_failure_rolls_back_and_inactive_user_blocked(self):
        c=self.client();d=self.doc(c,100);self.move(c,100)
        with database_connection(self.auth.path) as conn:
            conn.execute("CREATE TRIGGER test_credit_failure BEFORE INSERT ON cliente_creditos BEGIN SELECT RAISE(ABORT,'isolated failure'); END")
        with self.assertRaises(HTTPError): self.move(c,50,'uso',d)
        self.assertEqual(self.balance(c)['credito_disponivel'],100)
        self.assertEqual(self.balance(c)['pendencias'],100)
        with database_connection(self.auth.path) as conn:
            conn.execute('DROP TRIGGER test_credit_failure')
            conn.execute("UPDATE usuarios SET ativo=0 WHERE login='admin'")
        with self.assertRaises(HTTPError) as e: self.balance(c)
        self.assertEqual(e.exception.code,401)

    def test_migration_preserves_existing_orders_and_reverses_when_unused(self):
        c=self.client();d=self.doc(c,200,100)
        with database_connection(self.auth.path) as conn:
            before=conn.execute('SELECT dados_json FROM registros WHERE id=?',(d['id'],)).fetchone()[0]
            client_credit_v019.downgrade(conn)
        initialize(self.auth.path)
        with database_connection(self.auth.path) as conn:
            self.assertEqual(before,conn.execute('SELECT dados_json FROM registros WHERE id=?',(d['id'],)).fetchone()[0])
        self.assertEqual(self.balance(c)['saldo'],-100)
        self.move(c,10)
        with database_connection(self.auth.path) as conn:
            with self.assertRaises(ValueError):client_credit_v019.downgrade(conn)

    def test_old_records_no_credit_and_no_name_matching(self):
        c=self.client();d=self.doc(c,100,100)
        # Historical overpayment must not become credit; no rewriting on read.
        path=self.auth.database_path if hasattr(self.auth,'database_path') else self.auth.path
        with database_connection(path) as conn:
            original=conn.execute('SELECT dados_json FROM registros WHERE id=?',(d['id'],)).fetchone()[0]
            data=json.loads(original);data['valorPago']=200;data['pagamentos']=[{'valor':200,'forma':'PIX'}]
            conn.execute('UPDATE registros SET dados_json=? WHERE id=?',(json.dumps(data),d['id']))
        self.assertEqual(self.balance(c)['saldo'],0)
        other=self.doc(None,500);self.assertEqual(self.balance(c)['saldo'],0)
        self.assertEqual(self.balance(c)['movimentacoes'],[])

# Do not execute the inherited API suite twice.
for name in list(dir(ApiTestCase)):
    if name.startswith('test_') and name not in ClientCreditTests.__dict__:setattr(ClientCreditTests,name,None)

del ApiTestCase
