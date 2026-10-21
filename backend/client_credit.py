"""Saldo derivado: crédito manual disponível menos pendências, nunca recebimentos."""
import json
import hashlib
import sqlite3
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from uuid import uuid4
from .database import database_connection
from .errors import ValidationError
from .payment_dates import document_payments


def cents(value):
    try:
        number = Decimal(str(value or 0))
        if not number.is_finite(): raise ValueError()
        return int((number * 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
    except (ValueError, InvalidOperation, OverflowError):
        raise ValidationError('Valor monetário inválido.')


def lock_sql(c, sql):
    return sql if isinstance(c, sqlite3.Connection) else sql + ' FOR UPDATE'


def used(c, origin, order_id):
    row = c.execute("SELECT COALESCE(SUM(-centavos),0) FROM cliente_creditos WHERE tipo='uso' AND origem=? AND pedido_id=?",(origin,order_id)).fetchone()
    return int(row[0])


def pending(total, paid, credit=0):
    return max(0,cents(total)-cents(paid)-cents(credit))


class ClientCreditService:
    def __init__(self,path): self.path=path

    def _client(self,c,id,lock=False):
        sql='SELECT id,nome FROM clientes WHERE id=?'
        row=c.execute(lock_sql(c,sql) if lock else sql,(id,)).fetchone()
        if not row: raise ValidationError('Cliente não encontrado.')
        return row

    def _available(self,c,id):
        return int(c.execute('SELECT COALESCE(SUM(centavos),0) FROM cliente_creditos WHERE cliente_id=?',(id,)).fetchone()[0])

    def _orders(self,c,id):
        result=[]
        for r in c.execute("SELECT * FROM pedidos WHERE cliente_id=? AND status!='Cancelado' AND cancelado_em IS NULL",(id,)):
            result.append({'id':r['id'],'origem':'pedido','numero':r['numero'],'pendencia':pending(r['total'],r['valor_pago'],float(r['credito_utilizado']))/100})
        for r in c.execute("SELECT id,numero,dados_json FROM registros WHERE categoria='documento'"):
            try: d=json.loads(r['dados_json'])
            except (ValueError,TypeError): continue
            if not isinstance(d,dict): continue
            client=d.get('cliente')
            if not isinstance(client,dict) or d.get('tipo')!='Pedido' or d.get('status')=='Cancelado' or client.get('id')!=id: continue
            paid=sum(cents(p['valor']) for p in document_payments(d))
            result.append({'id':r['id'],'origem':'documento','numero':r['numero'],'pendencia':max(0,cents(d.get('total'))-paid-used(c,'documento',r['id']))/100})
        return result

    def summaries(self,ids):
        # Uma leitura por página, inclusive no autocomplete de clientes.
        result={id:{'pendencias':0,'credito_disponivel':0,'saldo':0} for id in ids}
        if not result:return result
        with database_connection(self.path) as c:
            c.execute('BEGIN' if isinstance(c,sqlite3.Connection) else 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
            for r in c.execute('SELECT cliente_id,SUM(centavos) valor FROM cliente_creditos GROUP BY cliente_id'):
                if r['cliente_id'] in result:result[r['cliente_id']]['credito_disponivel']=int(r['valor'])
            applied={(r['origem'],r['pedido_id']):int(r['valor']) for r in c.execute("SELECT origem,pedido_id,SUM(-centavos) valor FROM cliente_creditos WHERE tipo='uso' GROUP BY origem,pedido_id")}
            for r in c.execute("SELECT cliente_id,total,valor_pago,credito_utilizado FROM pedidos WHERE status!='Cancelado' AND cancelado_em IS NULL"):
                if r['cliente_id'] in result:result[r['cliente_id']]['pendencias']+=pending(r['total'],r['valor_pago'],r['credito_utilizado'])
            for r in c.execute("SELECT id,dados_json FROM registros WHERE categoria='documento'"):
                try:d=json.loads(r['dados_json'])
                except (ValueError,TypeError):continue
                if not isinstance(d,dict) or not isinstance(d.get('cliente'),dict):continue
                id=d['cliente'].get('id')
                if id not in result or d.get('tipo')!='Pedido' or d.get('status')=='Cancelado':continue
                paid=sum(cents(p['valor']) for p in document_payments(d))
                result[id]['pendencias']+=max(0,cents(d.get('total'))-paid-applied.get(('documento',r['id']),0))
        for value in result.values():
            value['saldo']=value['credito_disponivel']-value['pendencias']
            for key in value:value[key]/=100
        return result

    def summary(self,id,history=True):
        with database_connection(self.path) as c:
            c.execute('BEGIN' if isinstance(c,sqlite3.Connection) else 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
            client=self._client(c,id)
            orders=self._orders(c,id)
            credit=self._available(c,id)
            debt=sum(cents(o['pendencia']) for o in orders)
            result={'cliente_id':id,'cliente_nome':client['nome'],'pendencias':debt/100,'credito_disponivel':credit/100,'saldo':(credit-debt)/100,'pedidos':orders}
            if history:
                result['movimentacoes']=[{**dict(r),'valor':abs(int(r['centavos']))/100} for r in c.execute('SELECT * FROM cliente_creditos WHERE cliente_id=? ORDER BY criado_em,id',(id,))]
            return result

    def _actor(self,c,user,admin=False):
        row=c.execute('SELECT id,nome,perfil,ativo FROM usuarios WHERE id=?',((user or {}).get('id'),)).fetchone()
        if not row or not row['ativo'] or (admin and row['perfil']!='administrador'):
            raise PermissionError('Acesso não autorizado.')
        return row

    def post(self,id,data,user):
        if not isinstance(data,dict): raise ValidationError('Movimentação inválida.')
        kind=data.get('tipo','adicao')
        if kind not in {'adicao','ajuste','uso'}: raise ValidationError('Tipo de movimentação inválido.')
        amount=cents(data.get('valor'))
        if amount==0 or (kind!='ajuste' and amount<0) or abs(amount)>100000000000:
            raise ValidationError('Informe um valor válido, diferente de zero.')
        reason=str(data.get('motivo') or '').strip()
        key=str(data.get('chave') or '')
        if not reason or len(reason)>1000: raise ValidationError('Informe o motivo (até 1000 caracteres).')
        if not 16<=len(key)<=100: raise ValidationError('Chave da operação inválida.')
        origin=data.get('origem') or None; order_id=data.get('pedido_id') or None
        if bool(origin)!=bool(order_id) or (origin and origin not in {'documento','pedido'}): raise ValidationError('Referência de pedido inválida.')
        if kind=='uso' and not order_id: raise ValidationError('Selecione um pedido do cliente.')
        signature=hashlib.sha256(json.dumps([id,kind,amount,reason,origin,order_id,(user or {}).get('id')],ensure_ascii=False).encode()).hexdigest()
        with database_connection(self.path) as c:
            c.execute('BEGIN IMMEDIATE')
            actor=self._actor(c,user,kind!='uso')
            # Sempre pedido antes de cliente: mesma ordem dos salvamentos/pagamentos.
            order=None; doc=None; number=None
            if order_id:
                table='registros' if origin=='documento' else 'pedidos'
                order=c.execute(lock_sql(c,f'SELECT * FROM {table} WHERE id=?'),(order_id,)).fetchone()
                if not order: raise ValidationError('Pedido não encontrado.')
                if origin=='documento':
                    doc=json.loads(order['dados_json']); owner=(doc.get('cliente') or {}).get('id')
                    if doc.get('tipo')!='Pedido': raise ValidationError('Orçamento não pode utilizar crédito.')
                else: owner=order['cliente_id']
                if owner!=id: raise ValidationError('O pedido deve pertencer ao mesmo cliente.')
                number=order['numero']
            self._client(c,id,True)
            previous=c.execute('SELECT assinatura FROM cliente_creditos WHERE chave=?',(key,)).fetchone()
            if previous:
                if previous['assinatura']!=signature: raise ValidationError('Chave já utilizada em outra operação.')
            else:
                delta=-amount if kind=='uso' else amount
                available=self._available(c,id)
                if available+delta<0: raise ValidationError('Crédito disponível insuficiente.')
                now=datetime.now(timezone.utc).isoformat()
                if kind=='uso':
                    status=doc.get('status') if doc is not None else order['status']
                    if status=='Cancelado' or (doc is None and order['cancelado_em']): raise ValidationError('Pedido cancelado não pode utilizar crédito.')
                    paid=sum(cents(p['valor']) for p in document_payments(doc)) if doc is not None else cents(order['valor_pago'])
                    old_credit=used(c,origin,order_id)
                    total=cents(doc.get('total')) if doc is not None else cents(order['total'])
                    if amount>max(0,total-paid-old_credit): raise ValidationError('Valor maior que a pendência do pedido.')
                    applied=(old_credit+amount)/100
                    if doc is not None:
                        doc['creditoUtilizado']=applied; doc['valorRestante']=max(0,total-paid-old_credit-amount)/100; doc['atualizadoEm']=now
                        c.execute('UPDATE registros SET dados_json=?,atualizado_em=? WHERE id=?',(json.dumps(doc,ensure_ascii=False),now,order_id))
                    else:
                        c.execute('UPDATE pedidos SET credito_utilizado=?,saldo=?,atualizado_em=? WHERE id=?',(applied,max(0,total-paid-old_credit-amount)/100,now,order_id))
                        c.execute('INSERT INTO historico_pedidos VALUES (?,?,?,?,?,?,?,?,?)',(str(uuid4()),order_id,actor['id'],'Crédito do cliente','credito_utilizado',str(old_credit/100),str(applied),reason,now))
                c.execute('INSERT INTO cliente_creditos VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',(str(uuid4()),id,kind,delta,reason,actor['id'],actor['nome'],now,origin,order_id,number,key,signature))
        return self.summary(id)
