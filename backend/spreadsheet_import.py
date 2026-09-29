"""Leitura limitada de linhas de produtos em planilhas Excel .xlsx."""

from __future__ import annotations

import base64
import binascii
import io
import posixpath
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

from .errors import ValidationError


EXCEL_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
DOC_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024

HEADER_ALIASES = {
    "nome": "nome", "produto": "nome", "produto_servico": "nome", "produto_ou_servico": "nome",
    "categoria": "categoria", "categoria_nome": "categoria",
    "descricao": "descricao", "detalhes": "descricao",
    "unidade": "unidade_venda", "unidade_venda": "unidade_venda", "unidade_de_venda": "unidade_venda",
    "preco_padrao": "preco_padrao", "preco": "preco_padrao", "valor": "preco_padrao",
    "valor_padrao": "preco_padrao", "preco_minimo": "preco_minimo", "valor_minimo": "preco_minimo",
    "permite_medida": "permite_medida", "permite_informar_medidas": "permite_medida",
    "medidas": "permite_medida", "ativo": "ativo", "cadastro_ativo": "ativo",
}


def _header(value: str) -> str:
    plain = unicodedata.normalize("NFD", value)
    plain = "".join(character for character in plain if not unicodedata.combining(character))
    return re.sub(r"[^a-z0-9]+", "_", plain.lower()).strip("_")


def _xml(archive: zipfile.ZipFile, name: str) -> ET.Element:
    info = archive.getinfo(name)
    if info.file_size > MAX_UNCOMPRESSED_BYTES:
        raise ValidationError("A planilha Excel excede o tamanho permitido para leitura.")
    return ET.fromstring(archive.read(info))


def _cell(cell: ET.Element, strings: list[str]) -> str:
    kind = cell.get("t")
    if kind == "inlineStr":
        return "".join(node.text or "" for node in cell.findall(f".//{{{EXCEL_NS}}}is/{{{EXCEL_NS}}}t"))
    value = cell.findtext(f"{{{EXCEL_NS}}}v", default="")
    if kind == "s":
        try:
            return strings[int(value)]
        except (ValueError, IndexError) as error:
            raise ValidationError("O arquivo Excel possui textos inválidos.") from error
    return value


def _column(reference: str) -> int:
    letters = re.match(r"[A-Z]+", reference.upper())
    if not letters:
        raise ValidationError("O arquivo Excel possui células inválidas.")
    index = 0
    for letter in letters.group():
        index = index * 26 + ord(letter) - ord("A") + 1
    return index - 1


def products_from_xlsx(encoded: Any) -> list[dict[str, str | int]]:
    if not isinstance(encoded, str) or len(encoded) > 4 * MAX_FILE_BYTES:
        raise ValidationError("Envie um arquivo Excel .xlsx de até 2 MB.")
    try:
        content = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValidationError("O arquivo Excel enviado é inválido.") from error
    if len(content) > MAX_FILE_BYTES:
        raise ValidationError("Use uma planilha de até 2 MB por importação.")

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            entries = archive.infolist()
            if len(entries) > 1000 or sum(item.file_size for item in entries) > MAX_UNCOMPRESSED_BYTES:
                raise ValidationError("A planilha Excel excede o tamanho permitido para leitura.")
            workbook = _xml(archive, "xl/workbook.xml")
            relationships = _xml(archive, "xl/_rels/workbook.xml.rels")
            sheets = workbook.findall(f"{{{EXCEL_NS}}}sheets/{{{EXCEL_NS}}}sheet")
            sheet = next((item for item in sheets if _header(item.get("name", "")) == "produtos"), None)
            if sheet is None and sheets:
                sheet = sheets[0]
            if sheet is None:
                raise ValidationError("A planilha Excel não possui uma aba de produtos.")
            relationship_id = sheet.get(f"{{{DOC_REL_NS}}}id")
            relation = next((item for item in relationships.findall(f"{{{PKG_REL_NS}}}Relationship")
                             if item.get("Id") == relationship_id), None)
            if relation is None:
                raise ValidationError("Não foi possível encontrar a aba Produtos na planilha.")
            target = relation.get("Target", "")
            sheet_path = posixpath.normpath(target.lstrip("/") if target.startswith("/")
                                            else posixpath.join("xl", target))
            if not sheet_path.startswith("xl/worksheets/"):
                raise ValidationError("A aba Produtos da planilha é inválida.")
            strings: list[str] = []
            if "xl/sharedStrings.xml" in archive.namelist():
                shared = _xml(archive, "xl/sharedStrings.xml")
                strings = ["".join(node.text or "" for node in item.findall(f".//{{{EXCEL_NS}}}t"))
                           for item in shared.findall(f"{{{EXCEL_NS}}}si")]
            worksheet = _xml(archive, sheet_path)
            rows = worksheet.findall(f"{{{EXCEL_NS}}}sheetData/{{{EXCEL_NS}}}row")
            if not rows:
                raise ValidationError("A planilha não possui produtos para importar. Preencha a aba Produtos a partir da linha 2.")
            header_cells = {_column(cell.get("r", "")): _cell(cell, strings)
                            for cell in rows[0].findall(f"{{{EXCEL_NS}}}c")}
            if rows[0].get("r") != "1":
                raise ValidationError("A primeira linha da aba Produtos precisa conter os cabeçalhos.")
            columns = {index: HEADER_ALIASES.get(_header(label)) for index, label in header_cells.items()}
            if not {"nome", "categoria"}.issubset(set(columns.values())):
                raise ValidationError("A aba Produtos precisa ter as colunas Nome e Categoria na primeira linha.")
            products: list[dict[str, str | int]] = []
            for row in rows[1:]:
                cells = {_column(cell.get("r", "")): _cell(cell, strings)
                         for cell in row.findall(f"{{{EXCEL_NS}}}c")}
                if not any(str(value).strip() for value in cells.values()):
                    continue
                product: dict[str, str | int] = {field: str(cells.get(index, ""))
                                                 for index, field in columns.items() if field}
                product["_linha_planilha"] = int(row.get("r", "2"))
                products.append(product)
                if len(products) > 500:
                    raise ValidationError("Importe no máximo 500 produtos por vez.")
            if not products:
                raise ValidationError("A planilha não possui produtos para importar. Preencha a aba Produtos a partir da linha 2.")
            return products
    except ValidationError:
        raise
    except (zipfile.BadZipFile, KeyError, ET.ParseError, ValueError) as error:
        raise ValidationError("Não foi possível ler a planilha .xlsx. Confira se o arquivo é um Excel válido.") from error
