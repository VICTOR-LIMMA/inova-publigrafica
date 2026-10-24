"""Rotas da API e respostas JSON compatíveis com o frontend atual."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .commercial_followup import CommercialFollowupService
from .client_credit import ClientCreditService
from .catalog import CatalogService
from .client_directory import client_directory
from .orders import OrderService
from .auth import AuthService
from .payments import PaymentService
from .quick_sales import QuickSaleService
from .dashboard import DashboardService
from .dashboard_details import DashboardDetailsService
from .finance import FinanceService
from .cash_out import CashOutService
from .delivery_schedule import DeliveryScheduleService
from .sequences import SequenceService
from .services import RecordService
from .notifications import order_snapshot


@dataclass
class ApiError(Exception):
    status: int
    code: str
    message: str


class ApiRoutes:
    COLLECTIONS = {"documentos": "documento", "os": "os"}

    def __init__(self, records: RecordService, cookie_secure: bool = False, database_engine: str = "sqlite", database_url_status: str = "ausente"):
        self.records = records
        self.sequences = SequenceService(records.database_path)
        self.catalog = CatalogService(records.database_path)
        self.client_credit = ClientCreditService(records.database_path)
        self.orders = OrderService(records.database_path)
        self.auth = AuthService(records.database_path)
        self.payments = PaymentService(records.database_path)
        self.quick_sales = QuickSaleService(records.database_path)
        self.dashboard = DashboardService(records.database_path)
        self.dashboard_details = DashboardDetailsService(records.database_path)
        self.finance = FinanceService(records.database_path)
        self.cash_out = CashOutService(records.database_path)
        self.delivery_schedule = DeliveryScheduleService(records.database_path)
        self.cookie_secure = cookie_secure
        self.database_engine = database_engine
        self.database_url_status = database_url_status

    def dispatch(
        self, method: str, parts: list[str], payload: Any = None, query: dict[str, list[str]] | None = None, token: str | None = None
    ) -> tuple[int, Any]:
        query = query or {}
        if parts == ["api", "health"] and method == "GET":
            return 200, {"status": "ok", "database": self.database_engine, "database_url": self.database_url_status}
        if parts[1]=='auth':
            if method=='GET' and parts[2:]==['configuracao-inicial']:
                return 200,{'necessita_administrador':self.auth.needs_first_admin()}
            if method=='POST' and parts[2:]==['primeiro-administrador']:
                if not self.auth.needs_first_admin(): raise ApiError(403,'configuracao_indisponivel','Acesso não autorizado.')
                data=payload or {}; self.auth.create_user(data.get('nome'),data.get('login'),data.get('senha'),'administrador')
                return 201,{'ok':True}
            if method=='POST' and parts[2:]==['login']:
                session,user=self.auth.login((payload or {}).get('login'),(payload or {}).get('senha'));return 200,{'usuario':user},{'Set-Cookie':f'publigraf_session={session}; HttpOnly; SameSite=Lax; Path=/' + ('; Secure' if self.cookie_secure else '')}
            if method=='POST' and parts[2:]==['logout']:
                self.auth.logout(token);return 200,{'ok':True},{'Set-Cookie':'publigraf_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' + ('; Secure' if self.cookie_secure else '')}
            if method=='GET' and parts[2:]==['me']:
                user=self.auth.current(token)
                if not user: raise ApiError(401,'nao_autenticado','Acesso não autorizado.')
                return 200,user
        user=self.auth.current(token)
        if not user: raise ApiError(401,'nao_autenticado','Acesso não autorizado.')
        if parts[1]=='comercial':
            service=CommercialFollowupService(self.records.database_path)
            if method=='GET' and len(parts)==2: return 200,service.listing()
            if method=='GET' and len(parts)==3: return 200,service.get(parts[2])
            if method=='POST' and len(parts)==3: return 200,service.mutate(parts[2],payload,user)
            raise ApiError(405,'metodo_nao_permitido','Método não permitido.')
        if parts == ['api', 'notificacoes'] and method == 'GET':
            return 200, order_snapshot(self.records.database_path)
        if parts == ['api', 'atendentes'] and method == 'GET': return 200, self.auth.list_attendants()
        if parts[1] in {'usuarios','lojas'} and user['perfil']!='administrador': raise ApiError(403,'sem_permissao','Acesso não autorizado.')
        if parts[1]=='usuarios' and len(parts)==2:
            if method=='GET': return 200,self.auth.list_users()
            if method=='POST':
                data=payload or {}
                perfil=data.get('perfil')
                if perfil not in {'administrador','vendedor'}: raise ApiError(400,'dados_invalidos','Perfil de usuário inválido.')
                try:
                    user_id=self.auth.create_user(data.get('nome'),data.get('login'),data.get('senha'),perfil)
                except Exception as error:
                    from .errors import ValidationError
                    if isinstance(error,ValidationError): raise
                    raise ApiError(400,'dados_invalidos','Não foi possível cadastrar este usuário.') from error
                return 201,{'id':user_id}
        if parts[1]=='usuarios' and len(parts)==3:
            if method=='PUT': return 200,self.auth.update_user(parts[2],payload or {})
            if method=='DELETE': return 200,self.auth.delete_user(parts[2],user['id'])
        if len(parts) < 2 or parts[0] != "api":
            raise ApiError(404, "rota_nao_encontrada", "Rota não encontrada.")
        if parts[1] == "sequencias":
            if method == "POST" and len(parts) == 4 and parts[3] == "proximo":
                return 200, self.sequences.next(parts[2])
            raise ApiError(405, "metodo_nao_permitido", "Método não permitido para esta rota.")
        if parts == ["api", "produtos", "importar"]:
            if user["perfil"] != "administrador":
                raise ApiError(403, "sem_permissao", "Acesso não autorizado.")
            if method == "POST":
                if isinstance(payload, dict) and "arquivo_xlsx_base64" in payload:
                    return 200, self.catalog.import_products_xlsx(payload)
                return 200, self.catalog.import_products(payload)
            raise ApiError(405, "metodo_nao_permitido", "Método não permitido para esta rota.")
        if len(parts)==4 and parts[1]=='clientes' and parts[3]=='saldo':
            if method=='GET': return 200,self.client_credit.summary(parts[2])
            if method=='POST':
                kind=(payload or {}).get('tipo','adicao')
                if kind!='uso' and user['perfil']!='administrador':
                    raise ApiError(403,'sem_permissao','Somente administradores podem adicionar ou ajustar crédito.')
                try: return 200,self.client_credit.post(parts[2],payload,user)
                except PermissionError: raise ApiError(403,'sem_permissao','Acesso não autorizado.')
        if parts[1] in {"clientes", "categorias", "produtos"}:
            return self._dispatch_catalog(method, parts, payload, query)
        if parts[1] == "pedidos":
            return self._dispatch_orders(method, parts, payload, query, user)
        if parts[1]=='pagamentos':
            if method=='POST' and len(parts)==3:return 201,self.payments.add(parts[2],payload,user['id'])
            if method=='GET' and len(parts)==3:return 200,self.payments.list(parts[2])
            if method=='POST' and len(parts)==4 and parts[3]=='cancelar':return 200,self.payments.cancel(parts[2],payload,user['id'])
        if parts[1] == 'vendas-rapidas' and len(parts) == 2:
            if method == 'GET':
                return 200, self.quick_sales.list(query, user)
            if method == 'POST':
                return 201, self.quick_sales.create(payload, user)
        if parts[1] == 'vendas-rapidas' and len(parts) == 4 and parts[3] == 'pagamentos':
            if method == 'GET':
                return 200, self.quick_sales.payments(parts[2], user)
            if method == 'POST':
                return 201, self.quick_sales.add_payment(parts[2], payload, user)
        if parts[1] == 'vendas-rapidas' and len(parts) == 4 and parts[3] == 'cancelar' and method == 'POST':
            credentials = payload or {}
            administrator_id = self.auth.administrator_id(credentials.get('login'), credentials.get('senha'))
            if not administrator_id:
                raise ApiError(403, 'autorizacao_negada', 'Credenciais de administrador inválidas.')
            return 200, self.quick_sales.cancel_sale(parts[2], credentials.get('motivo'), administrator_id)
        if parts[1]=='relatorios' and method=='GET': return 200,self._report(query)
        if parts == ['api', 'saidas']:
            if method == 'POST': return 201, self.cash_out.create(payload, user)
            raise ApiError(405, 'metodo_nao_permitido', 'Método não permitido para esta rota.')
        if parts == ['api', 'financeiro', 'relatorio.pdf']:
            if user['perfil'] != 'administrador':
                raise ApiError(403, 'sem_permissao', 'Acesso não autorizado.')
            if method != 'GET':
                raise ApiError(405, 'metodo_nao_permitido', 'Método não permitido para esta rota.')
            from .finance_pdf import period_data, build_pdf
            data = period_data(self.finance, query)
            filename = 'relatorio-financeiro-' + (data['inicio'] or 'inicio') + '-a-' + (data['fim'] or data['corte']) + '.pdf'
            return 200, build_pdf(data, user), {'Content-Type': 'application/pdf', 'Content-Disposition': f'attachment; filename="{filename}"'}
        if parts == ['api', 'financeiro', 'saidas']:
            if user['perfil'] != 'administrador':
                raise ApiError(403, 'sem_permissao', 'Acesso não autorizado.')
            if method == 'GET': return 200, self.cash_out.report(query)
            raise ApiError(405, 'metodo_nao_permitido', 'Método não permitido para esta rota.')
        if parts == ['api', 'financeiro']:
            if user['perfil'] != 'administrador':
                raise ApiError(403, 'sem_permissao', 'Acesso não autorizado.')
            if method != 'GET':
                raise ApiError(405, 'metodo_nao_permitido', 'Método não permitido para esta rota.')
            return 200, self.finance.report(query)
        if parts == ['api', 'dashboard', 'meta-diaria']:
            if method != 'PUT': raise ApiError(405,'metodo_nao_permitido','Método não permitido para esta rota.')
            if user['perfil'] != 'administrador': raise ApiError(403,'sem_permissao','Acesso não autorizado.')
            return 200,self.dashboard.set_daily_goal(payload)
        if parts == ['api', 'dashboard', 'recebimentos'] and method == 'GET':
            return 200, self.dashboard_details.receipts(query, user)
        if parts[1]=='dashboard' and method=='GET' and len(parts)==3 and parts[2]=='detalhes':return 200,self.dashboard_details.list(query,user)
        if parts[1]=='dashboard' and method=='GET' and len(parts)==2:return 200,self.dashboard.data(query,user)
        if parts == ['api', 'agenda-entregas', 'hoje'] and method == 'GET':
            return 200, self.delivery_schedule.today()
        if parts[1]=='agenda-entregas' and method=='GET' and len(parts)==2:return 200,self.delivery_schedule.month(query)
        if parts[1] == "documentos-antigos" and method == "GET" and len(parts) == 2:
            return 200, self.records.list("documento")
        if parts[1] == "documentos" and method == "POST" and len(parts) == 4 and parts[3] == "excluir-autorizado":
            credentials = payload or {}
            if not self.auth.authorize_administrator(credentials.get("login"), credentials.get("senha")):
                raise ApiError(403, "autorizacao_negada", "Credenciais de administrador inválidas.")
            self.records.delete("documento", parts[2], user)
            return 200, {"ok": True}
        if parts[1] == "documentos" and method == "POST" and len(parts) == 4 and parts[3] == "converter-pedido":
            return 200, self.records.convert_budget_to_order(parts[2], payload, user)
        if parts[1] == "documentos" and method == "POST" and len(parts) == 4 and parts[3] == "status":
            return 200, self.records.update_document_status(parts[2], payload, user)

        category = self.COLLECTIONS.get(parts[1])
        if category is None:
            raise ApiError(404, "rota_nao_encontrada", "Rota não encontrada.")

        record_id = parts[2] if len(parts) == 3 else None
        if len(parts) > 3:
            raise ApiError(404, "rota_nao_encontrada", "Rota não encontrada.")
        if method == "GET" and record_id is None:
            return 200, self.records.list(category)
        if method == "POST" and record_id is None:
            return 200, self.records.save(category, payload, user)
        if method == "DELETE" and record_id is not None:
            if user["perfil"] != "administrador":
                raise ApiError(403, "sem_permissao", "Acesso não autorizado.")
            self.records.delete(category, record_id, user)
            return 200, {"ok": True}

        raise ApiError(405, "metodo_nao_permitido", "Método não permitido para esta rota.")

    def _report(self,q):
        from .database import database_connection
        inicio=q.get('inicio',[''])[0];fim=q.get('fim',[''])[0];w=[];a=[]
        if inicio:w.append('data_pedido>=?');a.append(inicio)
        if fim:w.append('data_pedido<=?');a.append(fim)
        where=(' WHERE '+' AND '.join(w)) if w else ''
        with database_connection(self.records.database_path) as c:
            one=lambda sql: c.execute(sql,a).fetchone()[0]
            return {'vendas':one('SELECT COALESCE(SUM(total),0) FROM pedidos'+where),'saldo_a_receber':one('SELECT COALESCE(SUM(saldo),0) FROM pedidos'+where),'entregues':one("SELECT COUNT(*) FROM pedidos"+where+(' AND ' if where else ' WHERE ')+"status='Entregue'"),'por_status':[dict(x) for x in c.execute('SELECT status,COUNT(*) total FROM pedidos'+where+' GROUP BY status',a)],'por_loja':[dict(x) for x in c.execute('SELECT loja_id,COALESCE(SUM(total),0) total FROM pedidos'+where+' GROUP BY loja_id',a)],'por_vendedor':[dict(x) for x in c.execute('SELECT vendedor_id,COALESCE(SUM(total),0) total FROM pedidos'+where+' GROUP BY vendedor_id',a)],'por_pagamento':[dict(x) for x in c.execute('SELECT forma_pagamento,COALESCE(SUM(valor),0) total FROM pagamentos WHERE cancelado_em IS NULL GROUP BY forma_pagamento')]}

    def _dispatch_orders(self, method, parts, payload, query, user):
        if len(parts)==2 and method=='GET': return 200,self.orders.list(query)
        if len(parts)==2 and method=='POST': return 201,self.orders.save(payload,usuario_id=user['id'])
        if len(parts)==3 and method=='GET': return 200,self.orders.get(parts[2])
        if len(parts)==3 and method=='PUT':
            if user['perfil']=='producao': raise ApiError(403,'sem_permissao','Acesso não autorizado.')
            return 200,self.orders.save(payload,parts[2],user['id'])
        if len(parts)==4 and parts[3]=='status' and method=='POST': return 200,self.orders.update_status(parts[2],(payload or {}).get('status'),user['id'])
        if len(parts)==4 and parts[3]=='cancelar' and method=='POST':
            if user['perfil']=='producao': raise ApiError(403,'sem_permissao','Acesso não autorizado.')
            return 200,self.orders.cancel(parts[2],payload,user['id'])
        if len(parts)==4 and parts[3]=='duplicar' and method=='POST': return 201,self.orders.duplicate(parts[2],user['id'])
        raise ApiError(405,"metodo_nao_permitido","Método não permitido para esta rota.")

    def _dispatch_catalog(
        self, method: str, parts: list[str], payload: Any, query: dict[str, list[str]]
    ) -> tuple[int, Any]:
        resource = parts[1]
        record_id = parts[2] if len(parts) == 3 else None
        if len(parts) > 3:
            raise ApiError(404, "rota_nao_encontrada", "Rota não encontrada.")
        if method == "GET" and record_id is None:
            if resource == "clientes" and self.catalog._query_value(query, "painel") == "1":
                return 200, client_directory(self.catalog, self.client_credit, query)
            result=self.catalog.list(resource, query)
            if resource=='clientes':
                balances=self.client_credit.summaries([item['id'] for item in result['dados']])
                for item in result['dados']:item['saldo_cliente']=balances[item['id']]
            return 200,result
        if method == "GET" and record_id is not None:
            return 200, self.catalog.get(resource, record_id)
        if method == "POST" and record_id is None:
            return 201, self.catalog.create(resource, payload)
        if method == "PUT" and record_id is not None:
            return 200, self.catalog.update(resource, record_id, payload)
        if method == "DELETE" and record_id is not None:
            return 200, self.catalog.delete(resource, record_id)
        raise ApiError(405, "metodo_nao_permitido", "Método não permitido para esta rota.")


