"""Servidor e dados temporários. Nunca utiliza DATABASE_URL ou registros reais."""
import os, json, subprocess
from datetime import datetime, timedelta
from unittest.mock import patch
from backend.commercial_followup import TZ
from tests.test_client_credit import ClientCreditTests

def main():
 t=ClientCreditTests(); t.setUp()
 try:
  c=t.client('Camila Silva'); other=t.client('Outro cliente')
  client=t.request('/api/clientes/'+c)[1];client['whatsapp']='(71) 99999-8888';t.request('/api/clientes/'+c,'PUT',client)
  budget=t.doc(c,90,kind='Orçamento');budget['items']=[{'desc':'Banner','qtd':1,'valor':90,'largura_cm':90,'altura_cm':120},{'desc':'Grátis','qtd':1,'valor':0}];budget=t.save(budget)
  order=t.doc(c,90);order['status']='Disponível para Retirada';order=t.save(order)
  unrelated=t.doc(other,50,kind='Orçamento')
  late=t.doc(c,120,kind='Orçamento')
  with patch('backend.commercial_followup.now',return_value=datetime.now(TZ)-timedelta(days=10)):
   t.request('/api/comercial/'+late['id'],'POST',{'acao':'iniciar','chave':'fixture-late'})
  env={**os.environ,'WA_FIXTURE':json.dumps({'base':t.base_url,'token':t.token,'client':c,'budget':budget,'order':order,'other':unrelated,'late':late})}
  subprocess.run(['node','tests/test_commercial_panel_dom.cjs'],env=env,check=True)
 finally:t.tearDown()
if __name__=='__main__':main()
