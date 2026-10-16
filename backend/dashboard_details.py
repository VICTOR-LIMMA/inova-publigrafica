"""Listas detalhadas dos indicadores do dashboard, sempre com dados reais."""

from __future__ import annotations

import json
import unicodedata
from datetime import date, datetime, timezone

from .database import database_connection
from .errors import ValidationError
from .payment_dates import document_payments, in_period as payment_in_period, payment_date, payment_maps, local_today, LOCAL_ZONE


FINAL_STATUSES = {"Entregue", "Entregue", "Cancelado"}
DETAIL_TYPES = {
    "abertos", "em_producao", "prontos", "atrasados", "inova", "vendas",
    "recebido", "pedidos_recebidos", "receber", "vendas_rapidas", "saldo_total",
    "orcamentos", "orcamentos_aprovacao", "enviar_producao",
    "status_arte_final", "status_producao", "status_parcialmente_entregue",
    "status_disponivel_retirada", "status_entregue",
    "buscar_pedidos",
}

STATUS_DETAIL_TYPES = {
    "status_arte_final": "Arte-Final",
    "status_parcialmente_entregue": "Parcialmente Entregue",
    "status_disponivel_retirada": "Disponível para Retirada",
    "status_entregue": "Entregue",
}
PERSISTENT_DETAIL_TYPES = {
    "enviar_producao": "Enviar para produção",
    "inova": "Arte-Final",
    "status_arte_final": "Arte-Final",
    "em_producao": "Produção",
    "status_producao": "Produção",
    "status_parcialmente_entregue": "Parcialmente Entregue",
    "status_disponivel_retirada": "Disponível para Retirada",
}


class DashboardDetailsService:
    def __init__(self, database_path):
        self.database_path = database_path

    def list(self, query, user):
        # O detalhe usa o mesmo conjunto geral de pedidos do dashboard.
        detail_type = str(query.get("tipo", [""])[0] or "").strip()
        if detail_type not in DETAIL_TYPES:
            raise ValidationError("Indicador do dashboard inválido.")
        start, end = self._period(query)
        today = date.today().isoformat()

        with database_connection(self.database_path) as connection:
            rows = connection.execute(
                """
                SELECT pedidos.*, clientes.nome AS cliente_nome
                  FROM pedidos
             LEFT JOIN clientes ON clientes.id = pedidos.cliente_id
                 ORDER BY pedidos.criado_em DESC
                """
            ).fetchall()
            documents = connection.execute(
                "SELECT id, numero, dados_json FROM registros WHERE categoria = 'documento'"
            ).fetchall()
            quick_sales = connection.execute(
                """
                SELECT id, descricao, valor_vendido, valor_pago, vendedor, cliente_nome, vendedor_id, usuario_id, loja, data_venda, criado_em
                  FROM vendas_rapidas
                 WHERE cancelado_em IS NULL
                 ORDER BY data_venda DESC, criado_em DESC
                """
            ).fetchall()
            order_payments, quick_payments = payment_maps(connection)

        orders = [self._structured_order(dict(row), order_payments[row["id"]]) for row in rows]
        legacy_documents = [self._legacy_document(row) for row in documents]
        orders.extend(item for item in legacy_documents if item and item["tipo"] == "Pedido")
        budgets = [item for item in legacy_documents if item and item["tipo"] == "Orçamento"]
        quick = [self._quick_sale(dict(row), quick_payments[row["id"]]) for row in quick_sales]
        orders = [item for item in orders if item]

        status_filter = str(query.get("status", [""])[0] or "").strip()
        if status_filter and detail_type not in PERSISTENT_DETAIL_TYPES and detail_type not in {"receber", "buscar_pedidos"}:
            orders = [item for item in orders if item["status"] == status_filter]

        if detail_type == "buscar_pedidos":
            search = str(query.get("busca", [""])[0] or "").strip()
            if len(search) > 100:
                raise ValidationError("A pesquisa deve ter no máximo 100 caracteres.")
            term = self._search_text(search.lstrip("#"))
            matches = [item for item in orders if term and (
                term in self._search_text(item["numero"])
                or term in self._search_text(item["cliente"])
            )]
            matches.sort(key=lambda item: (item["data"], str(item.get("numero") or "")), reverse=True)
            return {"tipo": detail_type, "total": len(matches), "itens": matches[:100]}

        in_period = lambda item: self._in_period(item["data"], start, end)
        if detail_type == "orcamentos":
            items = budgets  # O cartão de orçamentos reúne todas as datas e todos os status.
        elif detail_type == "orcamentos_aprovacao":
            items = [item for item in budgets if in_period(item) and item["status"] == "Aguardando aprovação"]
        elif detail_type in PERSISTENT_DETAIL_TYPES:
            loja = str(query.get("loja", [""])[0] or "")
            vendedor = str(query.get("vendedor", [""])[0] or "")
            items = [item for item in orders if item["status"] == PERSISTENT_DETAIL_TYPES[detail_type]
                     and (item["origem"] != "pedido_estruturado" or (
                         (not loja or item["loja_id"] == loja)
                         and (not vendedor or item["vendedor_id"] == vendedor)
                     ))]
        elif detail_type in STATUS_DETAIL_TYPES:
            items = [item for item in orders if in_period(item) and item["status"] == STATUS_DETAIL_TYPES[detail_type]]
        elif detail_type == "abertos":
            items = [item for item in orders if in_period(item) and item["status"] not in FINAL_STATUSES]
        elif detail_type == "prontos":
            items = [item for item in orders if in_period(item) and item["status"] in {"Disponível para Retirada", "Pronto"}]
        elif detail_type == "atrasados":
            items = [item for item in orders if item["prazo_entrega"] and item["prazo_entrega"] < today and item["status"] not in FINAL_STATUSES]
        elif detail_type == "vendas":
            items = [item for item in orders if in_period(item)]
        elif detail_type in {"recebido", "pedidos_recebidos"}:
            items = []
            sources = orders + quick if detail_type == "recebido" else orders
            if detail_type == "pedidos_recebidos":
                loja = str(query.get("loja", [""])[0] or "")
                vendedor = str(query.get("vendedor", [""])[0] or "")
                sources = [item for item in sources if item["origem"] != "pedido_estruturado" or (
                    (not loja or item["loja_id"] == loja)
                    and (not vendedor or item["vendedor_id"] == vendedor)
                )]
            for item in sources:
                if item["status"] == "Cancelado" or item.get("cancelado_em"):
                    continue
                payments = [payment for payment in item["pagamentos"] if payment_in_period(payment["data"], start, end)]
                if payments:
                    items.append({**item, "valor_pago": round(sum(payment["valor"] for payment in payments), 2),
                                  "pagamentos": payments,
                                  "datas_pagamento": sorted(set(payment["data"] for payment in payments))})
        elif detail_type == "receber":
            loja = str(query.get("loja", [""])[0] or "")
            vendedor = str(query.get("vendedor", [""])[0] or "")
            items = [
                item for item in orders if item["saldo"] > 0
                and (item["origem"] != "pedido_estruturado" or (
                    (not loja or item["loja_id"] == loja)
                    and (not vendedor or item["vendedor_id"] == vendedor)
                ))
            ]
            items.extend(
                item for item in quick if item["saldo"] > 0
                and (not loja or item["loja"] == loja)
                and (not vendedor or (item["vendedor_id"] or item["criador_id"]) == vendedor)
            )
        elif detail_type == "vendas_rapidas":
            items = [item for item in quick if in_period(item)]
        else:  # saldo_total
            items = [item for item in orders if in_period(item)] + [item for item in quick if in_period(item)]

        if detail_type in {"recebido", "pedidos_recebidos"}:
            items.sort(key=lambda item: (item["datas_pagamento"][-1], str(item.get("numero") or "")), reverse=True)
        elif detail_type == "orcamentos":
            items.sort(key=lambda item: (item["data"], str(item.get("numero") or "")), reverse=True)
        else:
            items.sort(key=lambda item: (item.get("prazo_entrega") or "9999-12-31", item["data"], str(item.get("numero") or "")))
        return {"tipo": detail_type, "itens": items}

    def receipts(self, query, user):
        day = str(query.get("dia", [""])[0] or local_today())
        try:
            if date.fromisoformat(day).isoformat() != day:
                raise ValueError()
        except ValueError as error:
            raise ValidationError("Data da conferência inválida.") from error
        detail = self.list({**query, "tipo": ["recebido"], "inicio": [day], "fim": [day]}, user)
        with database_connection(self.database_path) as connection:
            names = {row["id"]: row["nome"] for row in connection.execute("SELECT id, nome FROM usuarios")}
        rows = []
        store = query.get("loja", [""])[0]
        seller = query.get("vendedor", [""])[0]
        for item in detail["itens"]:
            if item["origem"] == "pedido_estruturado":
                if (store and item["loja_id"] != store) or (seller and item["vendedor_id"] != seller):
                    continue
            if item["origem"] == "venda_rapida":
                if (store and item["loja"] != store) or (seller and (item["vendedor_id"] or item["criador_id"]) != seller):
                    continue
            for payment in item["pagamentos"]:
                timestamp = None
                raw = str(payment.get("registrado_em") or "")
                if len(raw) > 10:
                    try:
                        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                        timestamp = (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).astimezone(LOCAL_ZONE)
                    except ValueError:
                        pass
                actor = payment.get("responsavel")
                actor = actor if isinstance(actor, dict) else {}
                actor_id = payment.get("responsavel_id") or actor.get("id")
                rows.append({
                    "id": item["id"], "origem": item["origem"], "numero": item["numero"],
                    "cliente": item["cliente"], "descricao": item["descricao"],
                    "forma": {"dinheiro": "Dinheiro", "cartao_debito": "Cartão de débito",
                              "cartao_credito": "Cartão de crédito", "transferencia": "Transferência",
                              "boleto": "Boleto", "link_pagamento": "Link de pagamento", "outro": "Outro"}.get(
                                  payment.get("forma"), payment.get("forma") or "Forma não informada"),
                    "valor": payment["valor"],
                    "data_financeira": day,
                    "registrado_em": timestamp.isoformat() if timestamp else None,
                    "horario": timestamp.strftime("%H:%M:%S") if timestamp else None,
                    "data_registro": timestamp.date().isoformat() if timestamp else None,
                    "data_divergente": bool(timestamp and timestamp.date().isoformat() != day),
                    "responsavel_id": actor_id,
                    "responsavel_nome": names.get(actor_id) or (actor.get("nome") if actor_id else None),
                })
        rows.sort(key=lambda row: (row["registrado_em"] is None, row["registrado_em"] or "", row["id"]))
        methods = {}
        for row in rows:
            methods[row["forma"]] = methods.get(row["forma"], 0) + row["valor"]
        return {"dia": day, "fuso": "America/Sao_Paulo", "itens": rows, "quantidade": len(rows),
                "total": round(sum(row["valor"] for row in rows), 2),
                "por_forma": [{"forma": key, "total": round(value, 2)} for key, value in sorted(methods.items())]}

    @staticmethod
    def _search_text(value):
        return "".join(char for char in unicodedata.normalize("NFKD", str(value or ""))
                       if not unicodedata.combining(char)).casefold()

    @staticmethod
    def _period(query):
        start = str(query.get("inicio", [""])[0] or "")
        end = str(query.get("fim", [""])[0] or "")
        for value in (start, end):
            if value:
                try:
                    date.fromisoformat(value)
                except ValueError as error:
                    raise ValidationError("Período do dashboard inválido.") from error
        return start, end

    @staticmethod
    def _in_period(value, start, end):
        return bool(value) and (not start or value >= start) and (not end or value <= end)

    @staticmethod
    def _number(value):
        try:
            return round(float(value or 0), 2)
        except (TypeError, ValueError):
            return 0.0

    def _structured_order(self, row, payments):
        total = self._number(row.get("total"))
        paid = self._number(row.get("valor_pago"))
        payments = list(payments)
        recorded = sum(payment["valor"] for payment in payments)
        if paid > recorded + 0.005:
            payments.append({"valor": paid - recorded, "forma": row.get("forma_pagamento") or "Forma não informada",
                             "data": payment_date(row.get("criado_em"), row.get("data_pedido"))})
        return {
            "id": row["id"], "origem": "pedido_estruturado", "numero": row["numero"],
            "data": str(row.get("data_pedido") or ""), "prazo_entrega": str(row.get("prazo_entrega") or ""),
            "status": str(row.get("status") or "Sem status"), "cliente": row.get("cliente_nome") or "Consumidor final",
            "descricao": "Pedido registrado", "total": total, "valor_pago": paid,
            "saldo": self._number(row.get("saldo")), "criador_id": row.get("criado_por"),
            "vendedor_id": row.get("vendedor_id"), "loja_id": row.get("loja_id"),
            "pagamentos": payments, "cancelado_em": row.get("cancelado_em"),
        }

    def _legacy_document(self, row):
        try:
            document = json.loads(row["dados_json"])
        except (TypeError, ValueError, json.JSONDecodeError):
            return None
        if document.get("tipo") not in {"Pedido", "Orçamento"}:
            return None
        total = self._number(document.get("total"))
        paid = self._number(document.get("valorPago"))
        creator = document.get("criadoPor") or {}
        items = document.get("items") or []
        descriptions = [str(item.get("desc") or item.get("descricao") or "").strip() for item in items]
        remaining = document.get("valorRestante")
        if remaining in (None, ""):
            remaining = total - paid
        return {
            "id": row["id"], "origem": "documento" if document["tipo"] == "Pedido" else "orcamento",
            "tipo": document["tipo"], "numero": document.get("number") or row["numero"],
            "data": str(document.get("data") or ""), "prazo_entrega": str(document.get("prazoEntrega") or ""),
            "status": str(document.get("status") or "Sem status"),
            "cliente": (document.get("cliente") or {}).get("nome") or "Consumidor final",
            "descricao": ", ".join(item for item in descriptions if item) or "Documento sem itens",
            "total": total, "valor_pago": paid, "saldo": max(0, self._number(remaining)),
            "criador_id": creator.get("id"), "pagamentos": document_payments(document),
        }

    def _quick_sale(self, row, payments):
        total, paid = self._number(row.get("valor_vendido")), self._number(row.get("valor_pago"))
        payments = list(payments)
        recorded = sum(payment["valor"] for payment in payments)
        if paid > recorded + 0.005:
            payments.append({"valor": paid - recorded,
                             "data": payment_date(row.get("criado_em"), row.get("data_venda"))})
        return {
            "id": row["id"], "origem": "venda_rapida", "numero": "—", "data": str(row.get("data_venda") or ""),
            "prazo_entrega": "", "status": "Venda rápida", "cliente": row.get("cliente_nome") or "Cliente Balcão",
            "descricao": row.get("descricao") or "Venda rápida", "total": total, "valor_pago": paid,
            "saldo": max(0, round(total - paid, 2)), "criador_id": row.get("usuario_id"),
            "loja": row.get("loja") or "", "vendedor_id": row.get("vendedor_id"),
            "pagamentos": payments,
        }

