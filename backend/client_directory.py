"""Consulta da tela de Clientes; valores financeiros vêm do serviço de saldo."""
from decimal import Decimal, InvalidOperation
import unicodedata

from .client_credit import cents
from .database import database_connection
from .errors import ValidationError


def client_directory(catalog, credit, query):
    value = lambda key, default='': catalog._query_value(query, key, default)
    status, situation = value('cadastro', 'todos'), value('situacao', 'todos')
    sort, field = value('ordenar', 'nome_asc'), value('valor_por', 'pendencias')
    if status not in {'todos', 'ativos', 'inativos'} or situation not in {'todos', 'pendencias', 'credito', 'zerado'}:
        raise ValidationError('Filtro de clientes inválido.')
    if sort not in {'nome_asc', 'nome_desc', 'pendencia_desc', 'pendencia_asc', 'credito_desc'} or field not in {'pendencias', 'credito_disponivel', 'saldo'}:
        raise ValidationError('Ordenação ou campo de valor inválido.')
    limits = []
    for key in ('minimo', 'maximo'):
        raw = value(key).strip()
        try:
            number = Decimal(raw) if raw else None
            if number is not None and (not number.is_finite() or abs(number) > Decimal('1000000000000') or (field != 'saldo' and number < 0)):
                raise InvalidOperation
            limits.append(number * 100 if number is not None else None)
        except (InvalidOperation, ValueError):
            raise ValidationError('Informe limites válidos; apenas o saldo aceita valores negativos.')
    low, high = limits
    if low is not None and high is not None and low > high:
        raise ValidationError('O valor mínimo não pode ser maior que o máximo.')
    page = catalog._positive_int(value('pagina', '1'), 'pagina')
    size = catalog._positive_int(value('por_pagina', '25'), 'por_pagina')
    if size not in {10, 25, 50}:
        raise ValidationError('Escolha 10, 25 ou 50 clientes por página.')
    where, params = catalog._search_clause('clientes', value('busca').strip())
    with database_connection(catalog.database_path) as connection:
        rows = [dict(r) for r in connection.execute(catalog._list_sql('clientes', where), params)]
    rows = [r for r in rows if status == 'todos' or bool(r['ativo']) == (status == 'ativos')]
    balances = credit.summaries([r['id'] for r in rows])
    filtered = []
    for row in rows:
        b = balances[row['id']]
        amounts = {k: cents(v) for k, v in b.items()}
        if situation == 'pendencias' and amounts['pendencias'] <= 0: continue
        if situation == 'credito' and amounts['credito_disponivel'] <= 0: continue
        if situation == 'zerado' and amounts['saldo'] != 0: continue
        if low is not None and amounts[field] < low: continue
        if high is not None and amounts[field] > high: continue
        row['saldo_cliente'] = b
        filtered.append(row)
    # Estabilidade mesmo em nomes idênticos e valores financeiros empatados.
    name = lambda r: ''.join(c for c in unicodedata.normalize('NFD', r['nome'].casefold()) if not unicodedata.combining(c))
    filtered.sort(key=lambda r: (name(r), r['id']))
    if sort == 'nome_desc': filtered.sort(key=name, reverse=True)
    elif sort != 'nome_asc':
        key = 'credito_disponivel' if sort == 'credito_desc' else 'pendencias'
        filtered.sort(key=lambda r: cents(r['saldo_cliente'][key]), reverse=sort.endswith('desc'))
    total = len(filtered)
    pages = max(1, (total + size - 1) // size)
    page = min(page, pages)
    summary = {'clientes': total, **{k: sum(cents(r['saldo_cliente'][k]) for r in filtered) / 100 for k in ('pendencias', 'credito_disponivel')}}
    return {'dados': filtered[(page-1)*size:page*size], 'pagina': page, 'por_pagina': size, 'total': total, 'total_paginas': pages, 'resumo': summary}
