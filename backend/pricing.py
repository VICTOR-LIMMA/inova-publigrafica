"""Cálculo do mínimo por linha de pedido vendida em metro quadrado."""

from decimal import Decimal, ROUND_HALF_UP


def square_meter_line_total(area_m2: float, quantity: float, price_per_m2: float, minimum_price: float) -> float:
    calculated = (Decimal(str(area_m2)) * Decimal(str(quantity)) * Decimal(str(price_per_m2))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP,
    )
    return float(max(Decimal(str(minimum_price)), calculated))
