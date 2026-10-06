"""Indicadores do dashboard com pedidos estruturados e documentos da tela principal."""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from .database import database_connection
from .errors import ValidationError
from .payment_dates import document_payments, in_period, local_today, payment_date, payment_maps


PERSISTENT_STATUSES = (
    "Enviar para produção", "Arte-Final", "Produção",
    "Parcialmente Entregue", "Disponível para Retirada",
)


class DashboardService:
    def __init__(self, path):
        self.path = path

    def set_daily_goal(self, payload):
        value = payload.get("valor") if isinstance(payload, dict) else None
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValidationError("Informe um valor numérico para a meta diária.")
        if not math.isfinite(value) or value < 0.01 or value > 1_000_000_000 or round(value, 2) != value:
            raise ValidationError("A meta diária deve ser positiva e ter no máximo duas casas decimais.")
        with database_connection(self.path) as connection:
            connection.execute(
                "UPDATE dashboard_configuracao SET valor = ? WHERE chave = 'meta_diaria'",
                (value,),
            )
        return {"meta_diaria": value}

    def data(self, query, user):
        # A rota exige login; todos os perfis veem os mesmos lançamentos.
        loja = query.get("loja", [""])[0]
        vendedor = query.get("vendedor", [""])[0]
        status_filter = query.get("status", [""])[0].strip()
        inicio = query.get("inicio", [""])[0]
        fim = query.get("fim", [""])[0]
        today = local_today()
        if not inicio and not fim:
            inicio = (date.fromisoformat(today) - timedelta(days=6)).isoformat()
            fim = today
        scope_where, scope_args = [], []
        for field, value in (("loja_id", loja), ("vendedor_id", vendedor)):
            if value:
                scope_where.append(field + " = ?")
                scope_args.append(value)
        scope_sql_where = " WHERE " + " AND ".join(scope_where) if scope_where else ""
        where, args = list(scope_where), list(scope_args)
        if status_filter:
            where.append("status = ?")
            args.append(status_filter)
        if inicio:
            where.append("data_pedido >= ?")
            args.append(inicio)
        if fim:
            where.append("data_pedido <= ?")
            args.append(fim)
        sql_where = " WHERE " + " AND ".join(where) if where else ""
        quick_scope_where, quick_scope_args = ["cancelado_em IS NULL"], []
        if loja:
            quick_scope_where.append("loja = ?")
            quick_scope_args.append(loja)
        if vendedor:
            quick_scope_where.append("COALESCE(vendedor_id, usuario_id) = ?")
            quick_scope_args.append(vendedor)
        quick_scope_sql_where = " WHERE " + " AND ".join(quick_scope_where)
        quick_where, quick_args = list(quick_scope_where), list(quick_scope_args)
        if inicio:
            quick_where.append("data_venda >= ?")
            quick_args.append(inicio)
        if fim:
            quick_where.append("data_venda <= ?")
            quick_args.append(fim)
        quick_sql_where = " WHERE " + " AND ".join(quick_where)

        with database_connection(self.path) as connection:
            daily_goal = connection.execute(
                "SELECT valor FROM dashboard_configuracao WHERE chave = 'meta_diaria'"
            ).fetchone()
            daily_cash_out = connection.execute(
                "SELECT COALESCE(SUM(valor), 0) AS total FROM saidas_caixa WHERE data_saida = ?",
                (datetime.now(ZoneInfo("America/Sao_Paulo")).date().isoformat(),),
            ).fetchone()
            rows = connection.execute(
                "SELECT pedidos.*, (SELECT usuario_id FROM historico_pedidos "
                "WHERE pedido_id = pedidos.id AND acao = 'criação do pedido' LIMIT 1) "
                "AS criador_historico FROM pedidos" + sql_where + " ORDER BY criado_em DESC", args
            ).fetchall()
            receipt_order_rows = connection.execute(
                "SELECT pedidos.*, (SELECT usuario_id FROM historico_pedidos "
                "WHERE pedido_id = pedidos.id AND acao = 'criação do pedido' LIMIT 1) "
                "AS criador_historico FROM pedidos" + scope_sql_where, scope_args,
            ).fetchall()
            order_payments, quick_payments = payment_maps(connection)
            persistent_where = [*scope_where, "status IN (" + ", ".join("?" for _ in PERSISTENT_STATUSES) + ")"]
            persistent_rows = connection.execute(
                "SELECT status, COUNT(*) AS total FROM pedidos WHERE " + " AND ".join(persistent_where)
                + " GROUP BY status", [*scope_args, *PERSISTENT_STATUSES],
            ).fetchall()
            pending_orders = connection.execute(
                "SELECT COALESCE(SUM(CASE WHEN saldo > 0 THEN saldo ELSE 0 END), 0) AS total "
                "FROM pedidos" + scope_sql_where, scope_args,
            ).fetchone()
            legacy_rows = connection.execute(
                "SELECT numero, dados_json, atualizado_em FROM registros WHERE categoria = 'documento'"
            ).fetchall()
            overdue_order_rows = connection.execute(
                "SELECT status, prazo_entrega FROM pedidos WHERE prazo_entrega IS NOT NULL AND prazo_entrega < ?",
                (today,),
            ).fetchall()
            quick_sales = connection.execute(
                "SELECT id, descricao, valor_vendido, valor_pago, vendedor, cliente_nome, data_venda, criado_em "
                "FROM vendas_rapidas" + quick_sql_where + " ORDER BY data_venda DESC, criado_em DESC LIMIT 20",
                quick_args,
            ).fetchall()
            quick_summary = connection.execute(
                "SELECT COALESCE(SUM(valor_vendido), 0) AS vendido "
                "FROM vendas_rapidas" + quick_sql_where,
                quick_args,
            ).fetchone()
            all_quick_sales = connection.execute(
                "SELECT * FROM vendas_rapidas" + quick_scope_sql_where, quick_scope_args,
            ).fetchall()
            pending_quick_sales = connection.execute(
                "SELECT COALESCE(SUM(CASE WHEN valor_vendido > valor_pago "
                "THEN valor_vendido - valor_pago ELSE 0 END), 0) AS total "
                "FROM vendas_rapidas" + quick_scope_sql_where, quick_scope_args,
            ).fetchone()
            users = [dict(row) for row in connection.execute("SELECT id, nome, login FROM usuarios")]

        result = self._empty_result()
        result["meta_diaria"] = self._number(daily_goal["valor"]) if daily_goal else 1000
        result["saidas_hoje"] = self._number(daily_cash_out["total"])
        result["pode_editar_meta_diaria"] = user["perfil"] == "administrador"
        result["valores_a_receber"] = (
            self._number(pending_orders["total"]) + self._number(pending_quick_sales["total"])
        )
        result["atrasados"] = sum(
            1 for row in overdue_order_rows if self._is_overdue(row["status"], row["prazo_entrega"], today)
        )
        status_count = Counter()
        persistent_counts = Counter({row["status"]: row["total"] for row in persistent_rows})
        product_count = Counter()
        sales_by_day = defaultdict(float)
        weekly_start = date.fromisoformat(today) - timedelta(days=6)
        weekly_sales = {(weekly_start + timedelta(days=offset)).isoformat(): 0.0 for offset in range(7)}
        sales_by_seller = defaultdict(float)
        users_by_id = {person["id"]: person for person in users}
        users_by_name = defaultdict(list)
        for person in users:
            users_by_name[person["nome"].strip().casefold()].append(person)
        seller_labels = {}

        def add_seller(value, seller=None, creator=None):
            amount = self._number(value)
            if amount <= 0:
                return
            name = str(seller or "").strip()
            person = users_by_id.get(name)
            if not person and name:
                matches = users_by_name.get(name.casefold(), [])
                if len(matches) == 1:
                    person = matches[0]
            if not person and not name:
                person = users_by_id.get(str(creator or ""))
            if person:
                key = "id:" + person["id"]
                label = person["nome"]
                if len(users_by_name[label.strip().casefold()]) > 1:
                    label += " (" + person["login"] + ")"
            else:
                key = "nome:" + name.casefold() if name else "sem-atendimento"
                label = name or "Atendimento não informado"
            sales_by_seller[key] += amount
            seller_labels[key] = label

        for row in rows:
            order = dict(row)
            self._add_order(result, status_count, product_count, order)

        for row in receipt_order_rows:
            order = dict(row)
            if order.get("status") == "Cancelado" or order.get("cancelado_em"):
                continue
            payments = list(order_payments[order["id"]])
            recorded = sum(payment["valor"] for payment in payments)
            if self._number(order["valor_pago"]) > recorded + 0.005:
                payments.append({"valor": self._number(order["valor_pago"]) - recorded,
                                 "data": payment_date(order["criado_em"], order["data_pedido"])})
            for payment in payments:
                if payment["data"] in weekly_sales:
                    weekly_sales[payment["data"]] += payment["valor"]
            if status_filter and order.get("status") != status_filter:
                continue
            amount = 0
            for payment in payments:
                if in_period(payment["data"], inicio, fim):
                    amount += payment["valor"]
                    sales_by_day[payment["data"]] += payment["valor"]
                    if payment["data"] == today:
                        result["vendas_dia"] += payment["valor"]
            result["recebido_mes"] += amount
            add_seller(amount, order.get("vendedor_id"),
                       order.get("criado_por") or order.get("criador_historico"))

        for row in legacy_rows:
            try:
                document = json.loads(row["dados_json"])
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
            document_date = str(document.get("data") or "")
            if document.get("tipo") == "Orçamento":
                # A carteira de orçamentos cobre todas as datas e todos os status.
                # O filtro de período do dashboard continua valendo para as vendas.
                result["orcamentos_total"] += 1
                result["valor_orcamentos_total"] += self._number(document.get("total"))
                if (document.get("status") == "Aguardando aprovação"
                    and (not inicio or document_date >= inicio)
                    and (not fim or document_date <= fim)):
                    result["orcamentos_aprovacao"] += 1
                    result["valor_orcamentos_aprovacao"] += self._number(document.get("total"))
                continue
            # Documentos de orçamento não representam uma venda no dashboard.
            if document.get("tipo") != "Pedido":
                continue
            remaining = document.get("valorRestante")
            if remaining in (None, ""):
                remaining = self._number(document.get("total")) - self._number(document.get("valorPago"))
            result["valores_a_receber"] += max(0, self._number(remaining))
            legacy_deadline = str(document.get("prazoEntrega") or "")
            if self._is_overdue(document.get("status"), legacy_deadline, today):
                result["atrasados"] += 1
            document_status = str(document.get("status") or "")
            if document_status in PERSISTENT_STATUSES:
                persistent_counts[document_status] += 1
            if document_status != "Cancelado":
                payments = document_payments(document)
                for payment in payments:
                    if payment["data"] in weekly_sales:
                        weekly_sales[payment["data"]] += payment["valor"]
            if (not status_filter or document_status == status_filter) and document_status != "Cancelado":
                amount = 0
                for payment in payments:
                    if in_period(payment["data"], inicio, fim):
                        amount += payment["valor"]
                        sales_by_day[payment["data"]] += payment["valor"]
                        if payment["data"] == today:
                            result["vendas_dia"] += payment["valor"]
                result["recebido_mes"] += amount
                creator = document.get("criadoPor") or {}
                add_seller(amount, (document.get("cliente") or {}).get("vendedor")
                           or creator.get("id") or creator.get("nome"))
            if (inicio and document_date < inicio) or (fim and document_date > fim):
                continue
            if status_filter and document_status != status_filter:
                continue
            order = {
                "numero": document.get("number") or row["numero"],
                "status": document_status,
                "total": self._number(document.get("total")),
                "saldo": max(0, self._number(remaining)),
                "valor_pago": self._number(document.get("valorPago")),
                "data_pedido": document_date,
                "prazo_entrega": legacy_deadline,
                "cliente_nome": (document.get("cliente") or {}).get("nome", "Consumidor final"),
                "itens": document.get("items") or [],
            }
            self._add_order(result, status_count, product_count, order)

        result["vendas_rapidas"] = []
        for row in quick_sales:
            sale = dict(row)
            payments = list(quick_payments[sale["id"]])
            recorded = sum(payment["valor"] for payment in payments)
            if self._number(sale["valor_pago"]) > recorded + 0.005:
                payments.append({"valor": self._number(sale["valor_pago"]) - recorded,
                                 "forma": "Forma não informada",
                                 "data": payment_date(sale["criado_em"], sale["data_venda"])})
            result["vendas_rapidas"].append({**sale, "pagamentos": payments})
        result["vendas_rapidas_total"] = self._number(quick_summary["vendido"])
        for row in all_quick_sales:
            sale = dict(row)
            payments = list(quick_payments[sale["id"]])
            recorded = sum(payment["valor"] for payment in payments)
            if self._number(sale["valor_pago"]) > recorded + 0.005:
                payments.append({"valor": self._number(sale["valor_pago"]) - recorded,
                                 "data": payment_date(sale["criado_em"], sale["data_venda"])})
            amount = 0
            for payment in payments:
                if payment["data"] in weekly_sales:
                    weekly_sales[payment["data"]] += payment["valor"]
                if in_period(payment["data"], inicio, fim):
                    amount += payment["valor"]
                    sales_by_day[payment["data"]] += payment["valor"]
                    if payment["data"] == today:
                        result["vendas_dia"] += payment["valor"]
            result["vendas_rapidas_recebido"] += amount
            add_seller(amount, sale["vendedor_id"] or sale["vendedor"], sale["usuario_id"])
        # O cartão monetário de pedidos acompanha os recebimentos do período,
        # inclusive parcelas de pedidos criados em datas anteriores.
        result["valor_pedidos_total"] = round(result["recebido_mes"], 2)
        result["saldo_total"] = result["vendas_mes"] + result["vendas_rapidas_total"]
        result["pago_total"] = result["recebido_mes"] + result["vendas_rapidas_recebido"]
        result["total_vendido"] = result["pago_total"]

        result["por_status"] = [
            {"status": status, "total": total} for status, total in sorted(status_count.items())
        ]
        result["pendencias_gerais"] = {status: persistent_counts[status] for status in PERSISTENT_STATUSES}
        result["enviar_producao"] = persistent_counts["Enviar para produção"]
        result["em_producao"] = persistent_counts["Produção"]
        result["pedidos_inova"] = persistent_counts["Arte-Final"]
        result["produtos_mais_vendidos"] = [
            {"descricao": description, "quantidade": quantity}
            for description, quantity in product_count.most_common(8)
        ]
        result["vendas_por_dia"] = [
            {"data": day, "total": total} for day, total in sorted(sales_by_day.items())
        ]
        result["recebimentos_ultimos_7_dias"] = [
            {"data": day, "total": round(total, 2)} for day, total in weekly_sales.items()
        ]
        result["vendas_por_vendedor"] = [
            {"vendedor": seller_labels[key], "total": round(total, 2)}
            for key, total in sorted(sales_by_seller.items(), key=lambda item: (-item[1], seller_labels[item[0]]))
        ]
        return result

    @staticmethod
    def _empty_result():
        return {
            "pedidos_abertos": 0, "em_producao": 0, "prontos": 0, "atrasados": 0,
            "pedidos_inova": 0, "pedidos_total": 0, "valor_pedidos_total": 0.0,
            "orcamentos_aprovacao": 0, "valor_orcamentos_aprovacao": 0.0,
            "orcamentos_total": 0, "valor_orcamentos_total": 0.0,
            "enviar_producao": 0,
            "pendencias_gerais": {},
            "vendas_dia": 0.0, "vendas_mes": 0.0, "recebido_mes": 0.0,
            "saldo_a_receber": 0.0, "por_status": [], "por_loja": [],
            "por_pagamento": [], "vendas_por_dia": [], "recebimentos_ultimos_7_dias": [],
            "vendas_por_vendedor": [], "produtos_mais_vendidos": [],
            "ultimos_pedidos": [], "entregas_hoje": [],
            "vendas_rapidas": [], "vendas_rapidas_total": 0.0, "vendas_rapidas_recebido": 0.0,
            "saldo_total": 0.0, "total_vendido": 0.0, "pago_total": 0.0, "valores_a_receber": 0.0,
            "saidas_hoje": 0.0,
        }

    def _add_order(self, result, status_count, product_count, order):
        status = str(order.get("status") or "Sem status")
        total = self._number(order.get("total"))
        saldo = self._number(order.get("saldo"))
        result["pedidos_total"] += 1
        status_count[status] += 1
        if status not in {"Entregue", "Entregue", "Cancelado"}:
            result["pedidos_abertos"] += 1
        if status == "Produção":
            result["em_producao"] += 1
        if status in {"Disponível para Retirada", "Pronto"}:
            result["prontos"] += 1
        deadline = str(order.get("prazo_entrega") or "")
        # Pedidos seguem a data da venda; pagamentos são somados pelos lançamentos.
        result["vendas_mes"] += total
        result["saldo_a_receber"] += saldo
        for item in order.get("itens", []):
            description = str(item.get("descricao") or item.get("desc") or "").strip()
            if description:
                product_count[description] += self._number(item.get("quantidade", item.get("qtd", 0)))
        result["ultimos_pedidos"].append({
            "numero": order.get("numero"), "status": status, "total": total,
            "prazo_entrega": deadline,
        })

    @staticmethod
    def _is_overdue(status, deadline, today):
        return bool(deadline and str(deadline) < today and str(status) not in {"Entregue", "Entregue", "Cancelado"})

    @staticmethod
    def _number(value):
        try:
            return float(value or 0)
        except (TypeError, ValueError):
            return 0.0
