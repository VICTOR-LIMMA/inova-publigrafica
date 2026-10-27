"""Regras de persistência e validação dos registros legados."""

from __future__ import annotations

import json
import math
import sqlite3
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .commercial_followup import stop as stop_followup
from .client_credit import used, lock_sql
from .database import database_connection
from .errors import ValidationError
from .sequences import SequenceService
from .pricing import square_meter_line_total, square_meter_unit_line_total, linear_meter_line_total, linear_snapshot
from .quick_sales import PAYMENT_METHODS

REJECTION_REASONS = {
    "Prazo", "Valor", "Especificação do pedido", "Demora da resposta INOVA",
    "Sem retorno do cliente",
}
BUDGET_STATUSES = {"Aguardando aprovação", "Aprovado", "Recusado"}
ORDER_STATUSES = {
    "Arte-Final", "Enviar para produção", "Aguardando Liberação de Produção",
    "Produção", "Parcialmente Entregue", "Disponível para Retirada", "Entregue",
}


class RecordService:
    def __init__(self, database_path: Path):
        self.database_path = database_path
        self.sequences = SequenceService(database_path)

    def list(self, category: str) -> list[dict[str, Any]]:
        with database_connection(self.database_path) as connection:
            rows = connection.execute(
                "SELECT dados_json FROM registros WHERE categoria = ? ORDER BY atualizado_em DESC", (category,)
            ).fetchall()

        records: list[dict[str, Any]] = []
        for row in rows:
            try:
                records.append(json.loads(row["dados_json"]))
            except json.JSONDecodeError:
                # O registro continua preservado no banco; ele apenas não é exposto até ser reparado manualmente.
                continue
        return records

    def save(self, category: str, data: Any, actor: dict[str, Any] | None = None) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValidationError("O corpo da requisição deve ser um objeto JSON.")

        record_id = data.get("id")
        number = data.get("numero", data.get("number"))
        if not isinstance(record_id, str) or not record_id.strip():
            raise ValidationError("O campo 'id' é obrigatório.")
        has_number = number is not None and str(number).strip() != ""
        if len(record_id) > 200 or (has_number and len(str(number)) > 100):
            raise ValidationError("Identificador ou número inválido.")
        numeric_number = self._number_as_integer(number) if has_number else None
        sequence_type = self._sequence_type(category, data)

        timestamp = datetime.now(timezone.utc).isoformat()
        data["atualizadoEm"] = timestamp
        with database_connection(self.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            existing = connection.execute(
                lock_sql(connection, "SELECT categoria, numero, dados_json FROM registros WHERE id = ?"), (record_id,)
            ).fetchone()
            if not has_number:
                if existing is not None:
                    raise ValidationError("O número de um registro existente é obrigatório.")
                number = self.sequences.allocate(connection, sequence_type)
                numeric_number = int(number)
                data["number"] = number
            previous_document = None
            if existing is not None and category == "documento":
                try:
                    previous_document = json.loads(existing["dados_json"])
                except (TypeError, ValueError, json.JSONDecodeError):
                    previous_document = {}
                if previous_document.get("tipo") in {"Orçamento", "Pedido"} and data.get("tipo") != previous_document["tipo"]:
                    if previous_document["tipo"] == "Orçamento" and data.get("tipo") == "Pedido":
                        raise ValidationError("Use a conversão de orçamento para criar o pedido.")
                    raise ValidationError("O tipo de um documento salvo não pode ser alterado.")
                if actor and actor.get("perfil") == "vendedor":
                    self._validate_vendor_document_update(previous_document, data)
            if category == "documento":
                if existing is None and actor:
                    client_data = data.get("cliente")
                    data["cliente"] = {**(client_data if isinstance(client_data, dict) else {}),
                                       "vendedor": actor["nome"]}
                elif existing is not None:
                    previous_client = (previous_document or {}).get("cliente")
                    client_data = data.get("cliente")
                    if isinstance(client_data, dict):
                        if isinstance(previous_client, dict) and "vendedor" in previous_client:
                            client_data["vendedor"] = previous_client["vendedor"]
                        else:
                            client_data.pop("vendedor", None)
                    elif isinstance(previous_client, dict):
                        data["cliente"] = dict(previous_client)
                self._validate_document_delivery_date(data, existing is None)
                self._validate_budget_rejection(data)
                self._apply_square_meter_pricing(connection, data, previous_document)
                self._apply_partial_delivery_status(data)
                credit=used(connection,'documento',record_id)/100
                if credit and (data.get('cliente') or {}).get('id') != ((previous_document or {}).get('cliente') or {}).get('id'):
                    raise ValidationError('Pedido com crédito utilizado não pode trocar de cliente.')
                data['creditoUtilizado']=credit
                self._apply_payment_state(data, previous_document, actor)
                previous_creator = (previous_document or {}).get("criadoPor")
                if previous_creator:
                    data["criadoPor"] = previous_creator
                elif actor:
                    data["criadoPor"] = {
                        "id": actor.get("id"), "nome": actor.get("nome"), "login": actor.get("login"),
                    }
            must_check_duplicate = existing is None
            if existing is not None:
                if existing["categoria"] != category:
                    raise ValidationError("O registro não pode mudar de categoria.")
                if str(existing["numero"]) != str(number):
                    raise ValidationError("O número de um registro existente não pode ser alterado.")
                if category == "documento" and any(
                    data.get(field) not in (None, "") and str(data[field]) != str(existing["numero"])
                    for field in ("numero", "number")
                ):
                    raise ValidationError("O número de um registro existente não pode ser alterado.")
                must_check_duplicate = self._sequence_type(category, existing["dados_json"]) != sequence_type

            if must_check_duplicate:
                duplicate_rows = connection.execute(
                    "SELECT id, dados_json FROM registros WHERE categoria = ? AND numero = ? AND id != ?",
                    (category, str(number), record_id),
                ).fetchall()
                if any(self._sequence_type(category, row["dados_json"]) == sequence_type for row in duplicate_rows):
                    raise ValidationError("Este número já está em uso para este tipo de documento.")

            if has_number:
                self.sequences.register_existing(connection, sequence_type, numeric_number)
            try:
                payload = json.dumps(data, ensure_ascii=False)
            except (TypeError, ValueError) as error:
                raise ValidationError("Os dados não podem ser convertidos para JSON.") from error
            connection.execute(
                """
                INSERT INTO registros (id, categoria, numero, cliente, status, atualizado_em, dados_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    numero = excluded.numero,
                    cliente = excluded.cliente,
                    status = excluded.status,
                    atualizado_em = excluded.atualizado_em,
                    dados_json = excluded.dados_json
                """,
                (record_id, category, str(number), self._client_name(category, data), str(data.get("status", "")), timestamp, payload),
            )
            if category == 'documento':
                if existing is None and data.get('tipo') == 'Orçamento':
                    connection.execute('INSERT INTO comercial_novos VALUES (?) ON CONFLICT DO NOTHING',(record_id,))
                stop_followup(connection,record_id,data,actor)
        return data

    def update_document_status(self, record_id: str, change: Any, actor=None) -> dict[str, Any]:
        """Atualiza somente o status oficial de um documento, preservando os demais dados."""
        if (not isinstance(change, dict) or not {"status"} <= set(change) <= {"status", "motivoRecusa"}
                or not isinstance(change["status"], str)):
            raise ValidationError("Status de pedido inválido.")
        if not record_id or len(record_id) > 200:
            raise ValidationError("Identificador inválido.")
        with database_connection(self.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                lock_sql(connection,"SELECT dados_json FROM registros WHERE id = ? AND categoria = 'documento'"), (record_id,)
            ).fetchone()
            if row is None:
                raise ValidationError("Pedido não encontrado.")
            try:
                document = json.loads(row["dados_json"])
            except (TypeError, ValueError, json.JSONDecodeError) as error:
                raise ValidationError("Não foi possível ler o pedido.") from error
            if not isinstance(document, dict) or document.get("tipo") not in {"Pedido", "Orçamento"}:
                raise ValidationError("Este registro não é um pedido ou orçamento.")
            is_budget = document["tipo"] == "Orçamento"
            valid_statuses = BUDGET_STATUSES if is_budget else ORDER_STATUSES
            if change["status"] not in valid_statuses or (not is_budget and set(change) != {"status"}):
                raise ValidationError("Status de documento inválido.")
            if is_budget:
                document["status"] = change["status"]
                document["motivoRecusa"] = change.get("motivoRecusa")
                self._validate_budget_rejection(document)

            if change["status"] == "Entregue":
                total = self._payment_number(document.get("total", 0))
                paid = sum(payment["valor"] for payment in self._payments(document, allow_legacy=True))
                if total - paid > 0.005:
                    raise ValidationError("Não foi possível marcar como material retirado: há pagamento pendente.")
            document["status"] = change["status"]
            self._apply_partial_delivery_status(document)
            if document["status"] != change["status"]:
                raise ValidationError("O pedido está parcialmente entregue. Atualize a entrega dos itens antes de mudar o status.")
            timestamp = datetime.now(timezone.utc).isoformat()
            document["atualizadoEm"] = timestamp
            connection.execute(
                "UPDATE registros SET status = ?, atualizado_em = ?, dados_json = ? WHERE id = ? AND categoria = 'documento'",
                (document["status"], timestamp, json.dumps(document, ensure_ascii=False), record_id),
            )
            stop_followup(connection,record_id,document,actor)
        return document

    def convert_budget_to_order(self, record_id: str, data: Any, actor: dict[str, Any]) -> dict[str, Any]:
        """Troca o tipo do mesmo registro, sem manter uma cópia do orçamento."""
        if not isinstance(data, dict) or data.get("id") != record_id or data.get("tipo") != "Pedido":
            raise ValidationError("Selecione um orçamento salvo para converter em pedido.")
        if actor["perfil"] == "producao":
            raise ValidationError("Acesso não autorizado.")
        self._validate_document_delivery_date(data, is_new=True)
        with database_connection(self.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                lock_sql(connection,"SELECT numero, dados_json FROM registros WHERE id = ? AND categoria = 'documento'"), (record_id,)
            ).fetchone()
            if row is None:
                raise ValidationError("Orçamento não encontrado.")
            try:
                original = json.loads(row["dados_json"])
            except (TypeError, ValueError, json.JSONDecodeError) as error:
                raise ValidationError("Não foi possível ler o orçamento original.") from error
            if original.get("tipo") != "Orçamento":
                raise ValidationError("Este orçamento já foi convertido em pedido.")
            creator = original.get("criadoPor") or {}
            if actor["perfil"] == "vendedor" and creator.get("id") not in {None, actor["id"]}:
                raise ValidationError("Você só pode converter seus próprios orçamentos.")

            number = self.sequences.allocate(connection, "pedido")
            same_number = connection.execute(
                "SELECT dados_json FROM registros WHERE categoria = 'documento' AND numero = ? AND id != ?",
                (number, record_id),
            ).fetchall()
            if any(self._sequence_type("documento", existing["dados_json"]) == "pedido"
                   for existing in same_number):
                raise ValidationError("Este número de pedido já está em uso.")
            order = dict(data)
            order.pop("numero", None)
            order.pop("motivoRecusa", None)
            order.update({
                "id": record_id, "number": number, "status": "Enviar para produção",
                "orcamentoOrigemNumero": str(row["numero"]),
                "orcamentoOrigemData": original.get("data") or "",
                "criadoPor": creator or {key: actor.get(key) for key in ("id", "nome", "login")},
            })
            order_client = order.get("cliente")
            order["cliente"] = {**(order_client if isinstance(order_client, dict) else {}),
                                "vendedor": actor["nome"]}
            self._apply_square_meter_pricing(connection, order, original)
            self._apply_partial_delivery_status(order)
            self._apply_payment_state(order, original, actor)
            timestamp = datetime.now(timezone.utc).isoformat()
            order["atualizadoEm"] = timestamp
            payload = json.dumps(order, ensure_ascii=False)
            connection.execute(
                "UPDATE registros SET numero = ?, cliente = ?, status = ?, atualizado_em = ?, dados_json = ? "
                "WHERE id = ? AND categoria = 'documento'",
                (number, self._client_name("documento", order), order["status"], timestamp, payload, record_id),
            )
            stop_followup(connection,record_id,order,actor)
        return order

    def delete(self, category: str, record_id: str, actor=None) -> bool:
        if not record_id or len(record_id) > 200:
            raise ValidationError("Identificador inválido.")
        with database_connection(self.database_path) as connection:
            connection.execute('BEGIN IMMEDIATE')
            connection.execute(lock_sql(connection,'SELECT id FROM registros WHERE id=?'),(record_id,)).fetchone()
            stop_followup(connection,record_id,{},actor,deleted=True)
            result = connection.execute(
                "DELETE FROM registros WHERE id = ? AND categoria = ?", (record_id, category)
            )
        return result.rowcount > 0

    def _apply_square_meter_pricing(self, connection, document: dict[str, Any], previous: dict[str, Any] | None = None) -> None:
        items = document.get("items")
        if not isinstance(items, list) or not any(
            isinstance(item, dict) and item.get("unidade") in {"metro_quadrado", "metro_quadrado_unitario", "metro_linear"} for item in items
        ):
            return

        subtotal = 0.0
        old_items = previous.get("items", []) if isinstance(previous, dict) else []
        if not isinstance(old_items, list):
            old_items = []
        for index, item in enumerate(items):
            if not isinstance(item, dict):
                raise ValidationError("Itens do documento inválidos.")
            try:
                quantity = float(item.get("qtd", 0))
                price = float(item.get("valor", 0))
            except (TypeError, ValueError) as error:
                raise ValidationError("Quantidade ou valor do item inválido.") from error
            if not math.isfinite(quantity) or not math.isfinite(price) or quantity <= 0 or price < 0:
                raise ValidationError("Quantidade ou valor do item inválido.")
            if item.get("unidade") == "metro_linear":
                old = next((entry for entry in old_items if isinstance(entry, dict) and entry.get("id") == item.get("id")), None) if item.get("id") else None
                width = linear_snapshot(connection, item.get("produto_id"), old)
                try:
                    length = float(item.get("comprimento_cm"))
                    rate = float(item.get("preco_metro_linear"))
                except (TypeError, ValueError) as error:
                    raise ValidationError("Informe comprimento em cm e preço por metro linear.") from error
                if not math.isfinite(length) or length <= 0 or not math.isfinite(rate) or rate < 0:
                    raise ValidationError("Comprimento deve ser positivo e preço não negativo.")
                item["largura_faixa_cm"] = width
                item["valorTotal"] = linear_meter_line_total(length, quantity, rate)
                item["valor"] = item["valorTotal"] / quantity
                subtotal += item["valorTotal"]
            elif item.get("unidade") in {"metro_quadrado", "metro_quadrado_unitario"}:
                per_unit = item["unidade"] == "metro_quadrado_unitario"
                try:
                    width = float(item.get("largura_cm"))
                    height = float(item.get("altura_cm"))
                    rate = float(item.get("preco_m2"))
                except (TypeError, ValueError) as error:
                    raise ValidationError("Informe largura, altura e preço por m².") from error
                if (not all(math.isfinite(value) and value > 0 for value in (width, height, rate))
                    or not quantity.is_integer()):
                    raise ValidationError("Informe medidas, preço por m² e quantidade inteira de peças.")
                previous_item = old_items[index] if index < len(old_items) and isinstance(old_items[index], dict) else None
                same_product = previous_item and previous_item.get('unidade') == item['unidade'] and previous_item.get('produto_id') == item.get('produto_id')
                if item.get("produto_id") and same_product and previous_item.get('preco_minimo') is not None:
                    minimum = float(previous_item['preco_minimo'])
                elif item.get("produto_id"):
                    product = connection.execute(
                        "SELECT unidade_venda, preco_minimo FROM produtos WHERE id = ?", (item["produto_id"],)
                    ).fetchone()
                    if product is None or product["unidade_venda"] != item["unidade"]:
                        raise ValidationError("Selecione um produto válido vendido por m².")
                    minimum = product["preco_minimo"]
                else:
                    try:
                        minimum = float(item.get("preco_minimo") or 45)
                    except (TypeError, ValueError) as error:
                        raise ValidationError("Preço mínimo do item inválido.") from error
                if not math.isfinite(minimum) or minimum <= 0:
                    raise ValidationError("Preço mínimo do item inválido.")
                unchanged = previous_item is not None and all(
                    str(item.get(key, "")) == str(previous_item.get(key, ""))
                    for key in ("unidade", "produto_id", "qtd", "largura_cm", "altura_cm", "preco_m2", "preco_minimo")
                )
                if unchanged:
                    try:
                        line_total = float(previous_item.get("valorTotal", quantity * float(previous_item.get("valor", 0))))
                    except (TypeError, ValueError):
                        unchanged = False
                    else:
                        unchanged = math.isfinite(line_total) and line_total >= 0
                        if unchanged:
                            minimum = float(previous_item.get("preco_minimo") or minimum)
                if not unchanged:
                    if per_unit:
                        unit_price, line_total = square_meter_unit_line_total(width * height / 10000, quantity, rate, minimum)
                    else:
                        line_total = square_meter_line_total(width * height / 10000, quantity, rate, minimum)
                item["preco_minimo"] = minimum
                item["valorTotal"] = line_total
                item["valor"] = unit_price if per_unit and not unchanged else line_total / quantity
                subtotal += line_total
            else:
                subtotal += quantity * price

        try:
            fixed_discount = float(document.get("descReais") or 0)
            percent_discount = float(document.get("descPerc") or 0)
        except (TypeError, ValueError) as error:
            raise ValidationError("Desconto inválido.") from error
        if not math.isfinite(fixed_discount) or not math.isfinite(percent_discount):
            raise ValidationError("Desconto inválido.")
        document["subtotal"] = round(subtotal, 2)
        document["total"] = max(0, round(subtotal - fixed_discount - subtotal * percent_discount / 100, 2))

    @staticmethod
    def _validate_document_delivery_date(document: dict[str, Any], is_new: bool) -> None:
        if str(document.get("tipo", "")) != "Pedido" or not is_new:
            return
        deadline = str(document.get("prazoEntrega") or "")
        try:
            datetime.strptime(deadline, "%Y-%m-%d")
        except ValueError as error:
            raise ValidationError("Informe a data de entrega do pedido.") from error

    @staticmethod
    def _client_name(category: str, data: dict[str, Any]) -> str:
        if category == "os":
            return str(data.get("cliente", ""))
        nested_client = data.get("cliente")
        if isinstance(nested_client, dict):
            return str(data.get("clienteNome", nested_client.get("nome", "")))
        return str(data.get("clienteNome", ""))

    @staticmethod
    def _number_as_integer(value: Any) -> int:
        try:
            number = int(str(value))
        except (TypeError, ValueError) as error:
            raise ValidationError("O número deve possuir entre 000001 e 999999.") from error
        if not 1 <= number <= 999_999:
            raise ValidationError("O número deve possuir entre 000001 e 999999.")
        return number

    @staticmethod
    def _sequence_type(category: str, data: dict[str, Any] | str) -> str:
        if category == "os":
            return "os"
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except json.JSONDecodeError:
                data = {}
        document_type = data.get("tipo", data.get("tipoDocumento", "")) if isinstance(data, dict) else ""
        normalized = unicodedata.normalize("NFKD", str(document_type)).encode("ascii", "ignore").decode().lower()
        return "pedido" if normalized.strip() == "pedido" else "orcamento"

    @staticmethod
    def _validate_budget_rejection(document: dict[str, Any]) -> None:
        if document.get("tipo") != "Orçamento":
            return
        if document.get("status") == "Recusado":
            reason = str(document.get("motivoRecusa") or "").strip()
            if reason not in REJECTION_REASONS:
                raise ValidationError("Selecione um motivo válido para recusar o orçamento.")
            document["motivoRecusa"] = reason
        else:
            document.pop("motivoRecusa", None)

    @staticmethod
    def _validate_vendor_document_update(previous: dict[str, Any], incoming: dict[str, Any]) -> None:
        if previous.get("tipo") == "Orçamento":
            # O orçamento continua editável por toda a equipe. Número, tipo,
            # autoria e atendimento original são preservados no fluxo de save.
            if incoming.get("tipo") != "Orçamento":
                raise ValidationError("Use a conversão de orçamento para criar o pedido.")
            if (incoming.get("status") not in BUDGET_STATUSES
                    and incoming.get("status") != previous.get("status")):
                raise ValidationError("Status de orçamento inválido.")
            return
        # Pedidos também podem receber novos itens e ajustes. A validação de
        # pagamentos em _apply_payment_state impede alterações no histórico.
        if previous.get("tipo") == "Pedido" and incoming.get("tipo") != "Pedido":
            raise ValidationError("O tipo de um pedido salvo não pode ser alterado.")
        if (str(incoming.get("status", "")) not in ORDER_STATUSES
                and incoming.get("status") != previous.get("status")):
            raise ValidationError("Status de pedido inválido.")

    @staticmethod
    def _apply_partial_delivery_status(document: dict[str, Any]) -> None:
        """Marca o pedido quando somente parte dos itens foi entregue."""
        if str(document.get("tipo", "")) != "Pedido":
            return
        items = document.get("items")
        if not isinstance(items, list) or not items:
            return
        delivered = sum(
            1 for item in items
            if isinstance(item, dict) and str(item.get("entregaStatus") or "Pendente") == "Entregue"
        )
        if 0 < delivered < len(items):
            document["status"] = "Parcialmente Entregue"

    @staticmethod
    def _payment_number(value: Any) -> float:
        try:
            return float(value or 0)
        except (TypeError, ValueError) as error:
            raise ValidationError("Valor de pagamento inválido.") from error

    @staticmethod
    def _payments(document: dict[str, Any], allow_legacy: bool = False,
                  previous: list[dict[str, Any]] | None = None, actor=None) -> list[dict[str, Any]]:
        raw = document.get("pagamentos")
        paid = RecordService._payment_number(document.get("valorPago", 0))
        # Mantém a compatibilidade com documentos antigos, que guardavam apenas
        # valorPago e formaPagamento, antes da lista detalhada de pagamentos.
        if raw is None or (isinstance(raw, list) and not raw and paid > 0):
            method = str(document.get("formaPagamento") or "").strip()
            if paid > 0 and not method and not allow_legacy:
                raise ValidationError("Selecione uma forma de pagamento para o valor pago.")
            raw = [] if paid == 0 else [{"valor": paid, "forma": method or "Outro"}]
        if not isinstance(raw, list):
            raise ValidationError("Pagamentos inválidos.")
        normalized = []
        for index, payment in enumerate(raw):
            if not isinstance(payment, dict):
                raise ValidationError("Pagamento inválido.")
            value = RecordService._payment_number(payment.get("valor"))
            if value <= 0:
                raise ValidationError("O pagamento deve ser maior que zero.")
            method = str(payment.get("forma") or "").strip()
            if not method and not allow_legacy:
                raise ValidationError("Selecione uma forma de pagamento para o valor pago.")
            method = method or "Outro"
            if method not in PAYMENT_METHODS:
                raise ValidationError("Selecione uma forma de pagamento válida.")
            item = {"valor": value, "forma": method}
            if previous is not None and index < len(previous):
                old = previous[index]
                if value != old["valor"] or method != old["forma"]:
                    raise ValidationError("Pagamentos já registrados não podem ser alterados.")
                for key in ("registradoEm", "registradoPor"):
                    if key in old:
                        item[key] = old[key]
            elif previous is not None:
                # O relógio do servidor define a data, sem confiar no navegador.
                item["registradoEm"] = datetime.now(timezone.utc).isoformat()
                if actor:
                    item["registradoPor"] = {"id": actor["id"], "nome": actor["nome"]}
            else:
                # Este ramo apenas normaliza o documento já persistido.
                for key in ("registradoEm", "registradoPor"):
                    if key in payment:
                        item[key] = payment[key]
            normalized.append(item)
        if previous and len(normalized) < len(previous):
            raise ValidationError("Pagamentos já registrados não podem ser removidos.")
        return normalized

    @staticmethod
    def _apply_payment_state(document: dict[str, Any], previous: dict[str, Any] | None = None, actor=None) -> None:
        if str(document.get("tipo", "")) != "Pedido":
            return
        total = RecordService._payment_number(document.get("total", 0))
        legacy_unchanged = previous is not None and document.get("pagamentos") is None and document.get("valorPago") == previous.get("valorPago")
        previous_payments = RecordService._payments(previous, allow_legacy=True) if previous and previous.get("tipo") == "Pedido" else []
        if legacy_unchanged:
            document["pagamentos"] = previous_payments
        payments = RecordService._payments(document, allow_legacy=legacy_unchanged, previous=previous_payments, actor=actor)
        paid = sum(payment["valor"] for payment in payments)
        if paid > total:
            raise ValidationError("O valor pago não pode ser maior que o total do pedido.")
        credit = RecordService._payment_number(document.get('creditoUtilizado',0))
        old_paid = sum(p['valor'] for p in previous_payments)
        if paid > old_paid and paid + credit > total + 0.005:
            raise ValidationError('O pagamento excede a pendência após utilização de crédito.')
        remaining = max(0, total - paid - credit)
        document["pagamentos"] = payments
        document["valorPago"] = paid
        document["valorRestante"] = remaining
        if document.get("status") == "Entregue" and remaining > 0.005:
            raise ValidationError("Não foi possível marcar como material retirado: há pagamento pendente.")

