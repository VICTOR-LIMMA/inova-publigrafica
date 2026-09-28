"""Cálculo do preço mínimo por peça vendida em metro quadrado."""

from decimal import Decimal, ROUND_HALF_UP


def square_meter_unit_price(area_m2: float, price_per_m2: float, minimum_price: float) -> float:
    calculated = (Decimal(str(area_m2)) * Decimal(str(price_per_m2))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP,
    )
    return float(max(Decimal(str(minimum_price)), calculated))
