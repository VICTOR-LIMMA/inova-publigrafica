"""Relatório financeiro administrativo dos pedidos e das vendas rápidas."""

from __future__ import annotations

import json
import math
import unicodedata
from collections import defaultdict
from datetime import date

from .database import database_connection
from .errors import ValidationError
from .payment_dates import document_payments, in_period, payment_date, payment_maps


PAYMENT_FORMS = (
    "PIX", "Dinheiro", "Cartão de débito", "Cartão de crédito",
    "Transferência", "Boleto", "Link de pagamento", "Outro", "Não informado",
)
FORM_ALIASES = {
    "pix": "PIX", "dinheiro": "Dinheiro", "cartao_debito": "Cartão de débito",
    "cartao_de_credito": "Cartão de crédito", "cartao_credito": "Cartão de crédito",
    "cartao_de_debito": "Cartão de débito", "transferencia": "Transferência",
    "boleto": "Boleto", "link_pagamento": "Link de pagamento",
    "link_de_pagamento": "Link de pagamento", "outro": "Outro",
    "nao_informado": "Não informado",
}


def _amount(value):
    try:
        amount = float(value or 0)
        return round(amount, 2) if math.isfinite(amount) and amount > 0 else 0.0
    except (TypeError, ValueError):
        return 0.0


def _form(value):
    text = unicodedata.normalize("NFKD", str(value or "").strip().lower())
    key = "_".join(text.encode("ascii", "ignore").decode().split())
    return FORM_ALIASES.get(key, "Outro" if key else "Não informado")


def _search_text(value):
    return unicodedata.normalize("NFKD", str(value or "").casefold()).encode("ascii", "ignore").decode()


class FinanceService:
    def __init__(self, database_path):
        self.database_path = database_path

    def report(self, query):
        start, end = (str(query.get(key, [""])[0] or "").strip() for key in ("inicio", "fim"))
        for value in (start, end):
            if value:
                try:
                    date.fromisoformat(value)
                except ValueError as error:
                    raise ValidationError("Informe um período válido.") from error
        if start and end and start > end:
            raise ValidationError("A data inicial não pode ser posterior à final.")
        kind = str(query.get("tipo", ["todos"])[0] or "todos")
        method = str(query.get("forma", [""])[0] or "")
        state = str(query.get("situacao", ["todos"])[0] or "todos")
        search = str(query.get("busca", [""])[0] or "").strip()
        if kind not in {"todos", "pedido", "venda_rapida"} or method not in ("", *PAYMENT_FORMS):
            raise ValidationError("Filtro financeiro inválido.")
        if state not in {"todos", "pendente", "parcial", "quitado"} or len(search) > 120:
            raise ValidationError("Filtro financeiro inválido.")
        try:
            page = int(query.get("pagina", ["1"])[0])
            page_size = int(query.get("por_pagina", ["20"])[0])
        except (TypeError, ValueError) as error:
            raise ValidationError("Paginação inválida.") from error
        if page < 1 or not 1 <= page_size <= 100:
            raise ValidationError("Paginação inválida.")

        with database_connection(self.database_path) as connection:
            entries = self._entries(connection)

        all_pending = round(sum(item["saldo"] for item in entries), 2)
        needle = _search_text(search)
        selected = []
        for item in entries:
            if kind != "todos" and kind != item["tipo"]:
                continue
            order_in_period = in_period(item["data"], start, end)
            if state != "todos" and state != item["situacao"]:
                continue
            if needle and needle not in _search_text(" ".join(
                str(item[key]) for key in ("numero", "cliente", "descricao", "atendimento")
            )):
                continue
            matching_payments = [payment for payment in item["pagamentos"]
                                 if in_period(payment["data"], start, end)
                                 and (not method or payment["forma"] == method)]
            if (not order_in_period and not matching_payments) or (method and not matching_payments):
                continue
            selected.append({
                **item, "pedido_no_periodo": order_in_period,
                "pagamentos_periodo": matching_payments,
                "recebido_filtro": round(sum(payment["valor"] for payment in matching_payments), 2),
            })

        by_form = defaultdict(float)
        for item in selected:
            for payment in item["pagamentos_periodo"]:
                by_form[payment["forma"]] += payment["valor"]
        selected.sort(key=lambda item: (item["data"], item["numero"], item["id"]), reverse=True)
        total = len(selected)
        page_items = selected[(page - 1) * page_size:page * page_size]
        for item in page_items:
            item.pop("pagamentos")
        return {
            "resumo": {
                "lancamentos": total,
                "valor_pedidos": round(sum(i["total"] for i in selected if i["tipo"] == "pedido" and i["pedido_no_periodo"]), 2),
                "valor_vendas_rapidas": round(sum(i["total"] for i in selected if i["tipo"] == "venda_rapida" and i["pedido_no_periodo"]), 2),
                "recebido": round(sum(i["recebido_filtro"] for i in selected), 2),
                "a_receber_periodo": round(sum(i["saldo"] for i in selected), 2),
                "a_receber_geral": all_pending,
            },
            "por_forma": [
                {"forma": form, "total": round(by_form[form], 2)}
                for form in PAYMENT_FORMS if by_form[form] > 0
            ],
            "dados": page_items,
            "pagina": page,
            "por_pagina": page_size,
            "total": total,
            "total_paginas": max(1, (total + page_size - 1) // page_size),
        }

    def _entries(self, connection, include_items=False):
        order_payments, quick_payments = payment_maps(connection)

        entries = []
        structured_items = defaultdict(list)
        if include_items:
            for item in connection.execute('SELECT pedido_id,descricao,quantidade,valor_unitario,valor_total,largura,altura,unidade FROM pedido_itens ORDER BY ordem'):
                structured_items[item['pedido_id']].append(dict(item))
        for row in connection.execute(
            """SELECT pedidos.*, clientes.nome AS cliente_nome, usuarios.nome AS vendedor_nome
                 FROM pedidos LEFT JOIN clientes ON clientes.id = pedidos.cliente_id
                 LEFT JOIN usuarios ON usuarios.id = pedidos.vendedor_id
                WHERE pedidos.status != 'Cancelado' AND pedidos.cancelado_em IS NULL"""
        ):
            payments = list(order_payments[row["id"]])
            recorded = sum(payment["valor"] for payment in payments)
            if _amount(row["valor_pago"]) > recorded + 0.005:
                payments.append({"forma": row["forma_pagamento"],
                                 "valor": _amount(row["valor_pago"]) - recorded,
                                 "data": payment_date(row["criado_em"], row["data_pedido"])})
            entries.append(self._item(
                row["id"], "pedido", row["numero"], row["data_pedido"],
                row["cliente_nome"] or "Consumidor final", "Pedido registrado",
                row["vendedor_nome"] or "Não informado", row["status"], row["total"], payments, credit=float(row["credito_utilizado"]),
            ))
            if include_items:
                entries[-1]['itens'] = structured_items[row['id']]

        for row in connection.execute("SELECT id, numero, dados_json FROM registros WHERE categoria = 'documento'"):
            try:
                document = json.loads(row["dados_json"])
            except (TypeError, ValueError):
                continue
            if not isinstance(document, dict) or document.get("tipo") != "Pedido" or document.get("status") == "Cancelado":
                continue
            payments = document_payments(document)
            client = document.get("cliente") or {}
            if not isinstance(client, dict):
                client = {"nome": str(client)}
            creator = document.get("criadoPor") or {}
            if not isinstance(creator, dict):
                creator = {}
            original_items = document.get("items")
            descriptions = [str(item.get("desc") or item.get("descricao") or "").strip()
                            for item in original_items if isinstance(item, dict)] if isinstance(original_items, list) else []
            entries.append(self._item(
                row["id"], "pedido", document.get("number") or row["numero"],
                document.get("data"), client.get("nome") or "Consumidor final",
                ", ".join(description for description in descriptions if description) or "Pedido registrado",
                client.get("vendedor") or creator.get("nome") or "Não informado",
                document.get("status") or "Sem status", document.get("total"), payments, credit=document.get("creditoUtilizado",0),
            ))
            if include_items:
                entries[-1]['itens'] = original_items if isinstance(original_items, list) else []

        for row in connection.execute("SELECT * FROM vendas_rapidas WHERE cancelado_em IS NULL"):
            payments = list(quick_payments[row["id"]])
            recorded = sum(payment["valor"] for payment in payments)
            if _amount(row["valor_pago"]) > recorded + 0.005:
                payments.append({"forma": "Não informado", "valor": _amount(row["valor_pago"]) - recorded,
                                 "data": payment_date(row["criado_em"], row["data_venda"])})
            entries.append(self._item(
                row["id"], "venda_rapida", "", row["data_venda"],
                row["cliente_nome"] or "Cliente Balcão", row["descricao"],
                row["vendedor"] or "Não informado", "Venda rápida", row["valor_vendido"], payments,
            ))
        return entries

    @staticmethod
    def _item(identifier, kind, number, order_date, client, description, seller, status, total, payments, credit=0):
        gross = _amount(total)
        payments = [{**payment, "forma": _form(payment.get("forma")), "valor": _amount(payment.get("valor"))}
                    for payment in payments if _amount(payment.get("valor")) > 0]
        paid = round(sum(payment["valor"] for payment in payments), 2)
        balance = max(0, round(gross - paid - _amount(credit), 2))
        state = "quitado" if balance <= 0.005 else "parcial" if paid > 0 else "pendente"
        forms = list(dict.fromkeys(payment["forma"] for payment in payments))
        return {
            "id": identifier, "tipo": kind, "numero": str(number or ""), "data": str(order_date or ""),
            "cliente": str(client), "descricao": str(description), "atendimento": str(seller),
            "status": str(status), "situacao": state, "total": gross, "valor_pago": paid,
            "credito_utilizado": _amount(credit), "saldo": balance, "formas": forms, "pagamentos": payments,
        }
