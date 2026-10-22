"""Teste da tela de Clientes com API, contas e dados descartáveis."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from tests.test_api import ApiTestCase


def main():
    t=ApiTestCase();t.setUp()
    try:
        clients=[]
        for i in range(60):
            clients.append(t.request('/api/clientes','POST',{'nome':f'Cliente {i:02}','tipo':'fisica','ativo':i!=59,'email':f'cliente{i}@teste.invalid','whatsapp':'71999990000' if i==0 else '', 'endereco':'Endereço preservado','bairro':'Bairro preservado','cidade':'Salvador','estado':'BA','cep':'40000000'})[1])
        c=clients[0]
        t.request('/api/documentos','POST',{'id':'directory-order','tipo':'Pedido','cliente':{'id':c['id'],'nome':c['nome']},'status':'Arte-Final','prazoEntrega':'2099-12-31','items':[{'desc':'Teste','qtd':1,'valor':200}],'total':200,'valorPago':0})
        t.request('/api/clientes/'+c['id']+'/saldo','POST',{'tipo':'adicao','valor':300,'motivo':'Teste isolado','chave':'directory-credit-0001'})
        t.auth.create_user('Vendedor','vendedor','senha-segura','vendedor');vendor,_=t.auth.login('vendedor','senha-segura')
        with tempfile.TemporaryDirectory() as d:
            fixture=Path(d)/'fixture.json';fixture.write_text(json.dumps({'base':t.base_url,'token':t.token,'vendor':vendor,'client':c['id']}))
            subprocess.run(['node','tests/test_client_directory_ui.cjs'],env={**os.environ,'DIRECTORY_FIXTURE':str(fixture)},check=True)
    finally:t.tearDown()
if __name__=='__main__':main()
