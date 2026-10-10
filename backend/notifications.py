"""Resumo somente de leitura para avisos; status continuam nos pedidos oficiais."""
import json
from .database import database_connection


def order_snapshot(database_path):
    with database_connection(database_path) as connection:
        documents = connection.execute(
            "SELECT id, numero, cliente, status, atualizado_em, dados_json FROM registros WHERE categoria = 'documento'"
        ).fetchall()
        orders = connection.execute(
            "SELECT pedidos.id, pedidos.numero, pedidos.status, pedidos.atualizado_em, clientes.nome cliente "
            "FROM pedidos LEFT JOIN clientes ON clientes.id = pedidos.cliente_id"
        ).fetchall()
    result = []
    for row in documents:
        try:
            data = json.loads(row['dados_json'])
        except (ValueError, TypeError):
            continue
        if not isinstance(data, dict) or data.get('tipo') != 'Pedido':
            continue
        result.append({'key': 'documento:' + row['id'], 'source': 'documento',
                       'id': row['id'], 'number': row['numero'], 'client': row['cliente'],
                       'status': row['status'], 'updated': row['atualizado_em']})
    for row in orders:
        result.append({'key': 'pedido:' + row['id'], 'source': 'pedido',
                       'id': row['id'], 'number': row['numero'], 'client': row['cliente'],
                       'status': row['status'], 'updated': row['atualizado_em']})
    return {'dados': result}
