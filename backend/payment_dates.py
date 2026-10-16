"""Datas e lançamentos de pagamento compartilhados pelos relatórios."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from .database import database_connection


LOCAL_ZONE = ZoneInfo("America/Sao_Paulo")


def local_today() -> str:
    return datetime.now(LOCAL_ZONE).date().isoformat()


def payment_date(value, fallback="") -> str:
    """Converte timestamps para a loja; timestamps antigos sem fuso vieram do servidor UTC."""
    raw = str(value or "").strip()
    try:
        if len(raw) == 10:
            return date.fromisoformat(raw).isoformat()
        if raw:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).astimezone(LOCAL_ZONE).date().isoformat()
    except ValueError:
        pass
    return str(fallback or "")


def document_payments(document):
    """Documentos antigos não têm data individual: usam a data original do pedido."""
    fallback = payment_date(document.get("data"))
    raw = document.get("pagamentos")
    result = []
    if isinstance(raw, list):
        for payment in raw:
            if not isinstance(payment, dict):
                continue
            try:
                amount = float(payment.get("valor") or 0)
            except (TypeError, ValueError):
                continue
            if amount > 0:
                result.append({"valor": amount, "forma": payment.get("forma") or "Outro",
                               "registrado_em": payment.get("registradoEm"),
                               "responsavel": payment.get("registradoPor"),
                               "data": payment_date(payment.get("registradoEm"), fallback)})
    if not result:
        try:
            amount = float(document.get("valorPago") or 0)
        except (TypeError, ValueError):
            amount = 0
        if amount > 0:
            result.append({"valor": amount, "forma": document.get("formaPagamento") or "Outro", "data": fallback})
    return result


def payment_maps(connection):
    orders, quick = defaultdict(list), defaultdict(list)
    for row in connection.execute(
        "SELECT p.*, o.criado_em AS pedido_criado_em FROM pagamentos p "
        "JOIN pedidos o ON o.id = p.pedido_id WHERE p.cancelado_em IS NULL"
    ):
        # Backfills antigos copiaram a criação/autoria do pedido. Sem prova de
        # registro individual, conservamos o valor/data financeira, não a atribuição.
        ambiguous = (row["criado_em"] == row["pedido_criado_em"]
                     and row["observacao"] != "Registro de recebimento pelo servidor.")
        orders[row["pedido_id"]].append({"valor": float(row["valor"]),
                                           "forma": row["forma_pagamento"],
                                           "registrado_em": None if ambiguous else row["criado_em"],
                                           "responsavel_id": None if ambiguous else row["recebido_por"],
                                           "data": payment_date(row["data_pagamento"])})
    for row in connection.execute(
        "SELECT venda_rapida_id, valor, forma_pagamento, criado_em, recebido_por FROM vendas_rapidas_pagamentos "
        "WHERE cancelado_em IS NULL"
    ):
        migrated = row["forma_pagamento"] == "Não informado"
        quick[row["venda_rapida_id"]].append({"valor": float(row["valor"]),
                                               "forma": row["forma_pagamento"],
                                               "registrado_em": None if migrated else row["criado_em"],
                                               "responsavel_id": None if migrated else row["recebido_por"],
                                               "data": payment_date(row["criado_em"])})
    return orders, quick


def in_period(value, start, end):
    return bool(value) and (not start or value >= start) and (not end or value <= end)

