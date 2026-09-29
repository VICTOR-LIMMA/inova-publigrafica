from datetime import datetime,timezone
from uuid import uuid4
from .database import database_connection
from .errors import ValidationError
FORMS={'PIX','dinheiro','cartao_debito','cartao_credito','transferencia','boleto','link_pagamento','Link de pagamento','outro'}
class PaymentService:
 def __init__(self,path):self.path=path
 def add(self,pedido,data,user=None):
  try:value=float((data or {}).get('valor',0))
  except:raise ValidationError('Valor de pagamento inválido.')
  form=str((data or {}).get('forma_pagamento',''))
  if value<=0 or form not in FORMS:raise ValidationError('Dados de pagamento inválidos.')
  now=self.now();id=str(uuid4())
  with database_connection(self.path) as c:
   if not c.execute('SELECT 1 FROM pedidos WHERE id=?',(pedido,)).fetchone():raise ValidationError('Pedido não encontrado.')
   c.execute('INSERT INTO pagamentos VALUES (?,?,?,?,?,?,?,?,?,?,?)',(id,pedido,data.get('data_pagamento') or now[:10],value,form,int(data.get('quantidade_parcelas') or 1),data.get('observacao'),user,now,None,None));self.recalc(c,pedido);self.history(c,pedido,user,'pagamento','valor_pago',None,value,data.get('observacao'),now)
  return self.list(pedido)
 def cancel(self,id,data,user=None):
  reason=str((data or {}).get('motivo_cancelamento','')).strip()
  if not reason:raise ValidationError('Informe o motivo do cancelamento.')
  with database_connection(self.path) as c:
   p=c.execute('SELECT pedido_id,valor FROM pagamentos WHERE id=? AND cancelado_em IS NULL',(id,)).fetchone()
   if not p:raise ValidationError('Pagamento não encontrado.')
   now=self.now();c.execute('UPDATE pagamentos SET cancelado_em=?,motivo_cancelamento=? WHERE id=?',(now,reason,id));self.recalc(c,p['pedido_id']);self.history(c,p['pedido_id'],user,'cancelamento de pagamento','valor_pago',p['valor'],None,reason,now)
  return self.list(p['pedido_id'])
 def list(self,pedido):
  with database_connection(self.path) as c:return [dict(x) for x in c.execute('SELECT * FROM pagamentos WHERE pedido_id=? ORDER BY data_pagamento DESC',(pedido,))]
 def recalc(self,c,pedido):
  paid=c.execute('SELECT COALESCE(SUM(valor),0) FROM pagamentos WHERE pedido_id=? AND cancelado_em IS NULL',(pedido,)).fetchone()[0];total=c.execute('SELECT total FROM pedidos WHERE id=?',(pedido,)).fetchone()[0];c.execute('UPDATE pedidos SET valor_pago=?,saldo=?,atualizado_em=? WHERE id=?',(paid,total-paid,self.now(),pedido))
 def history(self,c,p,u,a,f,old,new,obs,now):c.execute('INSERT INTO historico_pedidos VALUES (?,?,?,?,?,?,?,?,?)',(str(uuid4()),p,u,a,f,str(old) if old is not None else None,str(new) if new is not None else None,obs,now))
 @staticmethod
 def now():return datetime.now(timezone.utc).isoformat()
