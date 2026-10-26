"""Sequência comercial separada do financeiro e protegida pela transação do documento."""
import hashlib
import json
from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo
from .database import database_connection
from .client_credit import lock_sql
from .errors import ValidationError

TZ = ZoneInfo('America/Sao_Paulo')
DAYS = (1, 3, 5)
RESULTS = ('Sem retorno', 'Cliente está analisando', 'Cliente pediu mais prazo',
           'Dúvida respondida', 'Cliente aprovou', 'Cliente desistiu', 'Outro',
           'Cliente pediu prazo para analisar', 'Cliente demonstrou interesse',
           'Cliente ficou com dúvida', 'Cliente solicitou alteração', 'Cliente não respondeu', 'Cliente recusou')
CLOSE_REASONS = ('Orçamento aprovado', 'Cliente desistiu', 'Sem interesse',
                 'Sem retorno após as tentativas', 'Orçamento recusado', 'Orçamento expirado', 'Outro')


def now():
    return datetime.now(TZ)


def business_date(start, days, holidays=()):
    """Sábado conta; domingo e feriados explicitamente fornecidos não contam."""
    current = start
    for _ in range(days):
        current += timedelta(days=1)
        while current.weekday() == 6 or current.date() in holidays:
            current += timedelta(days=1)
    return current


def event(c, id, tracking, action, actor, data=None, key=None, signature=''):
    stamp=now()
    last=c.execute('SELECT MAX(criado_em) FROM comercial_eventos WHERE documento_id=?',(id,)).fetchone()[0]
    if last and datetime.fromisoformat(last)>=stamp:
        stamp=datetime.fromisoformat(last)+timedelta(microseconds=1)
    c.execute('INSERT INTO comercial_eventos VALUES (?,?,?,?,?,?,?,?,?,?,?)',
              (str(uuid4()), id, tracking['ciclo'] if tracking else 0, key or str(uuid4()),
               signature, action, tracking['etapa'] if tracking else None,
               json.dumps(data or {}, ensure_ascii=False), actor['id'], actor['nome'], stamp.isoformat()))


def stop(c, id, document, actor, deleted=False):
    """Chamado dentro da mesma transação do status/conversão/exclusão."""
    row = c.execute('SELECT * FROM comercial_acompanhamentos WHERE documento_id=?', (id,)).fetchone()
    if not row:
        return
    reason = ('Registro excluído' if deleted else 'Conversão em pedido' if document.get('tipo') == 'Pedido'
              else 'Aprovação' if document.get('status') == 'Aprovado'
              else 'Recusa' if document.get('status') == 'Recusado' else None)
    if not reason:
        return
    if row['estado']=='ativo':
        c.execute("UPDATE comercial_acompanhamentos SET estado='concluido',motivo=?,versao=versao+1 WHERE documento_id=?", (reason,id))
    if c.execute('SELECT 1 FROM comercial_eventos WHERE documento_id=? AND ciclo=? AND acao=?',(id,row['ciclo'],reason)).fetchone():
        return
    event(c,id,row,reason,actor or {'id':'sistema','nome':'Sistema'})


class CommercialFollowupService:
    def __init__(self,path):
        self.path=path

    def _doc(self,c,id,lock=False):
        sql="SELECT dados_json FROM registros WHERE id=? AND categoria='documento'"
        row=c.execute(lock_sql(c,sql) if lock else sql,(id,)).fetchone()
        if not row:
            raise ValidationError('Orçamento não encontrado.')
        return json.loads(row['dados_json'])

    def _view(self,c,id,doc,history=True,row=None,new=None):
        if row is None:row=c.execute('SELECT * FROM comercial_acompanhamentos WHERE documento_id=?',(id,)).fetchone()
        client=doc.get('cliente') or {}
        linked=c.execute('SELECT nome,whatsapp,telefone FROM clientes WHERE id=?',(client.get('id'),)).fetchone() if client.get('id') else None
        contact=dict(linked) if linked else client
        last=c.execute("SELECT criado_em FROM comercial_eventos WHERE documento_id=? AND (acao='Resultado registrado' OR acao='Orçamento aberto para envio pelo WhatsApp' OR acao LIKE ?) ORDER BY criado_em DESC,id DESC LIMIT 1",(id,'Retorno de %')).fetchone()
        base={'telefone':contact.get('whatsapp') or contact.get('telefone') or '', 'ultimo_atendimento':last['criado_em'] if last else None, 'id':id,'numero':doc.get('orcamentoOrigemNumero') or doc.get('number',doc.get('numero','')),
              'cliente':contact.get('nome') or client.get('nome',''),'total':doc.get('total',0),
              'novo':bool(c.execute('SELECT 1 FROM comercial_novos WHERE documento_id=?',(id,)).fetchone()) if new is None else new,
              'permitido':doc.get('tipo')=='Orçamento' and doc.get('status') not in ('Aprovado','Recusado')}
        if not row:
            base.update({'acompanhamento':None,'historico':[{**dict(e),'dados':json.loads(e['dados_json'])} for e in c.execute('SELECT * FROM comercial_eventos WHERE documento_id=? ORDER BY criado_em,id',(id,))] if history else []})
        else:
            d=dict(row);dates=json.loads(d.pop('datas_json'));d['datas']=dates
            d['previsto']=dates[d['etapa']] if d['estado']=='ativo' and d['etapa']<3 else None
            # Defesa de consulta: mesmo um registro antigo/importado fechado não gera cobrança.
            if not base['permitido'] and d['estado']=='ativo':
                d['estado']='concluido';d['motivo']='Orçamento encerrado';d['previsto']=None
            target=datetime.fromisoformat(d['previsto']) if d['previsto'] else None
            d['situacao']=('Última tentativa realizada' if d['estado']=='ativo' and d['etapa']>=3 else 'Concluído') if not target else 'Atrasado' if target.date()<now().date() else 'Hoje' if target.date()==now().date() else 'Futuro'
            d['disponivel']=bool(target and target<=now() and base['permitido'])
            base['acompanhamento']=d
            base['historico']=[{**dict(e),'dados':json.loads(e['dados_json'])} for e in c.execute(
                'SELECT * FROM comercial_eventos WHERE documento_id=? ORDER BY criado_em,id',(id,))] if history else []
        return base

    def get(self,id):
        with database_connection(self.path) as c:
            return self._view(c,id,self._doc(c,id))

    def listing(self):
        with database_connection(self.path) as c:
            rows=c.execute("SELECT r.id,r.dados_json,a.*,n.documento_id AS new_id FROM registros r LEFT JOIN comercial_acompanhamentos a ON a.documento_id=r.id LEFT JOIN comercial_novos n ON n.documento_id=r.id WHERE r.categoria='documento'").fetchall()
            data=[]
            for r in rows:
                tracking=dict(r);id=tracking.pop('id');doc=json.loads(tracking.pop('dados_json'));new=bool(tracking.pop('new_id'))
                if not tracking['documento_id'] and (doc.get('tipo')!='Orçamento' or doc.get('status') in ('Aprovado','Recusado')):
                    continue
                data.append(self._view(c,id,doc,False,tracking if tracking['documento_id'] else None,new))
            data.sort(key=lambda d:(d['acompanhamento'] is None,d['acompanhamento']['estado']!='ativo' if d['acompanhamento'] else False,d['acompanhamento']['previsto'] or '' if d['acompanhamento'] else '',str(d['numero']),d['id']))
            completed=c.execute("SELECT COUNT(*) FROM comercial_eventos WHERE acao='Resultado registrado'").fetchone()[0]
            return {'dados':data,'agora':now().isoformat(),'resumo':{
                'hoje':sum(bool(d['acompanhamento']) and d['acompanhamento']['situacao']=='Hoje' for d in data),
                'atrasados':sum(bool(d['acompanhamento']) and d['acompanhamento']['situacao']=='Atrasado' for d in data),
                'concluidos':completed}}

    def mutate(self,id,payload,actor):
        if not isinstance(payload,dict):raise ValidationError('Dados inválidos.')
        key=str(payload.get('chave') or '').strip()
        if not key or len(key)>100:raise ValidationError('Chave da operação obrigatória.')
        signature=hashlib.sha256(json.dumps([id,actor['id'],payload],sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        action=payload.get('acao'); timestamp=now()
        with database_connection(self.path) as c:
            c.execute('BEGIN IMMEDIATE')
            doc=self._doc(c,id,True)  # mesmo bloqueio usado no salvamento/conversão
            previous=c.execute('SELECT assinatura FROM comercial_eventos WHERE chave=?',(key,)).fetchone()
            if previous:
                if previous['assinatura']!=signature:raise ValidationError('Chave já utilizada em outra operação.')
                return self._view(c,id,doc)
            if doc.get('tipo')!='Orçamento' or doc.get('status') in ('Aprovado','Recusado'):
                raise ValidationError('Este orçamento está encerrado e não aceita novas cobranças.')
            row=c.execute('SELECT * FROM comercial_acompanhamentos WHERE documento_id=?',(id,)).fetchone()
            t=dict(row) if row else None
            info={}; end_reason=None
            if action in ('iniciar','reabrir') or (action=='abrir' and payload.get('modelo')=='budget' and not t):
                manual=action in ('iniciar','reabrir')
                eligible=c.execute('SELECT 1 FROM comercial_novos WHERE documento_id=?',(id,)).fetchone()
                if not manual and not eligible:
                    event(c,id,None,'Orçamento aberto para envio pelo WhatsApp',actor,{},key,signature)
                    return self._view(c,id,doc)
                if t and (t['estado']=='ativo' or action!='reabrir'):
                    raise ValidationError('O acompanhamento já existe. Atualize a consulta.')
                if action=='reabrir' and not t:raise ValidationError('Não há acompanhamento para reabrir.')
                cycle=(t['ciclo']+1) if t else 1;version=(t['versao']+1) if t else 1
                dates=[business_date(timestamp,days).isoformat() for days in DAYS]
                c.execute('''INSERT INTO comercial_acompanhamentos VALUES (?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(documento_id) DO UPDATE SET ciclo=excluded.ciclo,versao=excluded.versao,
                    estado=excluded.estado,motivo=excluded.motivo,etapa=excluded.etapa,inicio=excluded.inicio,
                    responsavel_id=excluded.responsavel_id,responsavel_nome=excluded.responsavel_nome,datas_json=excluded.datas_json''',
                    (id,cycle,version,'ativo','',0,timestamp.isoformat(),actor['id'],actor['nome'],json.dumps(dates)))
                t={'ciclo':cycle,'etapa':0}
                label='Orçamento aberto para envio pelo WhatsApp' if action=='abrir' else 'Acompanhamento reaberto' if action=='reabrir' else 'Acompanhamento iniciado manualmente'
                event(c,id,t,label,actor,{'datas':dates},key,signature)
            elif action=='abrir' and payload.get('modelo')=='budget':
                event(c,id,t,'Orçamento aberto para envio pelo WhatsApp',actor,{},key,signature)
            else:
                if not t or t['estado']!='ativo':raise ValidationError('Inicie o acompanhamento antes de registrar retornos.')
                if payload.get('versao')!=t['versao'] or payload.get('etapa')!=t['etapa']:
                    raise ValidationError('O acompanhamento mudou em outra aba. Atualize a consulta.')
                dates=json.loads(t['datas_json']);step=t['etapa']
                if action in ('resultado','abrir') and step>=3:
                    raise ValidationError('Última tentativa já realizada. Reagende ou encerre o acompanhamento.')
                if action in ('resultado','abrir') and datetime.fromisoformat(dates[step])>timestamp:
                    raise ValidationError('Aguarde a data e o horário previstos para este retorno.')
                if action=='abrir':
                    if payload.get('modelo')!='followup'+str(DAYS[step]):raise ValidationError('Modelo incompatível com a etapa atual.')
                    label=f'Retorno de {DAYS[step]} dia(s) útil(eis) aberto';info={'modelo':payload.get('modelo')}
                elif action=='resultado':
                    result=payload.get('resultado');note=str(payload.get('observacao') or '').strip()
                    if result not in RESULTS:raise ValidationError('Selecione o resultado do contato.')
                    if not note:raise ValidationError('Informe uma observação sobre o contato.')
                    if len(note)>4000:raise ValidationError('A observação deve ter até 4000 caracteres.')
                    if result=='Cliente desistiu' and payload.get('confirmar_encerramento') is not True:
                        raise ValidationError('Confirme o encerramento do acompanhamento por desistência.')
                    end=result in ('Cliente aprovou','Cliente desistiu')
                    reason=result if result in ('Cliente aprovou','Cliente desistiu') else 'Última tentativa realizada' if step==2 else ''
                    c.execute('UPDATE comercial_acompanhamentos SET etapa=?,estado=?,motivo=?,versao=versao+1 WHERE documento_id=?',
                              (step+1,'concluido' if end else 'ativo',reason,id))
                    label='Resultado registrado';info={'resultado':result,'observacao':note,'modelo':'followup'+str(DAYS[step])}
                    if end:end_reason=reason
                elif action=='reagendar':
                    note=str(payload.get('motivo') if 'motivo' in payload else payload.get('observacao') or '').strip()
                    if not note:raise ValidationError('Informe o motivo para reagendar o retorno.')
                    if len(note)>4000:raise ValidationError('A observação deve ter até 4000 caracteres.')
                    try:target=datetime.strptime(str(payload.get('data',''))+' '+str(payload.get('hora','')),'%Y-%m-%d %H:%M').replace(tzinfo=TZ)
                    except ValueError:raise ValidationError('Informe nova data e novo horário válidos.')
                    if target<=timestamp:raise ValidationError('Escolha uma data e horário futuros.')
                    step=min(step,2)
                    extra=str(payload.get('observacao') or '').strip()
                    if len(extra)>4000:raise ValidationError('A observação deve ter até 4000 caracteres.')
                    info={'motivo':note,'anterior':dates[step],'nova':target.isoformat(),'observacao':str(payload.get('observacao') or '').strip()};dates[step]=target.isoformat()
                    c.execute("UPDATE comercial_acompanhamentos SET datas_json=?,etapa=?,motivo='',versao=versao+1 WHERE documento_id=?",(json.dumps(dates),step,id))
                    label='Retorno reagendado'
                elif action=='observacao':
                    note=str(payload.get('observacao') or '').strip()
                    if not note or len(note)>4000:raise ValidationError('Informe uma observação de até 4000 caracteres.')
                    c.execute('UPDATE comercial_acompanhamentos SET versao=versao+1 WHERE documento_id=?',(id,))
                    label='Observação adicionada';info={'observacao':note}
                elif action=='encerrar':
                    note=str(payload.get('observacao') or '').strip()
                    reason=str(payload.get('motivo') or '').strip()
                    if reason and reason not in CLOSE_REASONS:raise ValidationError('Selecione um motivo válido.')
                    if (not reason or reason=='Outro') and not note:raise ValidationError('Informe o motivo do encerramento.')
                    if len(note)>4000:raise ValidationError('A observação deve ter até 4000 caracteres.')
                    c.execute("UPDATE comercial_acompanhamentos SET estado='concluido',motivo=?,versao=versao+1 WHERE documento_id=?",(reason or 'Encerramento manual',id))
                    label='Encerramento manual';info={'observacao':note,'motivo':reason or note}
                else:raise ValidationError('Ação inválida.')
                event(c,id,t,label,actor,info,key,signature)
                if end_reason:event(c,id,t,'Encerramento',actor,{'motivo':end_reason})
            return self._view(c,id,doc)
