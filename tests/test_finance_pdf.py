"""PDF real, datas de pagamentos, pendências e segurança com banco temporário."""
import json
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from pypdf import PdfReader
from backend.database import initialize, database_connection
from backend.services import RecordService
from backend.routes import ApiRoutes, ApiError
from backend.errors import ValidationError
from backend.finance_pdf import period_data, build_pdf, consolidated, evolution
from backend.wsgi import WsgiApplication
from backend.app import Application
from backend.config import Settings
import threading
import urllib.request


class FinancePDFTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.db = Path(self.folder.name) / 'test.db'
        initialize(self.db)
        self.routes = ApiRoutes(RecordService(self.db))
        self.uid = self.routes.auth.create_user('Administrador', 'admin', 'senha-local', 'administrador')
        self.routes.auth.create_user('Atendimento', 'vendor', 'senha-local', 'vendedor')
        self.token, self.user = self.routes.auth.login('admin', 'senha-local')
        self.vendor, _ = self.routes.auth.login('vendor', 'senha-local')
        self.query = {'inicio':['2026-10-01'], 'fim':['2026-10-31']}
        with database_connection(self.db) as c:
            specs = [('antigo',100,'2026-09-20',[(50,'2026-09-20','PIX'),(25,'2026-10-03','Dinheiro'),(25,'2026-11-02','PIX')]),
                     ('aberto',200,'2026-08-01',[]), ('mes',300,'2026-10-10',[(100,'2026-10-10','Cartão de crédito'),(100,'2026-11-01','PIX')])]
            for id,total,day,payments in specs:
                d={'tipo':'Pedido','number':id,'data':day,'status':'Arte-Final','total':total,
                   'cliente':{'nome':'Cliente '+id,'vendedor':'Atendimento'},
                   'items':[{'desc':'Adesivo <especial> & teste','qtd':5,'valor':20,'unidade':'metro_quadrado','largura_cm':5,'altura_cm':5,'valorTotal':total,'preco_m2':100}],
                   'pagamentos':[{'valor':v,'registradoEm':date+'T15:00:00Z','forma':form} for v,date,form in payments]}
                c.execute('INSERT INTO registros VALUES (?,?,?,?,?,?,?)',(id,'documento',id,d['cliente']['nome'],d['status'],day,json.dumps(d)))
            for id,kind,status in [('cancelado','Pedido','Cancelado'),('orcamento','Orçamento','Aguardando aprovação')]:
                c.execute('INSERT INTO registros VALUES (?,?,?,?,?,?,?)',(id,'documento',id,'Cliente',status,'2026-10-10',json.dumps({'tipo':kind,'status':status,'data':'2026-10-10','total':999})))
            c.execute('INSERT INTO pedidos (id,numero,data_pedido,status,subtotal,total,valor_pago,saldo,criado_por,criado_em,atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?)',('s1','80','2026-10-20','Produção',80,80,20,60,self.uid,'2026-10-20','2026-10-20'))
            c.execute('INSERT INTO pagamentos (id,pedido_id,data_pagamento,valor,forma_pagamento,criado_em) VALUES (?,?,?,?,?,?)',('p1','s1','2026-10-21T02:00:00Z',20,'PIX','2026-10-21T02:00:00Z'))
            c.execute('INSERT INTO pedido_itens (id,pedido_id,descricao,quantidade,unidade,valor_unitario,valor_total,ordem) VALUES (?,?,?,?,?,?,?,?)',('i1','s1','Banner',2,'unidade',40,80,1))
            for i,value in enumerate((10,20)):
                c.execute('INSERT INTO vendas_rapidas (id,descricao,valor_vendido,valor_pago,vendedor,usuario_id,data_venda,criado_em) VALUES (?,?,?,?,?,?,?,?)',(f'v{i}','Xerox',value,value,'Atendimento',self.uid,'2026-10-10','2026-10-10T15:00:00Z'))
                c.execute('INSERT INTO vendas_rapidas_pagamentos (id,venda_rapida_id,valor,forma_pagamento,recebido_por,criado_em) VALUES (?,?,?,?,?,?)',(f'vp{i}',f'v{i}',value,'PIX',self.uid,'2026-10-10T15:00:00Z'))
            c.execute('INSERT INTO saidas_caixa VALUES (?,?,?,?,?,?,?,?)',('e1','Material Loja','Copos',10,'2026-10-15',self.uid,'Administrador','2026-10-15T15:00:00Z'))
            c.execute('INSERT INTO saidas_caixa VALUES (?,?,?,?,?,?,?,?)',('e2','Fornecedor','Anterior',50,'2026-09-15',self.uid,'Administrador','2026-09-15T15:00:00Z'))

    def tearDown(self): self.folder.cleanup()

    def test_period_payment_dates_and_historical_pending(self):
        data = period_data(self.routes.finance,self.query)
        self.assertEqual(data['resumo'],{'pedidos':380,'vendas_rapidas':30,'recebido':175,'saidas':10,'saldo':165,'pendente_periodo':260,'pendente_anterior':225})
        self.assertEqual(data['por_forma'],{'Cartão de crédito':100,'PIX':50,'Dinheiro':25})
        self.assertEqual({x['id'] for x in data['pedidos']},{'antigo','mes','s1'})
        pending={x['id']:x for x in data['pendencias']}
        self.assertEqual(pending['antigo']['saldo_fim'],25)
        self.assertEqual(pending['antigo']['saldo'],0)
        self.assertEqual(data['vendas_rapidas']['2026-10-10']['quantidade'],2)
        # O filtro de pagamento e a paginação da tela não limitam o documento completo.
        self.assertEqual(data,period_data(self.routes.finance,{**self.query,'tipo':['saidas'],'forma':['PIX'],'pagina':['99']}))
        existing=self.routes.finance.report(self.query)
        self.assertEqual(data['resumo']['recebido'],existing['resumo']['recebido'])
        self.assertEqual(data['resumo']['pedidos'],existing['resumo']['valor_pedidos'])
        self.assertFalse(any('itens' in e for e in existing['dados']))

    def test_binary_pdf_and_admin_permissions(self):
        for token,expected in [(None,401),(self.vendor,403)]:
            with self.assertRaises(ApiError) as error:
                self.routes.dispatch('GET',['api','financeiro','relatorio.pdf'],query=self.query,token=token)
            self.assertEqual(error.exception.status,expected)
        status,pdf,headers=self.routes.dispatch('GET',['api','financeiro','relatorio.pdf'],query=self.query,token=self.token)
        self.assertEqual(status,200);self.assertTrue(pdf.startswith(b'%PDF-'))
        self.assertEqual(headers['Content-Type'],'application/pdf')
        text='\n'.join(p.extract_text() for p in PdfReader(BytesIO(pdf)).pages)
        self.assertEqual(len(PdfReader(BytesIO(pdf)).pages),3)
        for expected in ['Copos','Administrador','Cliente aberto','R$ 175,00','Página 1 de 3','R$ 410,00']:
            self.assertIn(expected,text)
        Path('/tmp/inova-finance-report-test.pdf').write_bytes(pdf)
        self.assertNotIn('Adesivo <especial>',text)
        self.assertNotIn('Pendente atual',text)
        response={}
        app=WsgiApplication(SimpleNamespace(routes=self.routes))
        def start(status,headers): response.update(status=status,headers=dict(headers))
        body=b''.join(app({'REQUEST_METHOD':'GET','PATH_INFO':'/api/financeiro/relatorio.pdf','QUERY_STRING':'inicio=2026-10-01&fim=2026-10-31','HTTP_COOKIE':'publigraf_session='+self.token},start))
        self.assertEqual(response['headers']['Content-Type'],'application/pdf')
        self.assertEqual(response['headers']['Cache-Control'],'no-store')
        self.assertTrue(body.startswith(b'%PDF-'))
        # O arquivo é gerado em memória, sem guardar PDFs no servidor ou alterar registros.
        with database_connection(self.db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM registros').fetchone()[0],5)

    def test_development_http_adapter_and_json_unchanged(self):
        root = Path(__file__).resolve().parents[1]
        app = Application(Settings(root,self.db,root,'127.0.0.1',0,6291456))
        server = app.create_server()
        thread = threading.Thread(target=server.serve_forever);thread.start()
        try:
            url=f'http://127.0.0.1:{server.server_port}'
            request=urllib.request.Request(url+'/api/financeiro/relatorio.pdf?inicio=2026-10-01&fim=2026-10-31',headers={'Cookie':'publigraf_session='+self.token})
            with urllib.request.urlopen(request) as response:
                self.assertEqual(response.headers['Content-Type'],'application/pdf')
                self.assertTrue(response.read().startswith(b'%PDF-'))
            with urllib.request.urlopen(url+'/api/health') as response:
                self.assertEqual(json.load(response)['status'],'ok')
        finally:
            server.shutdown();server.server_close();thread.join()

    def test_consolidated_totals_ticket_and_payment_history(self):
        data=period_data(self.routes.finance,self.query)
        groups=consolidated(data)
        self.assertEqual(groups['quantidade'],4)  # 2 pedidos novos + 2 vendas rápidas; parcelas não são vendas.
        self.assertEqual(groups['ticket'],102.5)
        self.assertEqual(round(sum(v['total'] for _,v in groups['atendimentos']),2),groups['vendido'])
        self.assertEqual(round(sum(v for _,v in groups['categorias']),2),data['resumo']['saidas'])
        self.assertEqual(sum(x['saldo_fim'] for x in groups['maiores_pendencias'])+groups['demais_pendencias_total'],485)
        for start,end in [('2026-10-01','2026-10-31'),('2026-09-01','2026-12-31'),('2020-01-01','2026-12-31')]:
            report=period_data(self.routes.finance,{'inicio':[start],'fim':[end]})
            label,points=evolution(report)
            self.assertLessEqual(len(points),31)
            self.assertAlmostEqual(sum(p['recebido'] for p in points),report['resumo']['recebido'],2)
            self.assertAlmostEqual(sum(p['saidas'] for p in points),report['resumo']['saidas'],2)
        historical=period_data(self.routes.finance,{'inicio':['2026-09-01'],'fim':['2026-09-30']})
        self.assertEqual(historical['resumo']['recebido'],50)
        self.assertEqual(historical['resumo']['pendente_anterior']+historical['resumo']['pendente_periodo'],250)
        Path('/tmp/inova-finance-report-historical.pdf').write_bytes(build_pdf(historical,self.user))

    def test_rankings_keep_unknown_sellers_and_all_categories(self):
        data=period_data(self.routes.finance,self.query)
        data['vendas']=[{'atendimento':f'Atendimento {i}','total':i+1,'tipo':'pedido'} for i in range(20)]+[{'atendimento':'Não informado','total':50,'tipo':'pedido'}]
        data['por_categoria']={f'Categoria {i}':i+1 for i in range(20)}
        data['por_forma']={name:i+1 for i,name in enumerate(['PIX','Dinheiro','Cartão de débito','Cartão de crédito','Transferência','Boleto','Link de pagamento','Outro','Não informado'])}
        data['resumo']['saidas']=sum(data['por_categoria'].values())
        data['resumo']['recebido']=sum(data['por_forma'].values())
        data['resumo']['pedidos']=260
        data['resumo']['vendas_rapidas']=0
        data['saidas']=[{'data_saida':'2026-10-10','categoria':'Categoria longa de material','descricao':'Descrição longa resumida para conferência '*12,'valor':42} for _ in range(5)]
        data['pendencias'] += [{'numero':str(2000+i),'cliente':'Nome de cliente muito extenso para não cortar a tabela '*10,'saldo_fim':10,'origem':'Do período'} for i in range(20)]
        data['resumo']['pendente_periodo']+=200
        groups=consolidated(data)
        self.assertEqual(len(groups['atendimentos']),7)
        self.assertEqual(round(sum(v['total'] for _,v in groups['atendimentos']),2),260)
        self.assertIn('Sem vínculo informado',[n for n,_ in groups['atendimentos']])
        self.assertEqual(sum(v for _,v in groups['categorias']),210)
        self.assertEqual(groups['categorias'][-1][0],'Outras categorias')
        pdf=build_pdf(data,{'nome':'Responsável com nome muito longo '*30})
        self.assertEqual(len(PdfReader(BytesIO(pdf)).pages),3)
        Path('/tmp/inova-finance-report-max-groups.pdf').write_bytes(pdf)

    def test_many_orders_long_text_and_empty_period(self):
        with database_connection(self.db) as c:
            for i in range(105):
                d={'tipo':'Pedido','number':str(1000+i),'data':'2026-10-10','total':10,'items':[{'desc':'Descrição longa '*250 if i==104 else 'Item '+str(i),'qtd':1,'valor':10}], 'cliente':{'nome':'Cliente '+str(i)}}
                c.execute('INSERT INTO registros VALUES (?,?,?,?,?,?,?)',(str(i),'documento',str(1000+i),'Cliente','Arte-Final','2026-10-10',json.dumps(d)))
        data=period_data(self.routes.finance,self.query)
        self.assertEqual(len(data['pedidos']),108)
        pdf=build_pdf(data,self.user)
        reader=PdfReader(BytesIO(pdf));text='\n'.join(p.extract_text() for p in reader.pages)
        self.assertEqual(len(reader.pages),3)
        self.assertEqual(consolidated(data)['quantidade'],109)
        self.assertEqual(consolidated(data)['vendido'],1460)
        self.assertIn('Demais: 104',text)
        self.assertEqual(consolidated(data)['demais_pendencias_total'],1040)
        Path('/tmp/inova-finance-report-many.pdf').write_bytes(pdf)
        for bad in [('2026-10-32',''),('2026-11-01','2026-10-01'),('20261001','')]:
            with self.assertRaises(ValidationError):period_data(self.routes.finance,{'inicio':[bad[0]],'fim':[bad[1]]})
        empty=period_data(self.routes.finance,{'inicio':['2020-01-01'],'fim':['2020-01-31']})
        self.assertEqual(empty['resumo']['recebido'],0)
        empty_pdf=build_pdf(empty,self.user)
        self.assertEqual(len(PdfReader(BytesIO(empty_pdf)).pages),3)
        Path('/tmp/inova-finance-report-empty.pdf').write_bytes(empty_pdf)

if __name__=='__main__': unittest.main()
