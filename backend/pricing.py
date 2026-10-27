"""Cálculo do mínimo por linha de pedido vendida em metro quadrado."""

from decimal import Decimal, ROUND_HALF_UP


def square_meter_line_total(area_m2: float, quantity: float, price_per_m2: float, minimum_price: float) -> float:
    calculated = (Decimal(str(area_m2)) * Decimal(str(quantity)) * Decimal(str(price_per_m2))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP,
    )
    return float(max(Decimal(str(minimum_price)), calculated))


def square_meter_unit_line_total(area_m2: float, quantity: float, price_per_m2: float, minimum_price: float) -> tuple[float, float]:
    """Aplica o mínimo à peça antes da quantidade; arredonda uma peça em centavos."""
    calculated = (Decimal(str(area_m2)) * Decimal(str(price_per_m2))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP,
    )
    unit = max(Decimal(str(minimum_price)), calculated).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return float(unit), float((unit * Decimal(str(quantity))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))



def linear_meter_line_total(length_cm, quantity, price_per_meter):
    """Largura é informação da faixa; quantidade entra uma única vez."""
    return float((Decimal(str(length_cm)) / Decimal("100") * Decimal(str(quantity))
                  * Decimal(str(price_per_meter))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def linear_snapshot(connection, product_id, old_item=None, old_width_key="largura_faixa_cm"):
    from .errors import ValidationError
    if old_item and old_item.get("unidade") == "metro_linear" and old_item.get("produto_id") == product_id:
        return old_item[old_width_key]
    product = connection.execute("SELECT unidade_venda, largura_faixa_cm FROM produtos WHERE id=?", (product_id,)).fetchone()
    if not product or product["unidade_venda"] != "metro_linear":
        raise ValidationError("Selecione um produto cadastrado como Metro linear.")
    return product["largura_faixa_cm"]
