"""Agenda mensal de entregas, usando os pedidos atuais e os documentos legados."""

from __future__ import annotations

import json
from datetime import date

from .database import database_connection
from .errors import ValidationError


FINAL_STATUSES = {"Entregue", "Entregue", "Cancelado"}


class DeliveryScheduleService:
    def __init__(self, database_path):
        self.database_path = database_path

    def month(self, query: dict[str, list[str]]):
        month = (query.get("mes", [date.today().strftime("%Y-%m")])[0] or "").strip()
        try:
            year, number = (int(part) for part in month.split("-"))
            first_day = date(year, number, 1)
        except (TypeError, ValueError):
            raise ValidationError("Informe o mês no formato AAAA-MM.")
        next_month = date(year + (number == 12), 1 if number == 12 else number + 1, 1)
        start, end = first_day.isoformat(), next_month.isoformat()

        with database_connection(self.database_path) as connection:
            rows = connection.execute(
                """
                SELECT pedidos.id, pedidos.numero, pedidos.prazo_entrega, pedidos.status,
                       pedidos.total, clientes.nome AS cliente_nome
                  FROM pedidos
             LEFT JOIN clientes ON clientes.id = pedidos.cliente_id
                 WHERE pedidos.prazo_entrega >= ? AND pedidos.prazo_entrega < ?
                 ORDER BY pedidos.prazo_entrega, pedidos.numero
                """,
                (start, end),
            ).fetchall()
            legacy_rows = connection.execute(
                "SELECT id, numero, dados_json FROM registros WHERE categoria = 'documento'"
            ).fetchall()

        deliveries = [
            {
                "id": row["id"],
                "origem": "pedido_estruturado",
                "numero": row["numero"],
                "data_entrega": row["prazo_entrega"],
                "status": row["status"],
                "cliente": row["cliente_nome"] or "Consumidor final",
                "descricao": "Pedido vendido",
                "total": float(row["total"] or 0),
                "finalizado": row["status"] in FINAL_STATUSES,
            }
            for row in rows
            if row["status"] not in FINAL_STATUSES
        ]

        for row in legacy_rows:
            try:
                document = json.loads(row["dados_json"])
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
            if document.get("tipo") != "Pedido":
                continue
            status = str(document.get("status") or "Sem status")
            if status in FINAL_STATUSES:
                continue
            deadline = str(document.get("prazoEntrega") or "")
            if not start <= deadline < end:
                continue
            items = document.get("items") or []
            descriptions = [str(item.get("desc") or item.get("descricao") or "").strip() for item in items]
            deliveries.append(
                {
                    "id": row["id"],
                    "origem": "documento",
                    "numero": document.get("number") or row["numero"],
                    "data_entrega": deadline,
                    "status": status,
                    "cliente": (document.get("cliente") or {}).get("nome") or "Consumidor final",
                    "descricao": ", ".join(item for item in descriptions if item) or "Pedido sem itens",
                    "total": self._number(document.get("total")),
                    "finalizado": str(document.get("status") or "") in FINAL_STATUSES,
                }
            )

        deliveries.sort(key=lambda item: (item["data_entrega"], str(item["numero"])))
        return {"mes": month, "pedidos": deliveries}

    @staticmethod
    def _number(value):
        try:
            return float(value or 0)
        except (TypeError, ValueError):
            return 0.0
