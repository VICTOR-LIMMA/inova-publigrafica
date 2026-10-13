"""Pedidos do dia compartilham a Agenda, sem escrever ao consultar."""
import json
import sqlite3
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from urllib.error import HTTPError
from tests import test_api
from backend import payment_dates


class DashboardDeliveriesTest(unittest.TestCase):
    setUp = test_api.ApiTestCase.setUp
    tearDown = test_api.ApiTestCase.tearDown
    request = test_api.ApiTestCase.request

    def save_order(self, identifier, deadline='2026-10-13', status='Produção', created='2026-09-01'):
        payload = {'id': identifier, 'tipo': 'Pedido', 'data': created,
                   'status': status, 'prazoEntrega': deadline, 'cliente': {'nome': 'Cliente ' + identifier},
                   'items': [{'desc': 'Banner', 'qtd': 1, 'valor': 40},
                             {'desc': 'Adesivo', 'qtd': 2, 'valor': 30}], 'total': 100,
                   'valorPago': 100, 'formaPagamento': 'PIX'}
        existing = next((d for d in self.request('/api/documentos')[1] if d['id'] == identifier), None)
        if existing:
            payload = {**existing, 'prazoEntrega': deadline, 'status': status}
        return self.request('/api/documentos', 'POST', payload)[1]

    @patch('backend.delivery_schedule.local_today', return_value='2026-10-13')
    def test_delivery_date_agenda_deduplication_completed_and_read_only(self, _):
        self.save_order('old-order')
        self.save_order('future', '2026-10-14', created='2026-10-13')
        self.save_order('completed', status='Entregue')
        self.save_order('cancelled', status='Cancelado')
        self.request('/api/documentos', 'POST', {'id': 'budget', 'tipo': 'Orçamento',
                     'status': 'Aguardando aprovação', 'prazoEntrega': '2026-10-13'})
        self.request('/api/vendas-rapidas', 'POST', {'descricao': 'Xerox', 'valor_vendido': 10,
                     'valor_pago': 10, 'forma_pagamento': 'PIX', 'data_venda': '2026-10-13', 'loja': 'Loja G1'})
        def snapshot():
            with sqlite3.connect(self.server.application.settings.database_path) as c:
                return list(c.iterdump())
        before = snapshot()
        _, agenda = self.request('/api/agenda-entregas?mes=2026-10')
        _, data = self.request('/api/agenda-entregas/hoje?inicio=2000-01-01&fim=2000-01-02&status=Cancelado')
        self.assertEqual(before, snapshot())
        self.assertEqual(data['data'], '2026-10-13')
        self.assertEqual(data['quantidade'], 2)
        active = [p for p in data['pedidos'] if not p['finalizado']]
        self.assertEqual(active, [p for p in agenda['pedidos'] if p['data_entrega'] == data['data']])
        self.assertEqual(active[0]['descricao'], 'Banner, Adesivo')
        self.assertEqual(active[0]['total'], 100)
        self.assertEqual({p['id'] for p in data['pedidos']}, {'old-order', 'completed'})
        self.assertTrue(next(p for p in data['pedidos'] if p['id'] == 'completed')['finalizado'])

    @patch('backend.delivery_schedule.local_today', return_value='2026-10-13')
    def test_reschedule_status_delete_empty_and_structured_items(self, _):
        self.save_order('moving')
        self.save_order('moving', '2026-10-14')
        self.assertEqual(self.request('/api/agenda-entregas/hoje')[1]['quantidade'], 0)
        self.save_order('moving', status='Entregue')
        self.assertTrue(self.request('/api/agenda-entregas/hoje')[1]['pedidos'][0]['finalizado'])
        self.request('/api/documentos/moving', 'DELETE')
        self.assertEqual(self.request('/api/agenda-entregas/hoje')[1]['quantidade'], 0)
        _, order = self.request('/api/pedidos', 'POST', {'data_pedido': '2026-09-01',
                     'prazo_entrega': '2026-10-13', 'status': 'Produção',
                     'itens': [{'descricao': 'Faixa', 'quantidade': 2, 'unidade': 'unidade', 'valor_unitario': 30}]})
        item = self.request('/api/agenda-entregas/hoje')[1]['pedidos'][0]
        self.assertEqual((item['id'], item['origem'], item['descricao'], item['total']),
                         (order['id'], 'pedido_estruturado', 'Faixa', 60))
        self.request('/api/pedidos/' + order['id'] + '/status', 'POST', {'status': 'Entregue'})
        self.assertTrue(self.request('/api/agenda-entregas/hoje')[1]['pedidos'][0]['finalizado'])

    @patch('backend.delivery_schedule.local_today', return_value='2026-10-13')
    def test_same_permissions_as_agenda(self, _):
        self.save_order('visible')
        self.auth.create_user('Vendedor', 'seller', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('seller', 'senha-segura')
        self.assertEqual(self.request('/api/agenda-entregas/hoje')[1]['quantidade'], 1)
        self.assertEqual(len(self.request('/api/agenda-entregas?mes=2026-10')[1]['pedidos']), 1)
        self.token = ''
        for endpoint in ['/api/agenda-entregas/hoje', '/api/agenda-entregas?mes=2026-10']:
            with self.assertRaises(HTTPError) as error:
                self.request(endpoint)
            self.assertEqual(error.exception.code, 401)

    def test_store_timezone_and_day_change(self):
        for utc, expected in [('2026-10-14T02:59:59+00:00', '2026-10-13'),
                              ('2026-10-14T03:00:00+00:00', '2026-10-14')]:
            with patch('backend.payment_dates.datetime') as clock:
                clock.now.return_value = datetime.fromisoformat(utc).astimezone(payment_dates.LOCAL_ZONE)
                self.assertEqual(self.request('/api/agenda-entregas/hoje')[1]['data'], expected)
