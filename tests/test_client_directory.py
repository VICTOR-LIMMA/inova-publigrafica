import unittest
from urllib.parse import urlencode
from urllib.error import HTTPError
from tests.test_client_credit import ClientCreditTests


class ClientDirectoryTests(ClientCreditTests):
    def directory(self, **query):
        return self.request('/api/clientes?' + urlencode({'painel': '1', **query}))[1]

    def test_all_results_before_page_and_stable_sort(self):
        for i in range(52): self.client(f'Cliente {i:02}')
        last = self.client('Z último')
        self.doc(last, 200)
        self.move(last, 300)
        for size in (10,25,50):
            first=self.directory(por_pagina=size)
            self.assertEqual(len(first['dados']),size)
            self.assertEqual(first['resumo'],{'clientes':53,'pendencias':200,'credito_disponivel':300})
            second=self.directory(por_pagina=size,pagina=2)
            self.assertFalse(set(x['id'] for x in first['dados']) & set(x['id'] for x in second['dados']))
        for situation in ('pendencias','credito'):
            result=self.directory(situacao=situation)
            self.assertEqual(result['total'],1)
            self.assertEqual(result['dados'][0]['saldo_cliente']['saldo'],100)
        self.assertEqual(self.directory(situacao='zerado')['total'],52)
        self.assertEqual(self.directory(ordenar='pendencia_desc')['dados'][0]['id'],last)
        self.assertEqual(self.directory(ordenar='credito_desc')['dados'][0]['id'],last)
        self.assertEqual(self.directory(pagina=99)['pagina'],3)
        self.assertEqual(self.directory(busca='inexistente')['resumo'],{'clientes':0,'pendencias':0,'credito_disponivel':0})
        # Legacy pagination and autocomplete remain compatible.
        self.assertEqual(len(self.request('/api/clientes?por_pagina=100')[1]['dados']),53)
        self.assertNotIn('resumo',self.request('/api/clientes')[1])

    def test_combinations_limits_and_status(self):
        a=self.client('Nome igual'); b=self.client('Nome igual');c=self.client('Outro')
        self.doc(a,200);self.doc(b,300);self.move(a,200)
        r=self.request('/api/clientes/'+b)[1];r['ativo']=False;self.request('/api/clientes/'+b,'PUT',r)
        self.assertEqual(self.directory(busca='Nome',cadastro='inativos',situacao='pendencias',minimo='300',maximo='300')['dados'][0]['id'],b)
        self.assertEqual(self.directory(cadastro='ativos',situacao='pendencias')['total'],1)
        self.assertEqual(self.directory(situacao='zerado')['total'],2)
        self.assertEqual(self.directory(valor_por='saldo',minimo='-300',maximo='-1')['dados'][0]['id'],b)
        self.assertEqual(self.directory(valor_por='credito_disponivel',minimo='200')['dados'][0]['id'],a)
        self.assertEqual([r['id'] for r in self.directory(busca='Nome')['dados']],sorted([a,b]))
        for params in ({'minimo':'-1'},{'minimo':'NaN'},{'maximo':'Infinity'},{'minimo':'20','maximo':'10'},{'por_pagina':100},{'ordenar':'sql'}):
            with self.assertRaises(HTTPError) as e:self.directory(**params)
            self.assertEqual(e.exception.code,400)
        self.assertEqual(self.balance(a)['saldo'],0)
        self.assertEqual(self.balance(b)['saldo'],-300)
        self.assertEqual(self.balance(c)['saldo'],0)

    def test_shared_read_auth_and_no_mutation(self):
        c=self.client();self.doc(c,300);self.move(c,100)
        before=self.balance(c)
        admin=self.directory()
        uid=self.auth.create_user('Vendedor','vendedor','senha-segura','vendedor')
        self.token,_=self.auth.login('vendedor','senha-segura')
        self.assertEqual(admin,self.directory())
        self.assertEqual(before,self.balance(c))
        with self.assertRaises(HTTPError) as e:self.move(c,1)
        self.assertEqual(e.exception.code,403)
        self.token=''
        with self.assertRaises(HTTPError) as e:self.directory()
        self.assertEqual(e.exception.code,401)

for name in dir(ClientCreditTests):
    if name.startswith('test_') and name not in ClientDirectoryTests.__dict__:setattr(ClientDirectoryTests,name,None)
del ClientCreditTests
