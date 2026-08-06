"""Exceções conhecidas da aplicação."""


class ValidationError(ValueError):
    """Dados recebidos não atendem ao contrato mínimo da API."""
