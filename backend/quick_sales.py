"""Lançamentos de balcão sem criação de pedido completo."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo
from uuid import uuid4

from .database import database_connection
from .errors import ValidationError
from .payment_dates import payment_date


PAYMENT_METHODS = {"PIX", "Dinheiro", "Cartão de débito", "Cartão de crédito", "Transferência", "Boleto", "Link de pagamento", "Outro"}
POS_PAYMENT_METHODS = {"PIX", "Dinheiro", "Cartão de débito", "Cartão de crédito"}
STORES = {"Loja G1", "Quiosque"}


class QuickSaleService:
    def __init__(self, database_path):
        self.database_path = database_path

    def create(self, payload, user):
        if not isinstance(payload, dict):
            raise ValidationError("Os dados da venda rápida são inválidos.")
        store = str(payload.get("loja") or "").strip()
        client = str(payload.get("cliente_nome") or "Cliente Balcão").strip()
        client_id = str(payload.get("cliente_id") or "").strip() or None
        method = self._payment_method(payload.get("forma_pagamento"), 1)
        if method not in POS_PAYMENT_METHODS:
            raise ValidationError("Escolha PIX, Dinheiro, Débito ou Crédito para a venda rápida.")
        if not client_id and (not client or len(client) > 120):
            raise ValidationError("Informe um nome de cliente com até 120 caracteres.")
        if store not in STORES:
            raise ValidationError("Informe se a venda foi da Loja G1 ou do Quiosque.")
        with database_connection(self.database_path) as connection:
            description, subtotal = self._cart(connection, payload.get("itens"))
            discount = self._money(payload.get("desconto_valor", 0), "Desconto", allow_zero=True)
            if discount >= subtotal:
                raise ValidationError("O desconto deve ser menor que o subtotal dos produtos.")
            final = subtotal - discount
            for field, expected in (("subtotal_bruto", subtotal), ("valor_vendido", final), ("valor_pago", final)):
                if field in payload and self._money(payload[field], field) != expected:
                    raise ValidationError("Os valores da venda mudaram. Confira os produtos e tente novamente.")
            value, paid = float(final), float(final)
            seller, seller_id = user["nome"], user["id"]
            now = datetime.now(ZoneInfo("America/Sao_Paulo"))
            if client_id:
                registered = connection.execute(
                    "SELECT nome FROM clientes WHERE id = ? AND ativo = 1", (client_id,)
                ).fetchone()
                if not registered:
                    raise ValidationError("Selecione um cliente cadastrado e ativo.")
                client = registered["nome"]
                if len(client) > 120:
                    raise ValidationError("O nome do cliente deve ter até 120 caracteres.")
            sale = {
                "id": str(uuid4()), "descricao": description, "valor_vendido": value,
                "subtotal_bruto": float(subtotal), "desconto_valor": float(discount),
                "valor_pago": paid, "vendedor": seller, "vendedor_id": seller_id,
                "cliente_nome": client, "cliente_id": client_id,
                "loja": store, "usuario_id": user["id"],
                "data_venda": now.date().isoformat(),
                "criado_em": now.isoformat(timespec="seconds"),
            }
            connection.execute(
                """INSERT INTO vendas_rapidas
                (id,descricao,subtotal_bruto,desconto_valor,valor_vendido,valor_pago,vendedor,vendedor_id,cliente_nome,cliente_id,usuario_id,data_venda,criado_em,loja)
                VALUES (:id,:descricao,:subtotal_bruto,:desconto_valor,:valor_vendido,:valor_pago,:vendedor,:vendedor_id,:cliente_nome,:cliente_id,:usuario_id,:data_venda,:criado_em,:loja)""",
                sale,
            )
            self._insert_payment(connection, sale["id"], paid, method, user["id"])
        return {**sale, "saldo": round(value - paid, 2)}

    def list(self, query, user):
        where, args = self._filters(query, user)
        clause = " WHERE " + " AND ".join(where) if where else ""
        with database_connection(self.database_path) as connection:
            rows = connection.execute(
                "SELECT vendas_rapidas.*, (SELECT forma_pagamento FROM vendas_rapidas_pagamentos WHERE venda_rapida_id = vendas_rapidas.id AND cancelado_em IS NULL ORDER BY criado_em LIMIT 1) AS forma_pagamento FROM vendas_rapidas" + clause + " ORDER BY data_venda DESC, criado_em DESC", args
            ).fetchall()
        return [self._public_sale(dict(row)) for row in rows]

    def payments(self, sale_id, user):
        with database_connection(self.database_path) as connection:
            self._sale(connection, sale_id, user, read_only=True)
            rows = connection.execute(
                "SELECT * FROM vendas_rapidas_pagamentos WHERE venda_rapida_id = ? ORDER BY criado_em DESC", (sale_id,)
            ).fetchall()
        return [{**dict(row), "data_pagamento": payment_date(row["criado_em"])} for row in rows]

    def add_payment(self, sale_id, payload, user):
        if not isinstance(payload, dict):
            raise ValidationError("Dados do pagamento inválidos.")
        value = self._amount(payload.get("valor"), "Valor do pagamento")
        method = self._payment_method(payload.get("forma_pagamento"), value)
        with database_connection(self.database_path) as connection:
            sale = self._sale(connection, sale_id, user)
            remaining = self._remaining(sale)
            if value > remaining + 0.005:
                raise ValidationError("O pagamento não pode ser maior que o saldo restante.")
            self._insert_payment(connection, sale_id, value, method, user["id"])
            self._refresh_paid(connection, sale_id)
            updated = self._sale(connection, sale_id, user)
        return self._public_sale(dict(updated))

    def cancel_payment(self, payment_id, payload, user):
        if user["perfil"] != "administrador":
            raise ValidationError("Somente um administrador pode cancelar pagamento.")
        reason = str((payload or {}).get("motivo") or "").strip()
        if not reason:
            raise ValidationError("Informe o motivo do cancelamento.")
        with database_connection(self.database_path) as connection:
            payment = connection.execute("SELECT * FROM vendas_rapidas_pagamentos WHERE id = ?", (payment_id,)).fetchone()
            if not payment:
                raise ValidationError("Pagamento não encontrado.")
            if payment["cancelado_em"]:
                raise ValidationError("Este pagamento já foi cancelado.")
            now = datetime.now(ZoneInfo("America/Sao_Paulo")).isoformat(timespec="seconds")
            connection.execute(
                "UPDATE vendas_rapidas_pagamentos SET cancelado_em = ?, motivo_cancelamento = ? WHERE id = ?",
                (now, reason, payment_id),
            )
            self._refresh_paid(connection, payment["venda_rapida_id"])
            sale = self._sale(connection, payment["venda_rapida_id"], user)
        return self._public_sale(dict(sale))

    def cancel_sale(self, sale_id, reason, administrator_id):
        reason = str(reason or "").strip()
        if not reason:
            raise ValidationError("Informe o motivo do cancelamento.")
        with database_connection(self.database_path) as connection:
            sale = connection.execute("SELECT * FROM vendas_rapidas WHERE id = ?", (sale_id,)).fetchone()
            if not sale:
                raise ValidationError("Venda rápida não encontrada.")
            if sale["cancelado_em"]:
                raise ValidationError("Esta venda rápida já foi cancelada.")
            now = datetime.now(ZoneInfo("America/Sao_Paulo")).isoformat(timespec="seconds")
            connection.execute(
                """UPDATE vendas_rapidas
                SET cancelado_em = ?, motivo_cancelamento = ?, cancelado_por = ? WHERE id = ?""",
                (now, reason, administrator_id, sale_id),
            )
            sale = connection.execute("SELECT * FROM vendas_rapidas WHERE id = ?", (sale_id,)).fetchone()
        return self._public_sale(dict(sale))

    def _filters(self, query, user):
        where, args = [], []
        for field, column in (("inicio", "data_venda >="), ("fim", "data_venda <="), ("loja", "loja =")):
            value = query.get(field, [""])[0]
            if value:
                where.append(column + " ?")
                args.append(value)
        if user["perfil"] == "vendedor":
            where.append("COALESCE(vendedor_id, usuario_id) = ?")
            args.append(user["id"])
        return where, args

    def _sale(self, connection, sale_id, user, read_only=False):
        row = connection.execute("SELECT * FROM vendas_rapidas WHERE id = ?", (sale_id,)).fetchone()
        if not row:
            raise ValidationError("Venda rápida não encontrada.")
        if not read_only and user["perfil"] == "vendedor" and (row["vendedor_id"] or row["usuario_id"]) != user["id"]:
            raise ValidationError("Acesso não autorizado a esta venda rápida.")
        if row["cancelado_em"]:
            raise ValidationError("Esta venda rápida foi cancelada.")
        return row

    @staticmethod
    def _public_sale(sale):
        sale["subtotal_bruto"] = sale["subtotal_bruto"] if sale.get("subtotal_bruto") is not None else sale["valor_vendido"]
        sale["desconto_valor"] = sale.get("desconto_valor") or 0
        sale["saldo"] = round(float(sale["valor_vendido"]) - float(sale["valor_pago"]), 2)
        return sale

    @staticmethod
    def _money(value, label, allow_zero=False):
        try:
            amount = Decimal(str(value))
        except (InvalidOperation, TypeError, ValueError) as error:
            raise ValidationError(f"{label} é inválido.") from error
        if not amount.is_finite() or amount.as_tuple().exponent < -2 or amount < 0 or (not allow_zero and amount == 0):
            raise ValidationError(f"{label} deve ser um valor válido em reais e centavos.")
        return amount.quantize(Decimal("0.01"))

    @classmethod
    def _cart(cls, connection, items):
        if not isinstance(items, list) or not items or len(items) > 100:
            raise ValidationError("Adicione produtos válidos à venda rápida.")
        subtotal = Decimal("0.00")
        descriptions = []
        seen = set()
        for item in items:
            if not isinstance(item, dict):
                raise ValidationError("Os itens da venda são inválidos.")
            product_id = str(item.get("produto_id") or "").strip()
            quantity = item.get("quantidade")
            if (not product_id or product_id in seen or isinstance(quantity, bool)
                or not isinstance(quantity, int) or quantity <= 0 or quantity > 100000):
                raise ValidationError("Produto ou quantidade inválidos na venda rápida.")
            seen.add(product_id)
            product = connection.execute(
                "SELECT nome, preco_padrao, unidade_venda, ativo FROM produtos WHERE id = ?", (product_id,)
            ).fetchone()
            if not product or not product["ativo"] or product["unidade_venda"] != "unidade":
                raise ValidationError("Produto indisponível para venda rápida por unidade.")
            price = cls._money(product["preco_padrao"], "Preço do produto")
            subtotal += price * quantity
            descriptions.append(f"{product['nome']} (Quantidade: {quantity})")
        return " • ".join(descriptions), subtotal

    @staticmethod
    def _remaining(sale):
        return round(float(sale["valor_vendido"]) - float(sale["valor_pago"]), 2)

    @staticmethod
    def _insert_payment(connection, sale_id, value, method, user_id):
        connection.execute(
            """INSERT INTO vendas_rapidas_pagamentos
            (id,venda_rapida_id,valor,forma_pagamento,recebido_por,criado_em)
            VALUES (?,?,?,?,?,?)""",
            (str(uuid4()), sale_id, value, method, user_id,
             datetime.now(ZoneInfo("America/Sao_Paulo")).isoformat(timespec="seconds")),
        )

    @staticmethod
    def _refresh_paid(connection, sale_id):
        total = connection.execute(
            "SELECT COALESCE(SUM(valor), 0) FROM vendas_rapidas_pagamentos WHERE venda_rapida_id = ? AND cancelado_em IS NULL",
            (sale_id,),
        ).fetchone()[0]
        connection.execute("UPDATE vendas_rapidas SET valor_pago = ? WHERE id = ?", (total, sale_id))

    @staticmethod
    def _payment_method(value, amount):
        method = str(value or "").strip()
        if amount == 0:
            return ""
        if method not in PAYMENT_METHODS:
            raise ValidationError("Informe uma forma de pagamento válida.")
        return method

    @staticmethod
    def _amount(value, label, allow_zero=False):
        try:
            amount = round(float(value or 0), 2)
        except (TypeError, ValueError) as error:
            raise ValidationError(f"{label} é inválido.") from error
        if amount < 0 or (not allow_zero and amount <= 0):
            raise ValidationError(f"{label} deve ser maior que zero.")
        return amount

