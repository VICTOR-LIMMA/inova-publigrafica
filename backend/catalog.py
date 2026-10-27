"""CRUD e validações do cadastro comercial."""

from __future__ import annotations

import re
import sqlite3
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from .client_credit import lock_sql
from .database import database_connection
from .errors import ValidationError
from .spreadsheet_import import products_from_xlsx


RESOURCES = frozenset({"clientes", "categorias", "produtos"})
UNITS = frozenset({"unidade", "metro", "metro_linear", "metro_quadrado", "metro_quadrado_unitario", "centimetro", "pacote", "servico"})


class CatalogService:
    def __init__(self, database_path: Path):
        self.database_path = database_path

    def list(self, resource: str, query: dict[str, list[str]]) -> dict[str, Any]:
        self._resource(resource)
        search = self._query_value(query, "busca").strip()
        page = self._positive_int(self._query_value(query, "pagina", "1"), "pagina")
        per_page = min(self._positive_int(self._query_value(query, "por_pagina", "20"), "por_pagina"), 100)
        offset = (page - 1) * per_page
        where, params = self._search_clause(resource, search)
        if resource == "clientes" and self._query_value(query, "somente_ativos") == "1":
            where = f"WHERE ({where[6:]}) AND ativo = 1" if where else "WHERE ativo = 1"
        sql = self._list_sql(resource, where)
        count_sql = (
            "SELECT COUNT(*) FROM produtos JOIN categorias ON categorias.id = produtos.categoria_id " + where
            if resource == "produtos"
            else f"SELECT COUNT(*) FROM {resource} {where}"
        )
        with database_connection(self.database_path) as connection:
            total = connection.execute(count_sql, params).fetchone()[0]
            rows = connection.execute(sql + " LIMIT ? OFFSET ?", (*params, per_page, offset)).fetchall()
        return {
            "dados": [self._serialize(row) for row in rows],
            "pagina": page,
            "por_pagina": per_page,
            "total": total,
            "total_paginas": max(1, (total + per_page - 1) // per_page),
        }

    def get(self, resource: str, record_id: str) -> dict[str, Any]:
        self._resource(resource)
        with database_connection(self.database_path) as connection:
            row = connection.execute(self._list_sql(resource, "WHERE id = ?"), (record_id,)).fetchone()
        if row is None:
            raise ValidationError("Registro não encontrado.")
        return self._serialize(row)

    def create(self, resource: str, data: Any) -> dict[str, Any]:
        self._resource(resource)
        values = self._validated(resource, data)
        record_id = str(uuid4())
        now = self._now()
        try:
            with database_connection(self.database_path) as connection:
                self._insert(connection, resource, record_id, values, now)
        except sqlite3.IntegrityError as error:
            raise ValidationError("Não foi possível salvar: há dados duplicados ou relacionados inválidos.") from error
        return self.get(resource, record_id)

    def import_products(self, data: Any) -> dict[str, Any]:
        """Importa produtos de linhas já lidas pelo navegador."""
        if not isinstance(data, dict) or not isinstance(data.get("linhas"), list):
            raise ValidationError("Envie uma lista de linhas para importar os produtos.")
        rows = data["linhas"]
        if not rows:
            raise ValidationError("A planilha não possui produtos para importar.")
        if len(rows) > 500:
            raise ValidationError("Importe no máximo 500 produtos por vez.")

        imported = 0
        ignored = 0
        errors: list[dict[str, Any]] = []
        now = self._now()
        try:
            with database_connection(self.database_path) as connection:
                for position, raw in enumerate(rows, start=2):
                    line_number = raw.get("_linha_planilha", position) if isinstance(raw, dict) else position
                    try:
                        if not isinstance(raw, dict):
                            raise ValidationError("A linha não possui dados válidos.")
                        values = self._import_product_values(connection, raw)
                        duplicate = connection.execute(
                            "SELECT 1 FROM produtos WHERE categoria_id = ? AND LOWER(nome) = LOWER(?) LIMIT 1",
                            (values["categoria_id"], values["nome"]),
                        ).fetchone()
                        if duplicate is not None:
                            ignored += 1
                            continue
                        self._insert(connection, "produtos", str(uuid4()), values, now)
                        imported += 1
                    except ValidationError as error:
                        errors.append({"linha": line_number, "mensagem": str(error)})
        except sqlite3.IntegrityError as error:
            raise ValidationError("Não foi possível concluir a importação por causa de dados duplicados ou inválidos.") from error
        return {"importados": imported, "ignorados": ignored, "erros": errors}

    def import_products_xlsx(self, data: Any) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValidationError("Envie uma planilha Excel válida.")
        return self.import_products({"linhas": products_from_xlsx(data.get("arquivo_xlsx_base64"))})

    def update(self, resource: str, record_id: str, data: Any) -> dict[str, Any]:
        self._resource(resource)
        values = self._validated(resource, data)
        try:
            with database_connection(self.database_path) as connection:
                if not self._exists(connection, resource, record_id):
                    raise ValidationError("Registro não encontrado.")
                self._update(connection, resource, record_id, values, self._now())
        except sqlite3.IntegrityError as error:
            raise ValidationError("Não foi possível salvar: há dados duplicados ou relacionados inválidos.") from error
        return self.get(resource, record_id)

    def delete(self, resource: str, record_id: str) -> dict[str, Any]:
        self._resource(resource)
        with database_connection(self.database_path) as connection:
            if resource=='clientes':
                connection.execute('BEGIN IMMEDIATE')
                connection.execute(lock_sql(connection,'SELECT id FROM clientes WHERE id=?'),(record_id,)).fetchone()
            if not self._exists(connection, resource, record_id):
                raise ValidationError("Registro não encontrado.")
            if self._is_referenced(connection, resource, record_id) or (resource=='clientes' and connection.execute('SELECT 1 FROM cliente_creditos WHERE cliente_id=? LIMIT 1',(record_id,)).fetchone()):
                connection.execute(f"UPDATE {resource} SET ativo = 0, atualizado_em = ? WHERE id = ?", (self._now(), record_id))
                return {"ok": True, "acao": "inativado"}
            try:
                connection.execute(f"DELETE FROM {resource} WHERE id = ?", (record_id,))
            except sqlite3.IntegrityError:
                connection.execute(f"UPDATE {resource} SET ativo = 0, atualizado_em = ? WHERE id = ?", (self._now(), record_id))
                return {"ok": True, "acao": "inativado"}
        return {"ok": True, "acao": "excluido"}

    def _validated(self, resource: str, data: Any) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValidationError("O corpo da requisição deve ser um objeto JSON.")
        if resource == "clientes":
            return self._client_values(data)
        if resource == "categorias":
            return self._category_values(data)
        return self._product_values(data)

    def _client_values(self, data: dict[str, Any]) -> dict[str, Any]:
        name = self._required(data, "nome")
        person_type = str(data.get("tipo", "")).strip()
        if person_type not in {"fisica", "juridica"}:
            raise ValidationError("O tipo de cliente deve ser pessoa física ou jurídica.")
        document = self._text(data, "documento")
        self._validate_document(document, person_type)
        return {
            "nome": name, "nome_fantasia": self._text(data, "nome_fantasia"), "tipo": person_type,
            "documento": document, "telefone": self._text(data, "telefone"), "whatsapp": self._text(data, "whatsapp"),
            "email": self._text(data, "email"), "endereco": self._text(data, "endereco"),
            "bairro": self._text(data, "bairro"), "cidade": self._text(data, "cidade"), "estado": self._text(data, "estado").upper(),
            "cep": self._text(data, "cep"), "observacoes": self._text(data, "observacoes"), "ativo": self._active(data),
        }

    def _category_values(self, data: dict[str, Any]) -> dict[str, Any]:
        return {"nome": self._required(data, "nome"), "descricao": self._text(data, "descricao"), "ativo": self._active(data)}

    def _product_values(self, data: dict[str, Any]) -> dict[str, Any]:
        category_id = self._required(data, "categoria_id")
        unit = str(data.get("unidade_venda", "")).strip()
        if unit not in UNITS:
            raise ValidationError("Unidade de venda inválida.")
        try:
            price = float(data.get("preco_padrao", 0))
        except (TypeError, ValueError) as error:
            raise ValidationError("O preço padrão é inválido.") from error
        if not math.isfinite(price) or price < 0:
            raise ValidationError("O preço padrão não pode ser negativo.")
        if unit == "metro_quadrado_unitario" and price == 0:
            raise ValidationError("Informe um preço por m² maior que zero.")
        try:
            minimum = float(data.get("preco_minimo", 0) if unit in {"metro_quadrado", "metro_quadrado_unitario"} else 0)
        except (TypeError, ValueError) as error:
            raise ValidationError("Informe o preço mínimo do item para o produto vendido por m².") from error
        if unit in {"metro_quadrado", "metro_quadrado_unitario"} and (not math.isfinite(minimum) or minimum <= 0):
            raise ValidationError("Informe um preço mínimo do item maior que zero para o produto vendido por m².")
        width = None
        if unit == "metro_linear":
            try:
                width = float(data.get("largura_faixa_cm"))
            except (TypeError, ValueError) as error:
                raise ValidationError("Informe a largura da faixa em centímetros.") from error
            if not math.isfinite(width) or width <= 0:
                raise ValidationError("A largura da faixa deve ser maior que zero.")
        return {
            "largura_faixa_cm": width,
            "categoria_id": category_id, "nome": self._required(data, "nome"), "descricao": self._text(data, "descricao"),
            "unidade_venda": unit, "preco_padrao": price, "preco_minimo": minimum,
            "permite_medida": self._boolean(data.get("permite_medida", False)),
            "ativo": self._active(data),
        }

    def _import_product_values(self, connection: sqlite3.Connection, data: dict[str, Any]) -> dict[str, Any]:
        product_name = self._import_text(data, "nome")
        if not product_name:
            raise ValidationError("Informe o nome do produto.")
        category_name = self._import_text(data, "categoria")
        if not category_name:
            raise ValidationError("Informe a categoria do produto.")
        unit = self._import_unit(self._import_text(data, "unidade_venda") or "unidade")
        price = self._import_price(data.get("preco_padrao", 0))
        allows_measurement = self._boolean(data.get("permite_medida", False))
        active = self._boolean(data.get("ativo", True)) if str(data.get("ativo", "")).strip() else 1
        category = connection.execute(
            "SELECT id, ativo FROM categorias WHERE LOWER(nome) = LOWER(?) LIMIT 1", (category_name,)
        ).fetchone()
        if category is None:
            category_id = str(uuid4())
            self._insert(connection, "categorias", category_id, {
                "nome": category_name,
                "descricao": "",
                "ativo": 1,
            }, self._now())
        else:
            if not category["ativo"]:
                raise ValidationError(f"A categoria '{category_name}' está inativa.")
            category_id = category["id"]

        values = {
            "categoria_id": category_id,
            "nome": product_name,
            "descricao": self._import_text(data, "descricao"),
            "unidade_venda": unit,
            "largura_faixa_cm": data.get("largura_faixa_cm"),
            "preco_padrao": price,
            "preco_minimo": self._import_price(data.get("preco_minimo", 0)) if unit in {"metro_quadrado", "metro_quadrado_unitario"} else 0,
            "permite_medida": allows_measurement,
            "ativo": active,
        }
        return self._product_values(values)

    def _insert(self, connection: sqlite3.Connection, resource: str, record_id: str, values: dict[str, Any], now: str) -> None:
        if resource == "clientes":
            columns = (*values.keys(), "id", "criado_em", "atualizado_em")
        else:
            columns = (*values.keys(), "id", "criado_em", "atualizado_em")
        self._ensure_category(connection, values) if resource == "produtos" else None
        placeholders = ", ".join("?" for _ in columns)
        connection.execute(f"INSERT INTO {resource} ({', '.join(columns)}) VALUES ({placeholders})", (*values.values(), record_id, now, now))

    def _update(self, connection: sqlite3.Connection, resource: str, record_id: str, values: dict[str, Any], now: str) -> None:
        if resource == "produtos":
            self._ensure_category(connection, values)
        assignments = ", ".join(f"{column} = ?" for column in (*values.keys(), "atualizado_em"))
        connection.execute(f"UPDATE {resource} SET {assignments} WHERE id = ?", (*values.values(), now, record_id))

    @staticmethod
    def _list_sql(resource: str, where: str) -> str:
        if resource == "produtos":
            where = where.replace("WHERE id = ?", "WHERE produtos.id = ?")
            return (
                "SELECT produtos.*, categorias.nome AS categoria_nome FROM produtos "
                "JOIN categorias ON categorias.id = produtos.categoria_id " + where + " ORDER BY LOWER(produtos.nome)"
            )
        return f"SELECT * FROM {resource} {where} ORDER BY LOWER(nome)"

    @staticmethod
    def _search_clause(resource: str, search: str) -> tuple[str, tuple[str, ...]]:
        if not search:
            return "", ()
        value = f"%{search}%"
        if resource == "clientes":
            return "WHERE nome LIKE ? OR nome_fantasia LIKE ? OR documento LIKE ? OR telefone LIKE ? OR whatsapp LIKE ?", (value,) * 5
        if resource == "categorias":
            return "WHERE nome LIKE ? OR descricao LIKE ?", (value, value)
        return "WHERE produtos.nome LIKE ? OR produtos.descricao LIKE ? OR categorias.nome LIKE ?", (value, value, value)

    @staticmethod
    def _serialize(row: sqlite3.Row) -> dict[str, Any]:
        return dict(row)

    @staticmethod
    def _exists(connection: sqlite3.Connection, resource: str, record_id: str) -> bool:
        return connection.execute(f"SELECT 1 FROM {resource} WHERE id = ?", (record_id,)).fetchone() is not None

    def _ensure_category(self, connection: sqlite3.Connection, values: dict[str, Any]) -> None:
        row = connection.execute("SELECT ativo FROM categorias WHERE id = ?", (values["categoria_id"],)).fetchone()
        if row is None:
            raise ValidationError("A categoria informada não existe.")
        if not row["ativo"]:
            raise ValidationError("Não é possível usar uma categoria inativa.")

    @staticmethod
    def _is_referenced(connection: sqlite3.Connection, resource: str, record_id: str) -> bool:
        if resource == "categorias":
            return connection.execute("SELECT 1 FROM produtos WHERE categoria_id = ? LIMIT 1", (record_id,)).fetchone() is not None
        if resource == "produtos" and connection.execute("SELECT 1 FROM pedido_itens WHERE produto_id = ? LIMIT 1", (record_id,)).fetchone() is not None:
            return True
        return connection.execute("SELECT 1 FROM registros WHERE dados_json LIKE ? LIMIT 1", (f"%{record_id}%",)).fetchone() is not None

    @staticmethod
    def _validate_document(document: str, person_type: str) -> None:
        if not document:
            return
        if not re.fullmatch(r"[\d.\-/\s]+", document):
            raise ValidationError("CPF/CNPJ possui formato inválido.")
        digits = re.sub(r"\D", "", document)
        expected = 11 if person_type == "fisica" else 14
        if len(digits) != expected:
            label = "CPF" if person_type == "fisica" else "CNPJ"
            raise ValidationError(f"{label} deve possuir {expected} dígitos.")

    @staticmethod
    def _required(data: dict[str, Any], field: str) -> str:
        value = str(data.get(field, "")).strip()
        if not value:
            raise ValidationError(f"O campo '{field}' é obrigatório.")
        return value

    @staticmethod
    def _text(data: dict[str, Any], field: str) -> str:
        return str(data.get(field, "")).strip()

    @staticmethod
    def _import_text(data: dict[str, Any], field: str) -> str:
        return str(data.get(field, "")).strip()

    @staticmethod
    def _import_price(value: Any) -> float:
        if isinstance(value, (int, float)):
            return float(value)
        text = str(value or "").strip().replace("R$", "").replace(" ", "")
        if "," in text:
            text = text.replace(".", "").replace(",", ".")
        try:
            return float(text or 0)
        except ValueError as error:
            raise ValidationError("O preço padrão é inválido.") from error

    @staticmethod
    def _import_unit(value: str) -> str:
        normalized = re.sub(r"[^a-z0-9]+", "_", value.lower().replace("²", "2").translate(str.maketrans("áàãâéêíóôõúç", "aaaaeeiooouc"))).strip("_")
        aliases = {
            "metro_linear": "metro_linear", "unidade": "unidade", "un": "unidade", "metro": "metro", "m": "metro",
            "metro_quadrado": "metro_quadrado", "m2": "metro_quadrado", "m_2": "metro_quadrado",
            "metro_quadrado_unitario": "metro_quadrado_unitario", "metro_quadrado_por_unidade": "metro_quadrado_unitario",
            "m2_unitario": "metro_quadrado_unitario", "m2_por_unidade": "metro_quadrado_unitario",
            "centimetro": "centimetro", "cm": "centimetro", "pacote": "pacote", "servico": "servico",
        }
        unit = aliases.get(normalized)
        if unit not in UNITS:
            raise ValidationError("Unidade inválida. Use unidade, metro, metro linear, metro quadrado, metro quadrado por unidade, centímetro, pacote ou serviço.")
        return unit

    @staticmethod
    def _active(data: dict[str, Any]) -> int:
        return CatalogService._boolean(data.get("ativo", True))

    @staticmethod
    def _boolean(value: Any) -> int:
        return 1 if value in (True, 1, "1", "true", "True", "sim", "on") else 0

    @staticmethod
    def _query_value(query: dict[str, list[str]], name: str, default: str = "") -> str:
        return query.get(name, [default])[0]

    @staticmethod
    def _positive_int(value: str, name: str) -> int:
        try:
            number = int(value)
        except ValueError as error:
            raise ValidationError(f"O parâmetro '{name}' deve ser um número inteiro.") from error
        if number < 1:
            raise ValidationError(f"O parâmetro '{name}' deve ser maior que zero.")
        return number

    @staticmethod
    def _resource(resource: str) -> None:
        if resource not in RESOURCES:
            raise ValidationError("Recurso de cadastro inválido.")

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

