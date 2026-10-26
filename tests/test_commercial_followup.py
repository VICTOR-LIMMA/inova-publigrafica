"""CRM testado exclusivamente em SQLite temporário, via HTTP autenticado."""
import json
import uuid
from datetime import datetime, timedelta
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from urllib.error import HTTPError
from tests.test_api import ApiTestCase
from tests.test_client_credit import ClientCreditTests
from backend.commercial_followup import business_date, TZ
from backend.database import database_connection, initialize, _postgres_sql
from backend.migrations import commercial_followup_v020

class CommercialTests(ApiTestCase):
    client=ClientCreditTests.client
    doc=ClientCreditTests.doc
    save=ClientCreditTests.save
    def setUp(self):
        super().setUp()
        self.clock=patch('backend.commercial_followup.now');self.now=self.clock.start()
        self.now.return_value=datetime(2026,10,24,9,30,tzinfo=TZ)
        self.c=self.client();self.d=self.doc(self.c,90,kind='Orçamento')
    def tearDown(self):
        self.clock.stop();super().tearDown()
    def get(self):return self.request('/api/comercial/'+self.d['id'])[1]
    def act(self,action,**kw):
        t=self.get()['acompanhamento'] or {}
        return self.request('/api/comercial/'+self.d['id'],'POST',{'acao':action,'chave':str(uuid.uuid4()),'etapa':t.get('etapa'),'versao':t.get('versao'),**kw})[1]
    def due(self,step=0):self.now.return_value=datetime.fromisoformat(self.get()['acompanhamento']['datas'][step])
    def test_weekdays_timezone_and_holiday_extension(self):
        start=self.now.return_value
        self.assertEqual([business_date(start,n).day for n in (1,3,5)],[26,28,30])
        for offset in range(7):
            d=start+timedelta(days=offset)
            self.assertNotEqual(business_date(d,1).weekday(),6)
            self.assertEqual(business_date(d,1).hour,9)
        self.assertEqual(business_date(start,1,[datetime(2026,10,26).date()]).day,27)
        self.assertEqual(business_date(start.replace(hour=23,minute=59),1).isoformat(),'2026-10-26T23:59:00-03:00')
    def test_open_starts_once_with_server_actor_and_does_not_change_document(self):
        before=self.request('/api/documentos')[1]
        self.assertIsNone(self.get()['acompanhamento'])
        a=self.act('abrir',modelo='budget',usuario_nome='FORJADO',inicio='1900-01-01')
        self.assertEqual(a['acompanhamento']['responsavel_nome'],'Administrador')
        self.assertTrue(a['acompanhamento']['inicio'].startswith('2026-10-24'))
        dates=a['acompanhamento']['datas']
        self.act('abrir',modelo='budget')
        self.assertEqual(dates,self.get()['acompanhamento']['datas'])
        self.assertEqual(before,self.request('/api/documentos')[1])
        self.assertEqual(self.get()['acompanhamento']['etapa'],0)
    def test_migration_old_records_remain_opt_in(self):
        with database_connection(self.auth.path) as c:
            before=c.execute('SELECT dados_json FROM registros WHERE id=?',(self.d['id'],)).fetchone()[0]
            commercial_followup_v020.downgrade(c)
        initialize(self.auth.path)
        self.assertFalse(self.get()['novo']);self.act('abrir',modelo='budget')
        self.assertIsNone(self.get()['acompanhamento'])
        self.act('iniciar');self.assertEqual(self.get()['acompanhamento']['etapa'],0)
        with database_connection(self.auth.path) as c:
            self.assertEqual(before,c.execute('SELECT dados_json FROM registros WHERE id=?',(self.d['id'],)).fetchone()[0])
            with self.assertRaises(ValueError):commercial_followup_v020.downgrade(c)
    def test_future_order_and_required_fields(self):
        self.act('abrir',modelo='budget')
        for action in ['resultado','abrir']:
            with self.assertRaises(HTTPError):self.act(action,modelo='followup1',resultado='Sem retorno',observacao='Teste')
        self.due()
        for payload in [{},{'resultado':'Sem retorno'},{'resultado':'Inválido','observacao':'Teste'}]:
            with self.assertRaises(HTTPError):self.act('resultado',**payload)
        with self.assertRaises(HTTPError):self.act('abrir',modelo='followup3')
        self.act('abrir',modelo='followup1');self.assertEqual(self.get()['acompanhamento']['etapa'],0)
    def test_three_attempts_late_and_same_day(self):
        self.act('iniciar');self.due();self.assertEqual(self.get()['acompanhamento']['situacao'],'Hoje')
        self.now.return_value+=timedelta(days=7)
        self.assertEqual(self.get()['acompanhamento']['situacao'],'Atrasado')
        for step in range(3):
            self.act('resultado',resultado='Sem retorno',observacao=f'Tentativa {step+1}')
        state=self.get();self.assertEqual(state['acompanhamento']['motivo'],'Última tentativa realizada')
        self.assertEqual(state['acompanhamento']['estado'],'ativo')
        self.assertEqual(sum(e['acao']=='Resultado registrado' for e in state['historico']),3)
        self.assertEqual(self.request('/api/comercial')[1]['resumo']['concluidos'],3)
        d=next(d for d in self.request('/api/documentos')[1] if d['id']==self.d['id'])
        self.assertEqual(d['status'],'Aguardando aprovação')
        with self.assertRaises(HTTPError):self.act('resultado',resultado='Sem retorno',observacao='Quarta')
        self.assertEqual(state['acompanhamento']['situacao'],'Última tentativa realizada')
        self.act('reagendar',data='2026-11-10',hora='10:00',motivo='Cliente pediu novo retorno')
        self.assertEqual(self.get()['acompanhamento']['etapa'],2)
        self.act('encerrar',motivo='Sem retorno após as tentativas')
        self.act('reabrir');self.assertEqual(self.get()['acompanhamento']['ciclo'],2)
    def test_reschedule_and_manual_close_preserve_history(self):
        self.act('iniciar');dates=self.get()['acompanhamento']['datas']
        for kw in [{'data':'2026-10-27','hora':'10:30'},{'observacao':'Motivo'},{'data':'2020-01-01','hora':'10:00','observacao':'Motivo'}]:
            with self.assertRaises(HTTPError):self.act('reagendar',**kw)
        self.act('reagendar',data='2026-10-27',hora='10:30',observacao='Cliente pediu')
        state=self.get();self.assertEqual(state['acompanhamento']['datas'][1:],dates[1:])
        self.assertEqual(state['historico'][-1]['dados']['anterior'],dates[0])
        self.act('encerrar',observacao='Encerrado manualmente')
        self.assertEqual(self.get()['acompanhamento']['motivo'],'Encerramento manual')
    def test_panel_queries_preserve_data_and_expose_linked_phone(self):
        client=self.request('/api/clientes/'+self.c)[1]
        self.request('/api/clientes/'+self.c,'PUT',{**client,'whatsapp':'(71) 99999-8888'})
        self.act('iniciar');self.due();self.act('resultado',resultado='Cliente demonstrou interesse',observacao='Retorno de teste')
        with database_connection(self.auth.path) as c:
            before=[tuple(r) for r in c.execute('SELECT * FROM comercial_eventos ORDER BY id')]
            tracking=[tuple(r) for r in c.execute('SELECT * FROM comercial_acompanhamentos')]
        for _ in range(3):
            listing=self.request('/api/comercial')[1]['dados'];detail=self.get()
            self.assertEqual(detail['telefone'],'(71) 99999-8888')
            self.assertEqual(listing[0]['ultimo_atendimento'],detail['ultimo_atendimento'])
        with database_connection(self.auth.path) as c:
            self.assertEqual(before,[tuple(r) for r in c.execute('SELECT * FROM comercial_eventos ORDER BY id')])
            self.assertEqual(tracking,[tuple(r) for r in c.execute('SELECT * FROM comercial_acompanhamentos')])
        self.assertEqual(detail['historico'][-1]['dados']['modelo'],'followup1')
    def test_listing_includes_unstarted_budgets_without_mutation(self):
        other=self.doc(self.c,25,kind='Orçamento')
        order=self.doc(self.c,10,kind='Pedido')
        with database_connection(self.auth.path) as c:
            before=c.execute('SELECT COUNT(*) FROM comercial_acompanhamentos').fetchone()[0]
        listing=self.request('/api/comercial')[1]['dados']
        self.assertEqual({self.d['id'],other['id']},{d['id'] for d in listing})
        self.assertTrue(all(d['acompanhamento'] is None for d in listing))
        with database_connection(self.auth.path) as c:
            self.assertEqual(before,c.execute('SELECT COUNT(*) FROM comercial_acompanhamentos').fetchone()[0])
        self.act('iniciar')
        listing=self.request('/api/comercial')[1]['dados']
        self.assertEqual({self.d['id'],other['id']},{d['id'] for d in listing})
        self.assertEqual(sum(d['acompanhamento'] is None for d in listing),1)
    def test_last_contact_query_uses_postgres_safe_parameter(self):
        from backend.commercial_followup import CommercialFollowupService
        class Guard:
            def __init__(self,connection):self.connection=connection
            def execute(self,query,params=()):
                translated=_postgres_sql(query)
                # psycopg rejects a raw SQL LIKE '%' while using %s placeholders.
                self_test.assertNotIn('Retorno de %',translated)
                return self.connection.execute(query,params)
        self_test=self
        with database_connection(self.auth.path) as c:
            view=CommercialFollowupService(self.auth.path)._view(Guard(c),self.d['id'],self.d)
        self.assertIsNone(view['ultimo_atendimento'])
    def test_observation_reason_and_closure_validation(self):
        self.act('iniciar');before=self.get()['acompanhamento']['datas']
        with self.assertRaises(HTTPError):self.act('observacao',observacao=' ')
        self.act('observacao',observacao='Nota independente')
        self.assertEqual(before,self.get()['acompanhamento']['datas'])
        for reason in ['Outro','Inválido']:
            with self.assertRaises(HTTPError):self.act('encerrar',motivo=reason)
        self.act('encerrar',motivo='Outro',observacao='Justificativa real')
        self.assertEqual(self.get()['historico'][-1]['dados']['motivo'],'Outro')
        self.assertEqual(self.get()['acompanhamento']['estado'],'concluido')

    def test_contact_approval_and_abandonment_do_not_change_budget(self):
        for result in ['Cliente aprovou','Cliente desistiu']:
            self.d=self.doc(self.c,90,kind='Orçamento');self.act('iniciar');self.due()
            if result=='Cliente desistiu':
                with self.assertRaises(HTTPError):self.act('resultado',resultado=result,observacao='Contato')
            self.act('resultado',resultado=result,observacao='Contato',confirmar_encerramento=True)
            self.assertEqual(self.get()['acompanhamento']['estado'],'concluido')
            d=next(d for d in self.request('/api/documentos')[1] if d['id']==self.d['id'])
            self.assertEqual(d['status'],'Aguardando aprovação')
    def test_status_save_conversion_and_kanban_close_tracking(self):
        for status in ['Aprovado','Recusado','Pedido']:
            self.d=self.doc(self.c,90,kind='Orçamento');self.act('iniciar')
            if status=='Pedido':self.request('/api/documentos/'+self.d['id']+'/converter-pedido','POST',{**self.d,'tipo':'Pedido'})
            else:self.request('/api/documentos/'+self.d['id']+'/status','POST',{'status':status,**({'motivoRecusa':'Valor'} if status=='Recusado' else {})})
            self.assertEqual(self.get()['acompanhamento']['estado'],'concluido')
            with self.assertRaises(HTTPError):self.act('reabrir')
        self.d=self.doc(self.c,90,kind='Orçamento');self.act('iniciar');self.save({**self.d,'status':'Aprovado'})
        self.assertEqual(self.get()['acompanhamento']['motivo'],'Aprovação')
    def test_duplicate_concurrent_calls_and_stale_tabs(self):
        key=str(uuid.uuid4());self.act('abrir',modelo='budget',chave=key);self.act('abrir',modelo='budget',chave=key,etapa=None,versao=None)
        self.assertEqual(len(self.get()['historico']),1)
        self.due();state=self.get()['acompanhamento']
        payload={'acao':'resultado','resultado':'Sem retorno','observacao':'Teste','etapa':0,'versao':state['versao'],'chave':str(uuid.uuid4())}
        def submit(p):
            try:return self.request('/api/comercial/'+self.d['id'],'POST',p)[0]
            except HTTPError as e:return e.code
        with ThreadPoolExecutor(max_workers=2) as pool:codes=list(pool.map(submit,[payload,payload]))
        self.assertEqual(codes,[200,200]);self.assertEqual(self.get()['acompanhamento']['etapa'],1)
        self.due(1);state=self.get()['acompanhamento'];payload.update(etapa=1,versao=state['versao'])
        with ThreadPoolExecutor(max_workers=2) as pool:codes=list(pool.map(submit,[{**payload,'chave':str(uuid.uuid4())} for _ in range(2)]))
        self.assertEqual(codes.count(200),1)
        self.assertEqual(sum(e['acao']=='Resultado registrado' for e in self.get()['historico']),2)
    def test_failure_rolls_back_tracking_and_history(self):
        with database_connection(self.auth.path) as c:
            c.execute("CREATE TRIGGER fail_commercial BEFORE INSERT ON comercial_eventos BEGIN SELECT RAISE(ABORT,'isolated failure'); END")
        with self.assertRaises(HTTPError):self.act('iniciar')
        self.assertIsNone(self.get()['acompanhamento']);self.assertEqual(self.get()['historico'],[])
        with database_connection(self.auth.path) as c:c.execute('DROP TRIGGER fail_commercial')
        self.act('iniciar');self.due()
        with database_connection(self.auth.path) as c:
            c.execute("CREATE TRIGGER fail_commercial BEFORE INSERT ON comercial_eventos BEGIN SELECT RAISE(ABORT,'isolated failure'); END")
        with self.assertRaises(HTTPError):self.act('resultado',resultado='Sem retorno',observacao='Teste')
        self.assertEqual(self.get()['acompanhamento']['etapa'],0);self.assertEqual(len(self.get()['historico']),1)
    def test_conversion_after_approval_is_logged_once(self):
        self.act('iniciar');self.d=self.save({**self.d,'status':'Aprovado'})
        self.d=self.request('/api/documentos/'+self.d['id']+'/converter-pedido','POST',{**self.d,'tipo':'Pedido'})[1]
        self.save(self.d)
        actions=[e['acao'] for e in self.get()['historico']]
        self.assertEqual(actions.count('Aprovação'),1);self.assertEqual(actions.count('Conversão em pedido'),1)
    def test_shared_read_auth_inactive_and_finance_unchanged(self):
        finance=self.request('/api/financeiro')[1]['resumo'];self.act('iniciar');admin=self.token
        self.auth.create_user('Outra pessoa','outra','senha-segura','vendedor');self.token,_=self.auth.login('outra','senha-segura')
        self.due();self.act('resultado',resultado='Dúvida respondida',observacao='Resposta')
        self.assertEqual(self.get()['historico'][-1]['usuario_nome'],'Outra pessoa')
        self.token=admin;self.assertEqual(self.request('/api/financeiro')[1]['resumo'],finance)
        self.token='invalid'
        with self.assertRaises(HTTPError) as e:self.get()
        self.assertEqual(e.exception.code,401)
        self.token=admin
        with database_connection(self.auth.path) as c:c.execute("UPDATE usuarios SET ativo=0 WHERE login='admin'")
        with self.assertRaises(HTTPError) as e:self.get()
        self.assertEqual(e.exception.code,401)

for name in dir(ApiTestCase):
    if name.startswith('test_') and name not in CommercialTests.__dict__:setattr(CommercialTests,name,None)
del ApiTestCase,ClientCreditTests
