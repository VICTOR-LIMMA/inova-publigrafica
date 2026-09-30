"""Saídas do caixa com autoria automática e consulta administrativa."""

from __future__ import annotations

import math
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

from .database import database_connection
from .errors import ValidationError


CATEGORIES = ("Material Loja", "Fornecedor", "Motoboy", "Adiantamentos")
BUSINESS_ZONE = ZoneInfo("America/Sao_Paulo")


def _search_text(value):
    return "".join(char for char in unicodedata.normalize("NFKD", str(value or "").casefold())
                   if not unicodedata.combining(char))


class CashOutService:
    def __init__(self, database_path):
        self.database_path = database_path

    def create(self, payload, user):
        if not isinstance(payload, dict):
            raise ValidationError("Informe os dados da saída.")
        category = payload.get("categoria")
        description = payload.get("descricao")
        amount = payload.get("valor")
        if category not in CATEGORIES:
            raise ValidationError("Selecione um tópico válido para a saída.")
        if not isinstance(description, str) or not 1 <= len(description.strip()) <= 300:
            raise ValidationError("Descreva a saída em até 300 caracteres.")
        if (isinstance(amount, bool) or not isinstance(amount, (int, float))
                or not math.isfinite(amount) or not 0.01 <= amount <= 1_000_000_000
                or round(amount, 2) != amount):
            raise ValidationError("Informe um valor positivo com até duas casas decimais.")

        record = {
            "id": str(uuid4()), "categoria": category, "descricao": description.strip(),
            "valor": round(amount, 2), "data_saida": datetime.now(BUSINESS_ZONE).date().isoformat(),
            "usuario_id": user["id"], "usuario_nome": user["nome"],
            "criado_em": datetime.now(timezone.utc).isoformat(),
        }
        with database_connection(self.database_path) as connection:
            connection.execute(
                "INSERT INTO saidas_caixa (id,categoria,descricao,valor,data_saida,usuario_id,usuario_nome,criado_em) "
                "VALUES (?,?,?,?,?,?,?,?)", tuple(record.values()),
            )
        return record

    def report(self, query):
        start = str(query.get("inicio", [""])[0] or "").strip()
        end = str(query.get("fim", [""])[0] or "").strip()
        category = str(query.get("categoria", [""])[0] or "").strip()
        search = str(query.get("busca", [""])[0] or "").strip()
        for value in (start, end):
            if value:
                try:
                    if date.fromisoformat(value).isoformat() != value:
                        raise ValueError()
                except ValueError as error:
                    raise ValidationError("Informe um período válido para as saídas.") from error
        if start and end and start > end:
            raise ValidationError("A data inicial não pode ser posterior à final.")
        if category and category not in CATEGORIES:
            raise ValidationError("Tópico de saída inválido.")
        if len(search) > 120:
            raise ValidationError("A pesquisa deve ter no máximo 120 caracteres.")
        try:
            page = int(query.get("pagina", ["1"])[0])
            page_size = int(query.get("por_pagina", ["20"])[0])
        except (TypeError, ValueError) as error:
            raise ValidationError("Paginação inválida.") from error
        if page < 1 or not 1 <= page_size <= 100:
            raise ValidationError("Paginação inválida.")

        conditions, args = [], []
        if start:
            conditions.append("data_saida >= ?")
            args.append(start)
        if end:
            conditions.append("data_saida <= ?")
            args.append(end)
        if category:
            conditions.append("categoria = ?")
            args.append(category)
        where = " WHERE " + " AND ".join(conditions) if conditions else ""
        with database_connection(self.database_path) as connection:
            rows = connection.execute(
                "SELECT id,categoria,descricao,valor,data_saida,usuario_id,usuario_nome,criado_em "
                "FROM saidas_caixa" + where + " ORDER BY data_saida DESC, criado_em DESC", args,
            ).fetchall()
        needle = _search_text(search)
        entries = [dict(row) for row in rows if not needle or needle in _search_text(
            " ".join(str(row[field]) for field in ("descricao", "categoria", "usuario_nome"))
        )]
        totals = defaultdict(float)
        for item in entries:
            totals[item["categoria"]] += item["valor"]
        count = len(entries)
        return {
            "resumo": {"lancamentos": count, "total_saidas": round(sum(totals.values()), 2)},
            "por_categoria": [
                {"categoria": category, "total": round(totals[category], 2)}
                for category in CATEGORIES if totals[category] > 0
            ],
            "dados": entries[(page - 1) * page_size:page * page_size],
            "pagina": page, "por_pagina": page_size, "total": count,
            "total_paginas": max(1, (count + page_size - 1) // page_size),
        }
