"""Lançamentos de balcão sem criação de pedido completo."""

from __future__ import annotations

from datetime import date, datetime
from uuid import uuid4

from .database import database_connection
from .errors import ValidationError


PAYMENT_METHODS = {"PIX", "Dinheiro", "Cartão de débito", "Cartão de crédito", "Transferência", "Boleto", "Link de pagamento", "Outro"}
STORES = {"Loja G1", "Quiosque"}


class QuickSaleService:
    def __init__(self, database_path):
        self.database_path = database_path

    def create(self, payload, user):
        if not isinstance(payload, dict):
            raise ValidationError("Os dados da venda rápida são inválidos.")
        description = str(payload.get("descricao") or "").strip()
        store = str(payload.get("loja") or "").strip()
        client = str(payload.get("cliente_nome") or "Cliente Balcão").strip()
        client_id = str(payload.get("cliente_id") or "").strip() or None
        value = self._amount(payload.get("valor_vendido"), "Valor vendido")
        paid = self._amount(payload.get("valor_pago", 0), "Valor pago", allow_zero=True)
        method = self._payment_method(payload.get("forma_pagamento"), paid)
        if not description:
            raise ValidationError("Informe a descrição do que foi vendido.")
        if not client_id and (not client or len(client) > 120):
            raise ValidationError("Informe um nome de cliente com até 120 caracteres.")
        if store not in STORES:
            raise ValidationError("Informe se a venda foi da Loja G1 ou do Quiosque.")
        if paid > value:
            raise ValidationError("O valor pago não pode ser maior que o valor vendido.")
        with database_connection(self.database_path) as connection:
            seller, seller_id = self._seller(payload, user, connection)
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
                "valor_pago": paid, "vendedor": seller, "vendedor_id": seller_id,
                "cliente_nome": client, "cliente_id": client_id,
                "loja": store, "usuario_id": user["id"],
                "data_venda": self._date(payload.get("data_venda")),
                "criado_em": datetime.now().isoformat(timespec="seconds"),
            }
            connection.execute(
                """INSERT INTO vendas_rapidas
                (id,descricao,valor_vendido,valor_pago,vendedor,vendedor_id,cliente_nome,cliente_id,usuario_id,data_venda,criado_em,loja)
                VALUES (:id,:descricao,:valor_vendido,:valor_pago,:vendedor,:vendedor_id,:cliente_nome,:cliente_id,:usuario_id,:data_venda,:criado_em,:loja)""",
                sale,
            )
            if paid > 0:
                self._insert_payment(connection, sale["id"], paid, method, user["id"])
        return {**sale, "saldo": round(value - paid, 2)}

    def list(self, query, user):
        where, args = self._filters(query, user)
        clause = " WHERE " + " AND ".join(where) if where else ""
        with database_connection(self.database_path) as connection:
            rows = connection.execute(
                "SELECT * FROM vendas_rapidas" + clause + " ORDER BY data_venda DESC, criado_em DESC", args
            ).fetchall()
        return [self._public_sale(dict(row)) for row in rows]

    def payments(self, sale_id, user):
        with database_connection(self.database_path) as connection:
            self._sale(connection, sale_id, user)
            rows = connection.execute(
                "SELECT * FROM vendas_rapidas_pagamentos WHERE venda_rapida_id = ? ORDER BY criado_em DESC", (sale_id,)
            ).fetchall()
        return [dict(row) for row in rows]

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
            now = datetime.now().isoformat(timespec="seconds")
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
            now = datetime.now().isoformat(timespec="seconds")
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

    def _sale(self, connection, sale_id, user):
        row = connection.execute("SELECT * FROM vendas_rapidas WHERE id = ?", (sale_id,)).fetchone()
        if not row:
            raise ValidationError("Venda rápida não encontrada.")
        if user["perfil"] == "vendedor" and (row["vendedor_id"] or row["usuario_id"]) != user["id"]:
            raise ValidationError("Acesso não autorizado a esta venda rápida.")
        if row["cancelado_em"]:
            raise ValidationError("Esta venda rápida foi cancelada.")
        return row

    @staticmethod
    def _public_sale(sale):
        sale["saldo"] = round(float(sale["valor_vendido"]) - float(sale["valor_pago"]), 2)
        return sale

    @staticmethod
    def _remaining(sale):
        return round(float(sale["valor_vendido"]) - float(sale["valor_pago"]), 2)

    @staticmethod
    def _insert_payment(connection, sale_id, value, method, user_id):
        connection.execute(
            """INSERT INTO vendas_rapidas_pagamentos
            (id,venda_rapida_id,valor,forma_pagamento,recebido_por,criado_em)
            VALUES (?,?,?,?,?,?)""",
            (str(uuid4()), sale_id, value, method, user_id, datetime.now().isoformat(timespec="seconds")),
        )

    @staticmethod
    def _refresh_paid(connection, sale_id):
        total = connection.execute(
            "SELECT COALESCE(SUM(valor), 0) FROM vendas_rapidas_pagamentos WHERE venda_rapida_id = ? AND cancelado_em IS NULL",
            (sale_id,),
        ).fetchone()[0]
        connection.execute("UPDATE vendas_rapidas SET valor_pago = ? WHERE id = ?", (total, sale_id))

    @staticmethod
    def _seller(payload, user, connection):
        selected_id = str(payload.get("vendedor_id") or "").strip()
        if user["perfil"] == "vendedor":
            if selected_id and selected_id != user["id"]:
                raise ValidationError("O atendente deve usar o próprio cadastro.")
            selected_id = user["id"]
        elif not selected_id:
            name = str(payload.get("vendedor") or user.get("nome") or "").strip()
            matches = connection.execute(
                "SELECT id FROM usuarios WHERE LOWER(nome)=LOWER(?) AND ativo=1 AND perfil IN ('vendedor','administrador')",
                (name,),
            ).fetchall()
            if len(matches) == 1:
                selected_id = matches[0]["id"]
        seller = connection.execute(
            "SELECT id,nome FROM usuarios WHERE id=? AND ativo=1 AND perfil IN ('vendedor','administrador')",
            (selected_id,),
        ).fetchone()
        if not seller:
            raise ValidationError("Selecione um atendente cadastrado e ativo.")
        return seller["nome"], seller["id"]

    @staticmethod
    def _payment_method(value, amount):
        method = str(value or "").strip()
        if amount == 0:
            return ""
        if method not in PAYMENT_METHODS:
            raise ValidationError("Informe uma forma de pagamento válida.")
        return method

    @staticmethod
    def _date(value):
        value = str(value or date.today().isoformat())
        try:
            date.fromisoformat(value)
        except ValueError as error:
            raise ValidationError("A data da venda é inválida.") from error
        return value

    @staticmethod
    def _amount(value, label, allow_zero=False):
        try:
            amount = round(float(value or 0), 2)
        except (TypeError, ValueError) as error:
            raise ValidationError(f"{label} é inválido.") from error
        if amount < 0 or (not allow_zero and amount <= 0):
            raise ValidationError(f"{label} deve ser maior que zero.")
        return amount
