"""Pedidos vendidos: cálculos e persistência transacional."""
from __future__ import annotations
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4
from typing import Any
from math import isfinite
from .client_credit import lock_sql, used
from .database import database_connection
from .errors import ValidationError
from .pricing import square_meter_line_total, square_meter_unit_line_total, linear_meter_line_total, linear_snapshot
from .quick_sales import PAYMENT_METHODS
from .payments import FORMS
from .payment_dates import local_today, payment_date

STATUSES={"Aguardando aprovação","Aprovado","Aguardando pagamento","Enviar para produção","Aguardando Liberação de Produção","Produção","Aguardando acabamento","Pronto","Entregue","Cancelado"}
class OrderService:
 def __init__(self,path:Path): self.path=path
 def list(self,q:dict[str,list[str]]):
  busca=q.get('busca',[''])[0]; status=q.get('status',[''])[0]; inicio=q.get('inicio',[''])[0]; fim=q.get('fim',[''])[0]; p=max(1,int(q.get('pagina',['1'])[0])); n=min(100,max(1,int(q.get('por_pagina',['20'])[0]))); w=[]; a=[]
  if busca: w.append('(pedidos.numero LIKE ? OR clientes.nome LIKE ? OR clientes.telefone LIKE ? OR pedidos.vendedor_id LIKE ? OR pedidos.loja_id LIKE ?)'); a += [f'%{busca}%']*5
  if status: w.append('pedidos.status=?'); a.append(status)
  if inicio: w.append('pedidos.data_pedido>=?'); a.append(inicio)
  if fim: w.append('pedidos.data_pedido<=?'); a.append(fim)
  where=(' WHERE '+' AND '.join(w)) if w else ''
  base=' FROM pedidos LEFT JOIN clientes ON clientes.id=pedidos.cliente_id'
  with database_connection(self.path) as c:
   total=c.execute('SELECT COUNT(*)'+base+where,a).fetchone()[0]
   rows=c.execute('SELECT pedidos.*, clientes.nome cliente_nome'+base+where+' ORDER BY pedidos.criado_em DESC LIMIT ? OFFSET ?',(*a,n,(p-1)*n)).fetchall()
  return {'dados':[dict(r) for r in rows],'pagina':p,'por_pagina':n,'total':total,'total_paginas':max(1,(total+n-1)//n)}
 def get(self,id:str):
  with database_connection(self.path) as c:
   row=c.execute('SELECT pedidos.*,clientes.nome cliente_nome FROM pedidos LEFT JOIN clientes ON clientes.id=pedidos.cliente_id WHERE pedidos.id=?',(id,)).fetchone()
   if not row: raise ValidationError('Pedido não encontrado.')
   d=dict(row); d['itens']=[dict(x) for x in c.execute('SELECT * FROM pedido_itens WHERE pedido_id=? ORDER BY ordem',(id,))]; d['alteracoes']=[dict(x) for x in c.execute('SELECT * FROM pedido_alteracoes WHERE pedido_id=? ORDER BY criado_em DESC',(id,))]; d['historico']=[dict(x) for x in c.execute('SELECT historico_pedidos.*,usuarios.nome usuario_nome FROM historico_pedidos LEFT JOIN usuarios ON usuarios.id=historico_pedidos.usuario_id WHERE pedido_id=? ORDER BY criado_em DESC',(id,))]
   d['pagamentos']=[dict(x) for x in c.execute('SELECT * FROM pagamentos WHERE pedido_id=? ORDER BY data_pagamento, criado_em',(id,))]
  return d
 def save(self,data:Any,id:str|None=None,usuario_id:str|None=None):
  values,items=self._prepare(data,id); now=self._now(); new=id is None; id=id or str(uuid4())
  with database_connection(self.path) as c:
   c.execute('BEGIN IMMEDIATE')
   if new:
    allocated=c.execute('UPDATE sequencia_pedidos SET proximo_numero=proximo_numero+1 WHERE id=1 AND proximo_numero<=999999 RETURNING proximo_numero-1 AS numero').fetchone()
    if allocated is None: raise ValidationError('Não foi possível gerar o número do pedido.')
    values['numero']=f'{allocated["numero"]:06d}'; values['criado_em']=now
   else:
    old=c.execute(lock_sql(c,'SELECT * FROM pedidos WHERE id=?'),(id,)).fetchone()
    if not old: raise ValidationError('Pedido não encontrado.')
    if old['status']=='Entregue': raise ValidationError('Pedido entregue não pode ser alterado.')
    if values['valor_pago'] + 0.005 < float(old['valor_pago']):
     raise ValidationError('Pagamentos já registrados não podem ser reduzidos. Use o cancelamento do pagamento.')
    values['numero']=old['numero']; values['criado_em']=None
   credit=used(c,'pedido',id)/100
   if credit and values['cliente_id']!=old['cliente_id']: raise ValidationError('Pedido com crédito utilizado não pode trocar de cliente.')
   if not new and values['valor_pago']>float(old['valor_pago']) and values['valor_pago']+credit>values['total']+0.005: raise ValidationError('O pagamento excede a pendência após utilização de crédito.')
   values['saldo']=max(0,values['total']-values['valor_pago']-credit)
   values['vendedor_id']=usuario_id if new else old['vendedor_id']
   values['criado_por']=usuario_id if new else old['criado_por']
   values['atualizado_em']=now
   cols=['numero','cliente_id','loja_id','vendedor_id','origem_orcamento_id','data_pedido','prazo_entrega','status','subtotal','desconto_valor','desconto_percentual','total','valor_pago','saldo','forma_pagamento','quantidade_parcelas','data_vencimento','observacoes','criado_por','atualizado_em','cancelado_em','motivo_cancelamento']
   if new: c.execute('INSERT INTO pedidos (id,criado_em,'+','.join(cols)+') VALUES ('+','.join('?' for _ in range(len(cols)+2))+')',(id,now,*[values[x] for x in cols]))
   else: c.execute('UPDATE pedidos SET '+','.join(x+'=?' for x in cols)+' WHERE id=?',(*[values[x] for x in cols],id)); c.execute('DELETE FROM pedido_itens WHERE pedido_id=?',(id,))
   for i,item in enumerate(items): c.execute('INSERT INTO pedido_itens (id,pedido_id,produto_id,descricao,quantidade,unidade,largura,altura,area,valor_unitario,valor_total,acabamento,observacoes,ordem,preco_minimo,preco_m2) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(str(uuid4()),id,item['produto_id'],item['descricao'],item['quantidade'],item['unidade'],item['largura'],item['altura'],item['area'],item['valor_unitario'],item['valor_total'],item['acabamento'],item['observacoes'],i,item['preco_minimo'],item['preco_m2']))
   if not new:
    recorded=c.execute('SELECT COALESCE(SUM(valor),0) FROM pagamentos WHERE pedido_id=? AND cancelado_em IS NULL',(id,)).fetchone()[0]
    if float(old['valor_pago']) > float(recorded) + 0.005:
     c.execute('INSERT INTO pagamentos (id,pedido_id,data_pagamento,valor,forma_pagamento,quantidade_parcelas,recebido_por,criado_em) VALUES (?,?,?,?,?,?,?,?)',
               (str(uuid4()),id,payment_date(old['criado_em'],old['data_pedido']),float(old['valor_pago'])-float(recorded),old['forma_pagamento'] or 'outro',1,None,''))
   baseline=float(old['valor_pago']) if not new else 0
   increment=values['valor_pago']-baseline
   if increment>0.005:
    c.execute('INSERT INTO pagamentos (id,pedido_id,data_pagamento,valor,forma_pagamento,quantidade_parcelas,recebido_por,criado_em,observacao) VALUES (?,?,?,?,?,?,?,?,?)',
              (str(uuid4()),id,local_today(),increment,values['forma_pagamento'],1,usuario_id,now,'Registro de recebimento pelo servidor.'))
   c.execute('INSERT INTO pedido_alteracoes VALUES (?,?,?,?,?)',(str(uuid4()),id,'criado' if new else 'editado','Totais recalculados pelo servidor.',now))
   if new:self._history(c,id,usuario_id,'criação do pedido',None,None,values['numero'],'Pedido criado.',now)
   else:
    self._history(c,id,usuario_id,'edição',None,None,None,'Pedido editado.',now)
    for field,label in [('status','alteração de status'),('total','alteração de valor'),('valor_pago','pagamento'),('prazo_entrega','mudança de prazo'),('cliente_id','troca de cliente')]:
     if str(old[field] or '')!=str(values[field] or ''):self._history(c,id,usuario_id,label,field,old[field],values[field],None,now)
  return self.get(id)
 def cancel(self,id:str,data:Any,usuario_id:str|None=None):
  reason=str((data or {}).get('motivo_cancelamento','')).strip()
  if not reason: raise ValidationError('Informe o motivo do cancelamento.')
  with database_connection(self.path) as c:
   if not c.execute('SELECT 1 FROM pedidos WHERE id=?',(id,)).fetchone(): raise ValidationError('Pedido não encontrado.')
   now=self._now(); c.execute("UPDATE pedidos SET status='Cancelado',cancelado_em=?,motivo_cancelamento=?,atualizado_em=? WHERE id=?",(now,reason,now,id)); c.execute('INSERT INTO pedido_alteracoes VALUES (?,?,?,?,?)',(str(uuid4()),id,'cancelado',reason,now))
   self._history(c,id,usuario_id,'cancelamento','status',None,'Cancelado',reason,now)
  return self.get(id)
 def duplicate(self,id:str,usuario_id:str|None=None):
  d=self.get(id); d.pop('numero',None); d['status']='Aguardando aprovação'; d['valor_pago']=0; d['forma_pagamento']=None; d['motivo_cancelamento']=''; d['cancelado_em']=None; return self.save(d,usuario_id=usuario_id)
 def update_status(self,id,status,usuario_id=None):
  if status not in STATUSES:raise ValidationError('Status inválido.')
  with database_connection(self.path) as c:
   old=c.execute('SELECT status FROM pedidos WHERE id=?',(id,)).fetchone()
   if not old:raise ValidationError('Pedido não encontrado.')
   now=self._now();c.execute('UPDATE pedidos SET status=?,atualizado_em=? WHERE id=?',(status,now,id));self._history(c,id,usuario_id,'marcação como entregue' if status=='Entregue' else ('reabertura' if old['status']=='Cancelado' else 'alteração de status'),'status',old['status'],status,None,now)
  return self.get(id)
 def _history(self,c,pedido,usuario,acao,campo,anterior,novo,obs,now):c.execute('INSERT INTO historico_pedidos VALUES (?,?,?,?,?,?,?,?,?)',(str(uuid4()),pedido,usuario,acao,campo,str(anterior) if anterior is not None else None,str(novo) if novo is not None else None,obs,now))
 def _prepare(self,d:Any,existing_id:str|None=None):
  if not isinstance(d,dict): raise ValidationError('Dados do pedido inválidos.')
  status=str(d.get('status','Aguardando aprovação')); 
  if status not in STATUSES: raise ValidationError('Status inválido.')
  items=d.get('itens') or []
  if not isinstance(items,list) or not items: raise ValidationError('Informe ao menos um item.')
  old_items=[]
  if existing_id:
   with database_connection(self.path) as connection:
    old_items=connection.execute('SELECT * FROM pedido_itens WHERE pedido_id=? ORDER BY ordem',(existing_id,)).fetchall()
  out=[]; subtotal=0.0
  for index,x in enumerate(items):
   if not isinstance(x,dict): raise ValidationError('Item do pedido inválido.')
   try: q=float(x.get('quantidade',0)); v=float(x.get('valor_unitario',0))
   except: raise ValidationError('Quantidade ou valor unitário inválido.')
   if not isfinite(q) or not isfinite(v) or q<=0 or v<0 or not str(x.get('descricao','')).strip(): raise ValidationError('Itens precisam de descrição e quantidade positiva.')
   unit=str(x.get('unidade','unidade')); w=x.get('largura'); h=x.get('altura'); area=None
   rate_m2=None
   if unit=='metro_linear':
    old = next((dict(entry) for entry in old_items if entry['id']==x.get('id')), None)
    if old is None and index<len(old_items): old=dict(old_items[index])
    # O cadastro estruturado já armazena largura/altura em metros.
    with database_connection(self.path) as connection:
     width_cm=linear_snapshot(connection,x.get('produto_id'),
       {**old,'largura_faixa_cm':old['largura']*100} if old and old['largura'] is not None else None)
    try: h=float(h)
    except (ValueError,TypeError): raise ValidationError('Informe o comprimento em centímetros.')
    if not isfinite(h) or h<=0: raise ValidationError('O comprimento deve ser positivo.')
    measure_unit=str(x.get('medida_unidade') or 'm')
    if measure_unit=='cm': h/=100
    elif measure_unit!='m': raise ValidationError('Unidade das medidas inválida.')
    w=width_cm/100; minimum=None
    total=linear_meter_line_total(h*100,q,v)
   elif unit in ('metro_quadrado','metro_quadrado_unitario'):
    per_unit=unit=='metro_quadrado_unitario'
    if per_unit:
     try: rate_m2=float(x.get('preco_m2') if x.get('preco_m2') is not None else v)
     except (TypeError,ValueError):raise ValidationError('Informe o preço por metro quadrado.')
     if not isfinite(rate_m2) or rate_m2<=0:raise ValidationError('Informe o preço por metro quadrado.')
    try: w=float(w); h=float(h)
    except: raise ValidationError('Informe largura e altura para metro quadrado.')
    if not isfinite(w) or not isfinite(h) or w<=0 or h<=0: raise ValidationError('Medidas devem ser positivas.')
    measure_unit=str(x.get('medida_unidade') or 'm')
    if measure_unit=='cm': w/=100; h/=100
    elif measure_unit!='m': raise ValidationError('Unidade das medidas inválida.')
    area=w*h
    if v<=0: raise ValidationError('Informe o preço por metro quadrado.')
    if not q.is_integer(): raise ValidationError('Informe a quantidade inteira de peças.')
    if x.get('produto_id'):
     with database_connection(self.path) as connection:
      product=connection.execute('SELECT unidade_venda, preco_minimo FROM produtos WHERE id=?',(x['produto_id'],)).fetchone()
     old=old_items[index] if index<len(old_items) else None
     if per_unit and old and old['unidade']==unit and old['produto_id']==x['produto_id'] and old['preco_minimo'] is not None:
      minimum=old['preco_minimo']
     else:
      if not product or product['unidade_venda']!=unit: raise ValidationError('Selecione um produto válido vendido por m².')
      minimum=product['preco_minimo']
    else:
     try: minimum=float(x.get('preco_minimo') or 45)
     except (TypeError,ValueError): raise ValidationError('Preço mínimo do item inválido.')
    if not isfinite(minimum) or minimum<=0: raise ValidationError('Preço mínimo do item inválido.')
    if per_unit:
     v,total=square_meter_unit_line_total(area,q,rate_m2,minimum)
    else:
     total=square_meter_line_total(area,q,v,minimum)
    if index<len(old_items):
     old=old_items[index]
     if (old['unidade']==unit and old['produto_id']==(x.get('produto_id') or None)
         and old['quantidade']==q and old['largura']==w and old['altura']==h
         and old['valor_unitario']==v and (not per_unit or old['preco_m2']==rate_m2)
         and (x.get('produto_id') or old['preco_minimo'] in (None,minimum))):
      total=old['valor_total']
      minimum=old['preco_minimo'] or minimum
   else: minimum=None; total=round(q*v,2)
   subtotal+=total; out.append({'produto_id':x.get('produto_id') or None,'descricao':str(x['descricao']).strip(),'quantidade':q,'unidade':unit,'largura':w,'altura':h,'area':area,'valor_unitario':v,'valor_total':total,'preco_minimo':minimum,'preco_m2':rate_m2,'acabamento':str(x.get('acabamento','')),'observacoes':str(x.get('observacoes',''))})
  dv=max(0,float(d.get('desconto_valor',0) or 0)); dp=max(0,min(100,float(d.get('desconto_percentual',0) or 0))); total=max(0,subtotal-dv-subtotal*dp/100); paid=max(0,float(d.get('valor_pago',0) or 0))
  payment_method=str(d.get('forma_pagamento') or '').strip()
  if paid>0 and payment_method not in PAYMENT_METHODS | FORMS: raise ValidationError('Selecione uma forma de pagamento para o valor pago.')
  if paid>total+0.005: raise ValidationError('O valor pago não pode ser maior que o total do pedido.')
  v={k:(d.get(k) or None) for k in ['cliente_id','loja_id','vendedor_id','origem_orcamento_id','prazo_entrega','data_vencimento','observacoes','criado_por']}; v['forma_pagamento']=payment_method or None; v.update({'data_pedido':str(d.get('data_pedido') or local_today()),'status':status,'subtotal':subtotal,'desconto_valor':dv,'desconto_percentual':dp,'total':total,'valor_pago':paid,'saldo':total-paid,'quantidade_parcelas':int(d.get('quantidade_parcelas') or 1),'cancelado_em':d.get('cancelado_em'),'motivo_cancelamento':d.get('motivo_cancelamento')})
  return v,out
 @staticmethod
 def _now(): return datetime.now(timezone.utc).isoformat()

