"""API e navegador descartáveis, sem acesso à produção."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from tests.test_api import ApiTestCase

def main():
    t=ApiTestCase();t.setUp()
    try:
        c=t.request('/api/clientes','POST',{'nome':'Cliente teste saldo','tipo':'fisica','ativo':True})[1]
        t.request('/api/documentos','POST',{'id':'credito-ui-pedido','tipo':'Pedido','cliente':{'id':c['id'],'nome':c['nome']},'status':'Arte-Final','prazoEntrega':'2099-12-31','items':[{'desc':'Teste','qtd':1,'valor':200}],'total':200,'valorPago':0})
        t.auth.create_user('Vendedor','vendedor','senha-segura','vendedor');vendor,_=t.auth.login('vendedor','senha-segura')
        with tempfile.TemporaryDirectory() as d:
            fixture=Path(d)/'fixture.json';fixture.write_text(json.dumps({'base':t.base_url,'token':t.token,'vendor':vendor,'client':c['id']}))
            subprocess.run(['node','tests/test_client_credit_ui.cjs'],env={**os.environ,'CREDIT_FIXTURE':str(fixture)},check=True)
    finally:t.tearDown()
if __name__=='__main__':main()
