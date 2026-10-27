from __future__ import annotations

import json
import base64
import io
import sqlite3
import tempfile
import threading
import unittest
from uuid import uuid4
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile, ZIP_DEFLATED

from backend.app import Application
from backend.config import Settings
from backend.database import initialize
from backend.auth import AuthService
from backend.payment_dates import payment_date


class ApiTestCase(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        root = Path(self.temp_dir.name)
        settings = Settings(
            base_dir=root,
            database_path=root / "teste.db",
            static_dir=Path(__file__).resolve().parent.parent,
            host="127.0.0.1",
            port=0,
            max_request_bytes=1024 * 1024,
        )
        self.server = Application(settings).create_server()
        self.auth = AuthService(settings.database_path)
        self.auth.create_user('Administrador','admin','senha-segura','administrador')
        self.token, _ = self.auth.login('admin','senha-segura')
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        host, port = self.server.server_address
        self.base_url = f"http://{host}:{port}"

    def tearDown(self):
        self.server.shutdown()
        self.thread.join(timeout=2)
        self.server.server_close()
        self.temp_dir.cleanup()

    def request(self, path, method="GET", payload=None):
        # Casos legados de teste montam um produto temporário no SQLite isolado.
        # Casos do checkout atual fornecem `itens` explicitamente.
        if path == '/api/vendas-rapidas' and method == 'POST' and isinstance(payload, dict) and 'itens' not in payload and payload.get('valor_vendido'):
            product_id = str(uuid4())
            with sqlite3.connect(self.server.application.settings.database_path) as connection:
                connection.execute("INSERT OR IGNORE INTO categorias (id,nome) VALUES ('quick-test-cat','Gráfica Rápida')")
                connection.execute("INSERT INTO produtos (id,categoria_id,nome,unidade_venda,preco_padrao) VALUES (?,?,?,?,?)",
                                   (product_id, 'quick-test-cat', payload.get('descricao') or 'Produto de teste', 'unidade', payload['valor_vendido']))
            payload = {**payload, 'itens': [{'produto_id': product_id, 'quantidade': 1}]}
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        request = Request(
            f"{self.base_url}{path}",
            data=body,
            method=method,
            headers={"Content-Type": "application/json", "Cookie": f"publigraf_session={self.token}"},
        )
        with urlopen(request, timeout=2) as response:
            return response.status, json.loads(response.read().decode("utf-8"))

    def legacy_quick_sale(self, payload):
        """Monta no banco isolado uma venda parcial anterior à regra de quitação integral."""
        value = float(payload['valor_vendido'])
        paid = float(payload.get('valor_pago', 0))
        legacy_method = payload.get('forma_pagamento') or 'PIX'
        _, sale = self.request('/api/vendas-rapidas', 'POST', {
            **payload, 'valor_pago': value,
            'forma_pagamento': legacy_method if legacy_method in ('PIX', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito') else 'PIX',
        })
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE vendas_rapidas SET valor_pago=? WHERE id=?', (paid, sale['id']))
            if payload.get('data_venda'):
                connection.execute('UPDATE vendas_rapidas SET data_venda=? WHERE id=?', (payload['data_venda'], sale['id']))
            if paid:
                connection.execute('UPDATE vendas_rapidas_pagamentos SET valor=? WHERE venda_rapida_id=?',
                                   (paid, sale['id']))
                connection.execute('UPDATE vendas_rapidas_pagamentos SET forma_pagamento=? WHERE venda_rapida_id=?',
                                   (legacy_method, sale['id']))
            else:
                connection.execute('DELETE FROM vendas_rapidas_pagamentos WHERE venda_rapida_id=?', (sale['id'],))
        return {**sale, 'data_venda': payload.get('data_venda', sale['data_venda']),
                'valor_pago': paid, 'saldo': round(value - paid, 2)}

    def document(self, record_id="teste-documento"):
        return {
            "id": record_id,
            "numero": "000001",
            "clienteNome": "Cliente de teste",
            "status": "Rascunho",
            "itens": [],
        }

    def os(self, record_id="teste-os"):
        return {
            "id": record_id,
            "numero": "000001",
            "cliente": "Cliente de teste",
            "status": "Aguardando aprovação",
        }

    def test_health(self):
        status, body = self.request("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"status": "ok", "database": "sqlite", "database_url": "ausente"})

    def test_tela_principal_disponivel(self):
        with urlopen(f"{self.base_url}/orcamento-publigraf.html", timeout=2) as response:
            page = response.read().decode("utf-8")
        self.assertEqual(response.status, 200)
        self.assertIn("Inova Digital", page)

    def test_sequencias_nao_repetem_numeros(self):
        def request_number():
            _, body = self.request("/api/sequencias/orcamento/proximo", "POST", {})
            return body["numero"]

        with ThreadPoolExecutor(max_workers=8) as executor:
            numbers = list(executor.map(lambda _: request_number(), range(16)))

        self.assertEqual(len(numbers), len(set(numbers)))
        self.assertEqual(sorted(numbers), [f"{number:06d}" for number in range(1, 17)])
        _, order = self.request("/api/sequencias/pedido/proximo", "POST", {})
        _, service_order = self.request("/api/sequencias/os/proximo", "POST", {})
        self.assertEqual(order["numero"], "000001")
        self.assertEqual(service_order["numero"], "000001")

    def test_listar_documentos(self):
        status, body = self.request("/api/documentos")
        self.assertEqual(status, 200)
        self.assertEqual(body, [])

    def test_salvar_documento(self):
        status, body = self.request("/api/documentos", "POST", self.document())
        self.assertEqual(status, 200)
        self.assertEqual(body["id"], "teste-documento")
        _, documents = self.request("/api/documentos")
        self.assertEqual(len(documents), 1)
        self.assertEqual(documents[0]["numero"], "000001")

    def test_orcamento_recusado_exige_motivo_e_o_guarda_no_historico(self):
        budget = {
            'id': 'orcamento-recusado', 'tipo': 'Orçamento', 'status': 'Recusado',
            'cliente': {'nome': 'Cliente de teste'}, 'items': [], 'total': 120,
            'valorPago': 0, 'prazoEntrega': '',
        }
        for reason in (None, 'Motivo inventado'):
            invalid = dict(budget, motivoRecusa=reason)
            with self.assertRaises(HTTPError) as error:
                self.request('/api/documentos', 'POST', invalid)
            self.assertEqual(error.exception.code, 400)

        budget['motivoRecusa'] = 'Demora da resposta INOVA'
        _, saved = self.request('/api/documentos', 'POST', budget)
        self.assertEqual(saved['motivoRecusa'], 'Demora da resposta INOVA')
        _, history = self.request('/api/documentos')
        self.assertEqual(history[0]['motivoRecusa'], 'Demora da resposta INOVA')

        self.auth.create_user('Atendente', 'atendente.recusa', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('atendente.recusa', 'senha-segura')
        changed = dict(saved, status='Recusado', motivoRecusa='Prazo')
        _, saved = self.request('/api/documentos', 'POST', changed)
        self.assertEqual(saved['motivoRecusa'], 'Prazo')
        _, saved = self.request('/api/documentos', 'POST', dict(saved, total=1))
        self.assertEqual(saved['total'], 1)

        _, approved = self.request('/api/documentos', 'POST', dict(saved, status='Aprovado'))
        self.assertNotIn('motivoRecusa', approved)
        _, history = self.request('/api/documentos')
        self.assertEqual(history[0]['status'], 'Aprovado')
        self.assertNotIn('motivoRecusa', history[0])

    def test_atendentes_podem_editar_orcamento_de_outro_usuario(self):
        first_id = self.auth.create_user('Isaac', 'isaac.orcamento', 'senha-segura', 'vendedor')
        self.auth.create_user('Jefferson', 'jefferson.orcamento', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('isaac.orcamento', 'senha-segura')
        budget = self.document('orcamento-em-andamento')
        budget.pop('numero')
        budget.update({
            'tipo': 'Orçamento', 'status': 'Aguardando aprovação',
            'cliente': {'nome': 'Cliente original'},
            'items': [{'desc': 'Banner', 'qtd': 1, 'valor': 30}],
            'subtotal': 30, 'total': 30,
        })
        _, original = self.request('/api/documentos', 'POST', budget)
        self.assertEqual(original['criadoPor']['id'], first_id)

        self.token, _ = self.auth.login('jefferson.orcamento', 'senha-segura')
        revised = dict(original, cliente={'nome': 'Cliente atualizado', 'vendedor': 'Jefferson'},
                       items=[*original['items'], {'desc': 'Adesivo', 'qtd': 2, 'valor': 10}],
                       subtotal=50, total=45, descReais=5)
        _, saved = self.request('/api/documentos', 'POST', revised)
        self.assertEqual((saved['id'], saved['number'], saved['total'], len(saved['items'])),
                         (original['id'], original['number'], 45, 2))
        self.assertEqual(saved['cliente'], {'nome': 'Cliente atualizado', 'vendedor': 'Isaac'})
        self.assertEqual(saved['criadoPor'], original['criadoPor'])
        _, documents = self.request('/api/documentos')
        self.assertEqual(len(documents), 1)
        self.assertEqual(documents[0]['items'][1]['desc'], 'Adesivo')
        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos', 'POST', {**saved, 'number': '000123'})
        self.assertEqual(error.exception.code, 400)

    def test_numero_do_pedido_e_criado_somente_quando_salva(self):
        deadline = (date.today() + timedelta(days=2)).isoformat()
        payload = self.document("pedido-sem-numero")
        payload.pop("numero")
        payload.update({"tipo": "Pedido", "prazoEntrega": deadline, "status": "Enviar para produção"})
        with sqlite3.connect(self.auth.path) as connection:
            self.assertEqual(connection.execute("SELECT proximo_numero FROM sequencias WHERE tipo='pedido'").fetchone()[0], 1)

        invalid = dict(payload, id="pedido-sem-prazo", prazoEntrega="")
        with self.assertRaises(HTTPError) as error:
            self.request("/api/documentos", "POST", invalid)
        self.assertEqual(error.exception.code, 400)
        with sqlite3.connect(self.auth.path) as connection:
            self.assertEqual(connection.execute("SELECT proximo_numero FROM sequencias WHERE tipo='pedido'").fetchone()[0], 1)

        _, first = self.request("/api/documentos", "POST", payload)
        self.assertEqual(first["number"], "000001")
        self.assertEqual(first["id"], "pedido-sem-numero")
        _, second = self.request("/api/documentos", "POST", dict(payload, id="outro-pedido", number=None))
        self.assertEqual(second["number"], "000002")
        _, edited = self.request("/api/documentos", "POST", dict(first, status="Produção"))
        self.assertEqual(edited["number"], "000001")
        _, documents = self.request("/api/documentos")
        self.assertEqual(len(documents), 2)

    def test_salvar_sem_numero_reserva_sequencias_independentes(self):
        budget = self.document("orcamento-automatico")
        budget.pop("numero")
        budget["tipo"] = "Orçamento"
        _, saved_budget = self.request("/api/documentos", "POST", budget)
        self.assertEqual(saved_budget["number"], "000001")
        order = dict(budget, id="pedido-automatico", tipo="Pedido", prazoEntrega=date.today().isoformat())
        _, saved_order = self.request("/api/documentos", "POST", order)
        self.assertEqual(saved_order["number"], "000001")
        with self.assertRaises(HTTPError) as error:
            self.request("/api/documentos", "POST", dict(saved_order, number=None))
        self.assertEqual(error.exception.code, 400)

    def test_pedidos_sem_numero_em_paralelo_nao_repetem_numero(self):
        deadline = date.today().isoformat()

        def save_order(index):
            payload = {"id": f"pedido-paralelo-{index}", "tipo": "Pedido", "prazoEntrega": deadline}
            return self.request("/api/documentos", "POST", payload)[1]["number"]

        with ThreadPoolExecutor(max_workers=6) as executor:
            numbers = list(executor.map(save_order, range(12)))
        self.assertEqual(sorted(numbers), [f"{number:06d}" for number in range(1, 13)])

    def test_pedido_principal_exige_prazo_e_aparece_na_agenda(self):
        payload = self.document("pedido-com-entrega")
        deadline = date.today() + timedelta(days=2)
        payload.update({
            "tipo": "Pedido", "status": "Arte-Final", "data": date.today().isoformat(),
            "prazoEntrega": deadline.isoformat(), "total": 75,
            "cliente": {"nome": "Cliente da agenda"},
            "items": [{"desc": "Caneca personalizada", "qtd": 1, "valor": 75}],
        })
        status, saved = self.request("/api/documentos", "POST", payload)
        self.assertEqual(status, 200)
        self.assertEqual(saved["prazoEntrega"], deadline.isoformat())

        _, agenda = self.request(f"/api/agenda-entregas?mes={deadline.strftime('%Y-%m')}")
        self.assertTrue(any(item["id"] == "pedido-com-entrega" for item in agenda["pedidos"]))

        collected = self.document("pedido-ja-retirado")
        collected.update({
            "numero": "000003", "tipo": "Pedido", "status": "Entregue", "data": date.today().isoformat(),
            "prazoEntrega": deadline.isoformat(), "cliente": {"nome": "Cliente que retirou"},
        })
        self.request("/api/documentos", "POST", collected)
        _, agenda_after_collection = self.request(f"/api/agenda-entregas?mes={deadline.strftime('%Y-%m')}")
        self.assertFalse(any(item["id"] == "pedido-ja-retirado" for item in agenda_after_collection["pedidos"]))

        missing_deadline = self.document("pedido-sem-entrega")
        missing_deadline.update({"tipo": "Pedido", "status": "Arte-Final"})
        with self.assertRaises(HTTPError) as error:
            self.request("/api/documentos", "POST", missing_deadline)
        self.assertEqual(error.exception.code, 400)

        overdue = self.document("pedido-atrasado")
        overdue.update({
            "numero": "000002", "tipo": "Pedido", "status": "Arte-Final",
            "data": date.today().isoformat(), "prazoEntrega": (date.today() - timedelta(days=1)).isoformat(),
        })
        self.request("/api/documentos", "POST", overdue)
        _, dashboard = self.request(f"/api/dashboard?inicio={date.today().isoformat()}&fim={date.today().isoformat()}")
        self.assertEqual(dashboard["atrasados"], 1)

    def test_salvar_e_listar_ordens_de_servico(self):
        status, body = self.request("/api/os", "POST", self.os())
        self.assertEqual(status, 200)
        self.assertEqual(body["id"], "teste-os")
        _, records = self.request("/api/os")
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["cliente"], "Cliente de teste")

    def test_excluir_registro_de_teste(self):
        self.request("/api/documentos", "POST", self.document("teste-remocao"))
        status, body = self.request("/api/documentos/teste-remocao", "DELETE")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"ok": True})
        _, documents = self.request("/api/documentos")
        self.assertEqual(documents, [])

    def test_exclusao_de_pedido_remove_dashboard_e_agenda(self):
        """Excluir um pedido não pode deixá-lo em nenhuma consulta operacional."""
        deadline = date.today() + timedelta(days=1)
        pedido = self.document("pedido-para-excluir")
        pedido.update({
            "tipo": "Pedido", "status": "Arte-Final", "data": date.today().isoformat(),
            "prazoEntrega": deadline.isoformat(), "total": 100, "valorPago": 40,
            "formaPagamento": "PIX", "cliente": {"nome": "Cliente de exclusão"},
            "items": [{"desc": "Banner", "qtd": 1, "valor": 100}],
        })
        self.request("/api/documentos", "POST", pedido)

        _, antes = self.request(f"/api/dashboard?inicio={date.today().isoformat()}&fim={date.today().isoformat()}")
        self.assertEqual(antes["pedidos_inova"], 1)
        self.assertEqual(antes["vendas_mes"], 100.0)
        self.assertEqual(antes["saldo_a_receber"], 60.0)
        _, agenda_antes = self.request(f"/api/agenda-entregas?mes={deadline.strftime('%Y-%m')}")
        self.assertTrue(any(item["id"] == "pedido-para-excluir" for item in agenda_antes["pedidos"]))

        self.request("/api/documentos/pedido-para-excluir", "DELETE")

        _, depois = self.request(f"/api/dashboard?inicio={date.today().isoformat()}&fim={date.today().isoformat()}")
        self.assertEqual(depois["pedidos_inova"], 0)
        self.assertEqual(depois["vendas_mes"], 0.0)
        self.assertEqual(depois["saldo_a_receber"], 0.0)
        _, agenda_depois = self.request(f"/api/agenda-entregas?mes={deadline.strftime('%Y-%m')}")
        self.assertFalse(any(item["id"] == "pedido-para-excluir" for item in agenda_depois["pedidos"]))

    def test_exclusao_nao_reutiliza_numero(self):
        _, first = self.request("/api/sequencias/orcamento/proximo", "POST", {})
        document = self.document("teste-sequencia")
        document["numero"] = first["numero"]
        self.request("/api/documentos", "POST", document)
        self.request("/api/documentos/teste-sequencia", "DELETE")
        _, second = self.request("/api/sequencias/orcamento/proximo", "POST", {})
        self.assertEqual(first["numero"], "000001")
        self.assertEqual(second["numero"], "000002")

    def test_edicao_nao_permite_alterar_numero(self):
        self.request("/api/documentos", "POST", self.document("teste-edicao"))
        altered = self.document("teste-edicao")
        altered["numero"] = "000002"
        with self.assertRaises(HTTPError) as error:
            self.request("/api/documentos", "POST", altered)
        self.assertEqual(error.exception.code, 400)

    def test_crud_busca_e_inativacao_de_clientes(self):
        client = {
            "nome": "Maria da Silva", "nome_fantasia": "Maria Artes", "tipo": "fisica",
            "documento": "123.456.789-01", "telefone": "71999990000", "whatsapp": "71999990000",
            "email": "maria@example.com", "cidade": "Camaçari", "estado": "BA", "ativo": True,
        }
        status, created = self.request("/api/clientes", "POST", client)
        self.assertEqual(status, 201)
        client["nome"] = "Maria da Silva Atualizada"
        _, updated = self.request(f"/api/clientes/{created['id']}", "PUT", client)
        self.assertEqual(updated["nome"], "Maria da Silva Atualizada")
        _, listing = self.request("/api/clientes?busca=7199999&pagina=1&por_pagina=10")
        self.assertEqual(listing["total"], 1)

        connection = sqlite3.connect(self.server.application.settings.database_path)
        connection.execute(
            "INSERT INTO registros VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("registro-cliente", "documento", "000001", "", "", "", json.dumps({"cliente_id": created["id"]})),
        )
        connection.commit()
        connection.close()
        _, result = self.request(f"/api/clientes/{created['id']}", "DELETE")
        self.assertEqual(result["acao"], "inativado")
        _, inactive = self.request(f"/api/clientes/{created['id']}")
        self.assertEqual(inactive["ativo"], 0)

    def test_crud_produtos_validacao_e_relacionamento(self):
        _, category = self.request("/api/categorias", "POST", {"nome": "Impressão", "descricao": "Materiais impressos"})
        product = {
            "categoria_id": category["id"], "nome": "Banner", "descricao": "Banner em lona",
            "unidade_venda": "metro_quadrado", "preco_padrao": 55.5, "preco_minimo": 45,
            "permite_medida": True, "ativo": True,
        }
        status, created = self.request("/api/produtos", "POST", product)
        self.assertEqual(status, 201)
        self.assertEqual(created["preco_minimo"], 45)
        product["preco_padrao"] = 60
        product["preco_minimo"] = 70
        _, updated = self.request(f"/api/produtos/{created['id']}", "PUT", product)
        self.assertEqual(updated["preco_padrao"], 60.0)
        self.assertEqual(updated["preco_minimo"], 70.0)
        _, listing = self.request("/api/produtos?busca=lona&pagina=1&por_pagina=5")
        self.assertEqual(listing["dados"][0]["categoria_nome"], "Impressão")

        invalid = {"nome": "Inválido", "tipo": "juridica", "documento": "123"}
        with self.assertRaises(HTTPError) as error:
            self.request("/api/clientes", "POST", invalid)
        self.assertEqual(error.exception.code, 400)

        connection = sqlite3.connect(self.server.application.settings.database_path)
        connection.execute(
            "INSERT INTO registros VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("registro-produto", "documento", "000002", "", "", "", json.dumps({"produto_id": created["id"]})),
        )
        connection.commit()
        connection.close()
        _, result = self.request(f"/api/produtos/{created['id']}", "DELETE")
        self.assertEqual(result["acao"], "inativado")
        _, inactive = self.request(f"/api/produtos/{created['id']}")
        self.assertEqual(inactive["ativo"], 0)

    def test_importacao_de_produtos_cria_categoria_e_ignora_repetidos(self):
        payload = {"linhas": [
            {"nome": "Lona 440g", "categoria": "Lonas", "unidade_venda": "metro quadrado", "preco_padrao": "45,50", "preco_minimo": "60,00", "permite_medida": "sim", "ativo": "sim"},
            {"nome": "Lona 440g", "categoria": "Lonas", "unidade_venda": "metro quadrado", "preco_padrao": "45,50", "preco_minimo": "60,00"},
            {"nome": "", "categoria": "Lonas", "unidade_venda": "unidade", "preco_padrao": "10"},
        ]}
        status, report = self.request("/api/produtos/importar", "POST", payload)
        self.assertEqual(status, 200)
        self.assertEqual(report["importados"], 1)
        self.assertEqual(report["ignorados"], 1)
        self.assertEqual(report["erros"][0]["linha"], 4)
        _, products = self.request("/api/produtos?busca=Lona&pagina=1&por_pagina=10")
        self.assertEqual(products["total"], 1)
        self.assertEqual(products["dados"][0]["categoria_nome"], "Lonas")
        self.assertEqual(products["dados"][0]["preco_padrao"], 45.5)
        self.assertEqual(products["dados"][0]["preco_minimo"], 60)

    def test_importacao_excel_com_aba_produtos_e_preco_fixo(self):
        def text_cell(reference, value):
            return f'<c r="{reference}" t="inlineStr"><is><t>{value}</t></is></c>'

        data = io.BytesIO()
        with ZipFile(data, 'w', ZIP_DEFLATED) as archive:
            archive.writestr('xl/workbook.xml',
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                '<sheets><sheet name="Instruções" sheetId="1" r:id="rId1"/>'
                '<sheet name="Produtos" sheetId="2" r:id="rId2"/></sheets></workbook>')
            archive.writestr('xl/_rels/workbook.xml.rels',
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'
                '<Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>')
            archive.writestr('xl/worksheets/sheet2.xml',
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                '<row r="1">' + ''.join(text_cell(f'{column}1', value) for column, value in zip(
                    'ABCDEFG', ['Nome', 'Categoria', 'Descrição', 'Unidade', 'Preço padrão', 'Permite medida', 'Ativo'])) + '</row>'
                '<row r="2">' + text_cell('A2', 'Xerox') + text_cell('B2', 'Papelaria') + '</row>'
                '<row r="4">' + text_cell('A4', 'Cartão de visita') + text_cell('B4', 'Papelaria')
                + text_cell('E4', '12,50') + '</row>'
                '<row r="5">' + text_cell('A5', 'Banner') + text_cell('B5', 'Visual')
                + text_cell('D5', 'metro quadrado') + '</row></sheetData></worksheet>')
        encoded = base64.b64encode(data.getvalue()).decode('ascii')
        status, report = self.request('/api/produtos/importar', 'POST', {'arquivo_xlsx_base64': encoded})
        self.assertEqual(status, 200)
        self.assertEqual((report['importados'], report['ignorados']), (2, 0))
        self.assertEqual(report['erros'][0]['linha'], 5)
        _, listing = self.request('/api/produtos?por_pagina=10')
        products = {item['nome']: item for item in listing['dados']}
        self.assertEqual((products['Xerox']['preco_padrao'], products['Xerox']['unidade_venda'],
                          products['Xerox']['preco_minimo'], products['Xerox']['ativo']), (0, 'unidade', 0, 1))
        self.assertEqual(products['Cartão de visita']['preco_padrao'], 12.5)

    def test_pedidos_calculo_edicao_cancelamento_duplicacao_e_filtros(self):
        payload = {"loja_id":"loja-g1","vendedor_id":"vendedor-1","data_pedido":"2026-08-03","status":"Aprovado","desconto_valor":10,"desconto_percentual":10,"valor_pago":50,"forma_pagamento":"PIX","itens":[{"descricao":"Banner","quantidade":2,"unidade":"metro_quadrado","largura":2,"altura":1.5,"valor_unitario":100}]}
        status, created = self.request("/api/pedidos", "POST", payload)
        self.assertEqual(status, 201); self.assertEqual(created["numero"], "000001")
        self.assertEqual(created["itens"][0]["area"], 3.0); self.assertEqual(created["subtotal"], 600.0); self.assertEqual(created["total"], 530.0); self.assertEqual(created["saldo"], 480.0)
        payload["valor_pago"] = 530
        _, edited = self.request(f"/api/pedidos/{created['id']}", "PUT", payload)
        self.assertEqual(edited["numero"], "000001"); self.assertEqual(edited["saldo"], 0.0)
        _, filtered = self.request("/api/pedidos?busca=loja-g1&status=Aprovado&pagina=1&por_pagina=10")
        self.assertEqual(filtered["total"], 1)
        status, copied = self.request(f"/api/pedidos/{created['id']}/duplicar", "POST", {})
        self.assertEqual(status, 201); self.assertEqual(copied["numero"], "000002")
        _, cancelled = self.request(f"/api/pedidos/{created['id']}/cancelar", "POST", {"motivo_cancelamento":"Cliente desistiu"})
        self.assertEqual(cancelled["status"], "Cancelado"); self.assertTrue(cancelled["cancelado_em"])

    def test_pedido_por_metro_quadrado_aplica_minimo_ao_total_da_quantidade(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Banners'})
        _, product = self.request('/api/produtos', 'POST', {
            'categoria_id': category['id'], 'nome': 'Banner em lona',
            'unidade_venda': 'metro_quadrado', 'preco_padrao': 100, 'preco_minimo': 70,
            'permite_medida': True,
        })
        _, second_product = self.request('/api/produtos', 'POST', {
            'categoria_id': category['id'], 'nome': 'Adesivo',
            'unidade_venda': 'metro_quadrado', 'preco_padrao': 100, 'preco_minimo': 45,
        })
        _, order = self.request('/api/pedidos', 'POST', {'itens': [
            {'produto_id': product['id'], 'descricao': product['nome'], 'quantidade': 3,
             'unidade': 'metro_quadrado', 'largura': 50, 'altura': 70,
             'medida_unidade': 'cm', 'valor_unitario': 100, 'preco_minimo': 1},
            {'produto_id': second_product['id'], 'descricao': second_product['nome'], 'quantidade': 1,
             'unidade': 'metro_quadrado', 'largura': 50, 'altura': 70,
             'medida_unidade': 'cm', 'valor_unitario': 100},
            {'descricao': 'Placa', 'quantidade': 1, 'unidade': 'metro_quadrado',
             'largura': 80, 'altura': 80, 'medida_unidade': 'cm', 'valor_unitario': 100},
        ]})
        self.assertEqual(order['itens'][0]['area'], 0.35)
        self.assertEqual((order['itens'][0]['largura'], order['itens'][0]['altura']), (0.5, 0.7))
        self.assertEqual([item['valor_total'] for item in order['itens']], [105, 45, 64])
        self.assertEqual([item['preco_minimo'] for item in order['itens'][:2]], [70, 45])
        self.assertEqual((order['subtotal'], order['total'], order['saldo']), (214, 214, 214))
        _, duplicated = self.request(f"/api/pedidos/{order['id']}/duplicar", 'POST', {})
        self.assertEqual(duplicated['total'], 214)
        with self.assertRaises(HTTPError) as missing_minimum:
            self.request('/api/produtos', 'POST', {'categoria_id': category['id'], 'nome': 'Sem mínimo',
                'unidade_venda': 'metro_quadrado', 'preco_padrao': 100})
        self.assertEqual(missing_minimum.exception.code, 400)
        with self.assertRaises(HTTPError) as error:
            self.request('/api/pedidos', 'POST', {'itens': [{
                'descricao': 'Sem medida', 'quantidade': 1, 'unidade': 'metro_quadrado',
                'largura': 50, 'valor_unitario': 100,
            }]})
        self.assertEqual(error.exception.code, 400)

    def test_metro_quadrado_por_unidade_cadastro_pedido_e_edicao(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Impressão por peça'})
        _, product = self.request('/api/produtos', 'POST', {
            'categoria_id': category['id'], 'nome': 'Adesivo por unidade',
            'unidade_venda': 'metro_quadrado_unitario', 'preco_padrao': 100,
            'preco_minimo': 69.90, 'permite_medida': True,
        })
        self.assertEqual((product['unidade_venda'], product['preco_minimo']), ('metro_quadrado_unitario', 69.9))
        _, reopened = self.request(f"/api/produtos/{product['id']}")
        self.assertEqual(reopened['preco_minimo'], 69.9)
        payload = {'itens': [{'produto_id': product['id'], 'descricao': product['nome'],
                              'quantidade': 1, 'unidade': 'metro_quadrado_unitario',
                              'largura': 40, 'altura': 60, 'medida_unidade': 'cm',
                              'valor_unitario': 100, 'preco_minimo': 1}]}
        _, order = self.request('/api/pedidos', 'POST', payload)
        self.assertEqual((order['itens'][0]['valor_unitario'], order['itens'][0]['valor_total'],
                          order['itens'][0]['preco_m2'], order['total']), (69.9, 69.9, 100, 69.9))
        payload['itens'][0]['quantidade'] = 10
        _, edited = self.request(f"/api/pedidos/{order['id']}", 'PUT', payload)
        self.assertEqual((edited['itens'][0]['valor_unitario'], edited['itens'][0]['valor_total'],
                          edited['total']), (69.9, 699, 699))
        # A edição a partir do próprio retorno usa o preço por m² salvo, não o valor final da peça.
        edited['itens'][0]['quantidade'] = 2
        _, reopened_order = self.request(f"/api/pedidos/{order['id']}", 'PUT', edited)
        self.assertEqual((reopened_order['itens'][0]['valor_unitario'], reopened_order['total']), (69.9, 139.8))
        product['preco_minimo'] = 90
        self.request(f"/api/produtos/{product['id']}", 'PUT', product)
        reopened_order['itens'][0]['quantidade'] = 3
        _, historical = self.request(f"/api/pedidos/{order['id']}", 'PUT', reopened_order)
        self.assertEqual((historical['itens'][0]['preco_minimo'], historical['total']), (69.9, 209.7))

    def test_metro_quadrado_por_unidade_orcamento_conversao_e_minimo(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Medidas'})
        _, product = self.request('/api/produtos', 'POST', {
            'categoria_id': category['id'], 'nome': 'Peça sob medida',
            'unidade_venda': 'metro_quadrado_unitario', 'preco_padrao': 100,
            'preco_minimo': 69.9,
        })
        budget = self.document('orcamento-m2-por-unidade')
        budget.update({'tipo': 'Orçamento', 'items': [{
            'desc': product['nome'], 'produto_id': product['id'],
            'qtd': 10, 'valor': 1, 'unidade': 'metro_quadrado_unitario',
            'largura_cm': 40, 'altura_cm': 60, 'preco_m2': 100, 'preco_minimo': 1,
        }]})
        _, saved = self.request('/api/documentos', 'POST', budget)
        self.assertEqual((saved['items'][0]['valor'], saved['items'][0]['valorTotal'], saved['total']), (69.9, 699, 699))
        self.assertEqual(saved['items'][0]['preco_minimo'], 69.9)
        _, documents = self.request('/api/documentos')
        reopened = next(entry for entry in documents if entry['id'] == 'orcamento-m2-por-unidade')
        self.assertEqual((reopened['items'][0]['unidade'], reopened['items'][0]['largura_cm'],
                          reopened['items'][0]['altura_cm'], reopened['items'][0]['preco_m2']),
                         ('metro_quadrado_unitario', 40, 60, 100))
        converted = dict(reopened, tipo='Pedido', prazoEntrega=(date.today() + timedelta(days=2)).isoformat())
        _, order = self.request('/api/documentos/orcamento-m2-por-unidade/converter-pedido', 'POST', converted)
        self.assertEqual((order['items'][0]['valor'], order['items'][0]['valorTotal'], order['total']), (69.9, 699, 699))
        order['items'][0]['qtd'] = 1
        _, edited = self.request('/api/documentos', 'POST', order)
        self.assertEqual((edited['items'][0]['valor'], edited['total']), (69.9, 69.9))
        order['items'][0]['largura_cm'] = 100
        order['items'][0]['altura_cm'] = 100
        _, larger = self.request('/api/documentos', 'POST', order)
        self.assertEqual((larger['items'][0]['valor'], larger['total']), (100, 100))

    def test_importacao_metro_quadrado_por_unidade(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Importados'})
        _, result = self.request('/api/produtos/importar', 'POST', {'linhas': [{
            'categoria': category['nome'], 'nome': 'Impressão importada',
            'unidade_venda': 'Metro quadrado por unidade', 'preco_padrao': 100,
            'preco_minimo': 69.9,
        }]})
        self.assertEqual(result['importados'], 1)
        _, listing = self.request('/api/produtos?busca=importada')
        self.assertEqual((listing['dados'][0]['unidade_venda'], listing['dados'][0]['preco_minimo']),
                         ('metro_quadrado_unitario', 69.9))

    def test_adesivos_pequenos_somam_area_antes_do_minimo(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Adesivos'})
        _, product = self.request('/api/produtos', 'POST', {
            'categoria_id': category['id'], 'nome': 'Adesivo por m²',
            'unidade_venda': 'metro_quadrado', 'preco_padrao': 100, 'preco_minimo': 69,
        })
        for quantity, width, expected in [(1, 5, 69), (2, 5, 69), (100, 5, 69),
                                          (300, 3, 69), (1000, 3, 90)]:
            _, order = self.request('/api/pedidos', 'POST', {'itens': [{
                'produto_id': product['id'], 'descricao': product['nome'],
                'quantidade': quantity, 'unidade': 'metro_quadrado', 'largura': width,
                'altura': width, 'medida_unidade': 'cm', 'valor_unitario': 100,
            }]})
            self.assertEqual(order['itens'][0]['valor_total'], expected)
            self.assertEqual(order['total'], expected)

    def test_documento_por_metro_quadrado_recalcula_preco_e_conversao(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Impressos'})
        _, product = self.request('/api/produtos', 'POST', {'categoria_id': category['id'],
            'nome': 'Banner com mínimo 60', 'unidade_venda': 'metro_quadrado',
            'preco_padrao': 100, 'preco_minimo': 60})
        budget = self.document('orcamento-medido')
        budget.update({'tipo': 'Orçamento', 'total': 1, 'subtotal': 1,
                       'items': [{'desc': product['nome'], 'qtd': 2, 'valor': 1, 'produto_id': product['id'],
                                  'unidade': 'metro_quadrado', 'largura_cm': 50,
                                  'altura_cm': 70, 'preco_m2': 100, 'preco_minimo': 1}]})
        _, saved = self.request('/api/documentos', 'POST', budget)
        self.assertEqual((saved['items'][0]['valor'], saved['items'][0]['valorTotal'], saved['subtotal'], saved['total']),
                         (35, 70, 70, 70))
        self.assertEqual(saved['items'][0]['preco_minimo'], 60)
        order = dict(saved, tipo='Pedido', prazoEntrega=(date.today() + timedelta(days=2)).isoformat())
        _, converted = self.request('/api/documentos/orcamento-medido/converter-pedido', 'POST', order)
        self.assertEqual((converted['items'][0]['valor'], converted['items'][0]['valorTotal'],
                          converted['total'], converted['valorRestante']), (35, 70, 70, 70))

    def test_orcamento_de_adesivos_pequenos_aplica_minimo_uma_vez(self):
        budget = self.document('orcamento-adesivos-m2')
        budget.update({'tipo': 'Orçamento', 'subtotal': 1, 'total': 1,
                       'items': [{'desc': 'Adesivos 5x5', 'qtd': 100, 'valor': 1,
                                  'unidade': 'metro_quadrado', 'largura_cm': 5,
                                  'altura_cm': 5, 'preco_m2': 100, 'preco_minimo': 69}]})
        _, saved = self.request('/api/documentos', 'POST', budget)
        self.assertEqual((saved['items'][0]['valorTotal'], saved['total']), (69, 69))
        saved['items'][0]['qtd'] = 1000
        _, repriced = self.request('/api/documentos', 'POST', saved)
        self.assertEqual((repriced['items'][0]['valorTotal'], repriced['total']), (250, 250))

    def test_orcamento_legado_nao_muda_de_valor_ao_atualizar_status(self):
        old = self.document('orcamento-m2-antigo')
        old.update({'tipo': 'Orçamento', 'status': 'Aguardando aprovação',
                    'subtotal': 120, 'total': 120,
                    'items': [{'desc': 'Adesivo', 'qtd': 2, 'valor': 60,
                               'unidade': 'metro_quadrado', 'largura_cm': 5,
                               'altura_cm': 5, 'preco_m2': 100, 'preco_minimo': 60}]})
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute("INSERT INTO registros (id,categoria,numero,cliente,status,atualizado_em,dados_json) VALUES (?,?,?,?,?,?,?)",
                               (old['id'], 'documento', old['numero'], '', old['status'], '', json.dumps(old)))
        updated = dict(old, status='Aprovado')
        _, saved = self.request('/api/documentos', 'POST', updated)
        self.assertEqual((saved['items'][0]['valorTotal'], saved['subtotal'], saved['total']), (120, 120, 120))
        updated['items'][0]['qtd'] = 100
        _, repriced = self.request('/api/documentos', 'POST', updated)
        self.assertEqual((repriced['items'][0]['valorTotal'], repriced['total']), (60, 60))

    def test_pedido_antigo_mantem_preco_ao_atualizar_pagamento(self):
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Adesivos'})
        _, product = self.request('/api/produtos', 'POST', {
            'categoria_id': category['id'], 'nome': 'Adesivo',
            'unidade_venda': 'metro_quadrado', 'preco_padrao': 100, 'preco_minimo': 69,
        })
        payload = {'itens': [{'produto_id': product['id'], 'descricao': 'Adesivo',
                             'quantidade': 2, 'unidade': 'metro_quadrado',
                             'largura': 5, 'altura': 5, 'medida_unidade': 'cm',
                             'valor_unitario': 100}]}
        _, order = self.request('/api/pedidos', 'POST', payload)
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE pedido_itens SET valor_total=138 WHERE pedido_id=?', (order['id'],))
            connection.execute('UPDATE pedidos SET subtotal=138,total=138,saldo=138 WHERE id=?', (order['id'],))
        product['preco_minimo'] = 80
        self.request(f"/api/produtos/{product['id']}", 'PUT', product)
        payload['valor_pago'] = 20
        payload['forma_pagamento'] = 'PIX'
        _, edited = self.request(f"/api/pedidos/{order['id']}", 'PUT', payload)
        self.assertEqual((edited['itens'][0]['valor_total'], edited['itens'][0]['preco_minimo'],
                          edited['total'], edited['saldo']), (138, 69, 138, 118))
        payload['itens'][0]['quantidade'] = 1000
        _, repriced = self.request(f"/api/pedidos/{order['id']}", 'PUT', payload)
        self.assertEqual((repriced['itens'][0]['valor_total'], repriced['total']), (250, 250))

    def test_pedidos_vendidos_em_paralelo_recebem_numeros_distintos(self):
        payload = {"itens": [{"descricao": "Banner", "quantidade": 1, "valor_unitario": 50}]}
        with ThreadPoolExecutor(max_workers=6) as executor:
            numbers = list(executor.map(lambda _: self.request("/api/pedidos", "POST", payload)[1]["numero"], range(10)))
        self.assertEqual(sorted(numbers), [f"{number:06d}" for number in range(1, 11)])

    def test_producao_so_altera_status_e_historico_registra_usuario(self):
        payload={"status":"Aprovado","itens":[{"descricao":"Placa","quantidade":1,"unidade":"unidade","valor_unitario":50}]}
        _, order=self.request('/api/pedidos','POST',payload)
        _, details=self.request(f"/api/pedidos/{order['id']}")
        self.assertTrue(any(item['acao']=='criação do pedido' for item in details['historico']))
        self.auth.create_user('Produção','producao','senha-segura','producao')
        self.token,_=self.auth.login('producao','senha-segura')
        with self.assertRaises(HTTPError) as error:self.request(f"/api/pedidos/{order['id']}",'PUT',payload)
        self.assertEqual(error.exception.code,403)
        _, changed=self.request(f"/api/pedidos/{order['id']}/status",'POST',{'status':'Produção'})
        self.assertEqual(changed['status'],'Produção')

    def test_multiplos_pagamentos_cancelamento_e_relatorio(self):
        _,order=self.request('/api/pedidos','POST',{'itens':[{'descricao':'Serviço','quantidade':1,'unidade':'servico','valor_unitario':100}]})
        _,payments=self.request(f"/api/pagamentos/{order['id']}",'POST',{'valor':30,'forma_pagamento':'PIX'})
        _,payments=self.request(f"/api/pagamentos/{order['id']}",'POST',{'valor':70,'forma_pagamento':'dinheiro'})
        _,detail=self.request(f"/api/pedidos/{order['id']}");self.assertEqual(detail['saldo'],0)
        payment_to_cancel=next(payment for payment in payments if payment['valor']==70)
        self.request(f"/api/pagamentos/{payment_to_cancel['id']}/cancelar",'POST',{'motivo_cancelamento':'Correção'})
        _,detail=self.request(f"/api/pedidos/{order['id']}");self.assertEqual(detail['saldo'],70)
        _,report=self.request('/api/relatorios');self.assertGreaterEqual(report['saldo_a_receber'],70)

    def test_pagamento_exige_forma_escolhida_e_zero_fica_pendente(self):
        item = {'descricao': 'Impressão', 'quantidade': 1, 'valor_unitario': 50}
        for method in (None, '', 'Forma inválida'):
            payload = {'itens': [item], 'valor_pago': 10, 'forma_pagamento': method}
            with self.subTest(tipo='pedido estruturado', forma=method), self.assertRaises(HTTPError) as error:
                self.request('/api/pedidos', 'POST', payload)
            self.assertEqual(error.exception.code, 400)
        _, pending = self.request('/api/pedidos', 'POST', {'itens': [item], 'valor_pago': 0})
        self.assertEqual((pending['numero'], pending['valor_pago'], pending['saldo'], pending['forma_pagamento']),
                         ('000001', 0, 50, None))
        _, paid = self.request('/api/pedidos', 'POST', {
            'itens': [item], 'valor_pago': 10, 'forma_pagamento': 'Cartão de crédito',
        })
        self.assertEqual((paid['valor_pago'], paid['saldo'], paid['forma_pagamento']),
                         (10, 40, 'Cartão de crédito'))

        document = self.document('pedido-forma-obrigatoria')
        document.pop('numero')
        document.update({'tipo': 'Pedido', 'status': 'Arte-Final', 'total': 50,
                         'prazoEntrega': date.today().isoformat()})
        for payment in ({'valorPago': 10}, {'valorPago': 10, 'pagamentos': [{'valor': 10, 'forma': ''}]}):
            with self.subTest(tipo='pedido documento', payment=payment), self.assertRaises(HTTPError) as error:
                self.request('/api/documentos', 'POST', {**document, **payment})
            self.assertEqual(error.exception.code, 400)
        _, document_pending = self.request('/api/documentos', 'POST', {**document, 'valorPago': 0})
        self.assertEqual((document_pending['valorPago'], document_pending['valorRestante'], document_pending['pagamentos']),
                         (0, 50, []))
        _, document_paid = self.request('/api/documentos', 'POST', {
            **document_pending, 'pagamentos': [{'valor': 10, 'forma': 'Dinheiro'}],
        })
        self.assertEqual((document_paid['valorPago'], document_paid['valorRestante'], document_paid['pagamentos'][0]['forma']),
                         (10, 40, 'Dinheiro'))

        sale = {'descricao': 'Xerox', 'loja': 'Loja G1', 'valor_vendido': 20, 'valor_pago': 10}
        with self.assertRaises(HTTPError) as error:
            self.request('/api/vendas-rapidas', 'POST', sale)
        self.assertEqual(error.exception.code, 400)
        with self.assertRaises(HTTPError) as error:
            self.request('/api/vendas-rapidas', 'POST', {**sale, 'valor_pago': 0,
                                                       'forma_pagamento': 'PIX'})
        self.assertEqual(error.exception.code, 400)
        _, full_sale = self.request('/api/vendas-rapidas', 'POST', {
            'descricao': 'Xerox', 'loja': 'Loja G1', 'valor_vendido': 20,
            'forma_pagamento': 'PIX',
        })
        self.assertEqual((full_sale['valor_pago'], full_sale['saldo']), (20, 0))
        pending_sale = self.legacy_quick_sale({**sale, 'valor_pago': 0})
        self.assertEqual((pending_sale['valor_pago'], pending_sale['saldo']), (0, 20))
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/vendas-rapidas/{pending_sale['id']}/pagamentos", 'POST', {'valor': 5})
        self.assertEqual(error.exception.code, 400)
        _, received_sale = self.request(f"/api/vendas-rapidas/{pending_sale['id']}/pagamentos", 'POST',
                                        {'valor': 5, 'forma_pagamento': 'Dinheiro'})
        self.assertEqual((received_sale['valor_pago'], received_sale['saldo']), (5, 15))

    def test_link_de_pagamento_em_pedido_e_venda_rapida(self):
        today = date.today().isoformat()
        legacy = self.document('pedido-link')
        legacy.update({
            'tipo': 'Pedido', 'data': today,
            'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
            'total': 50, 'formaPagamento': 'Link de pagamento',
            'pagamentos': [{'valor': 20, 'forma': 'Link de pagamento'}],
        })
        _, saved = self.request('/api/documentos', 'POST', legacy)
        self.assertEqual(saved['pagamentos'][0]['forma'], 'Link de pagamento')
        self.assertEqual(saved['valorPago'], 20)

        _, order = self.request('/api/pedidos', 'POST', {
            'forma_pagamento': 'Link de pagamento',
            'itens': [{'descricao': 'Impressão', 'quantidade': 1, 'valor_unitario': 30}],
        })
        self.assertEqual(order['forma_pagamento'], 'Link de pagamento')
        _, payments = self.request(f"/api/pagamentos/{order['id']}", 'POST', {
            'valor': 10, 'forma_pagamento': 'link_pagamento',
        })
        self.assertEqual(payments[0]['forma_pagamento'], 'link_pagamento')

        sale = self.legacy_quick_sale({
            'descricao': 'Xerox', 'valor_vendido': 20, 'valor_pago': 5,
            'vendedor': 'Administrador', 'loja': 'Loja G1',
            'forma_pagamento': 'Link de pagamento', 'data_venda': today,
        })
        _, received = self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos", 'POST', {
            'valor': 15, 'forma_pagamento': 'Link de pagamento',
        })
        self.assertEqual(received['saldo'], 0)
        _, sale_payments = self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos")
        self.assertEqual([payment['forma_pagamento'] for payment in sale_payments],
                         ['Link de pagamento', 'Link de pagamento'])

    def test_dashboard_usa_indicadores_agregados(self):
        self.request('/api/pedidos','POST',{'status':'Produção','itens':[{'descricao':'Produto','quantidade':1,'unidade':'unidade','valor_unitario':80}]})
        _,dashboard=self.request('/api/dashboard')
        self.assertGreaterEqual(dashboard['em_producao'],1)
        self.assertIn('ultimos_pedidos',dashboard)

    def test_grafico_de_pizza_concilia_valores_pagos_por_atendimento(self):
        today = date.today().isoformat()
        previous = (date.today() - timedelta(days=1)).isoformat()
        alice = self.auth.create_user('Atendimento Alice', 'atendimento.alice', 'senha-segura', 'vendedor')
        bruno = self.auth.create_user('Atendimento Bruno', 'atendimento.bruno', 'senha-segura', 'vendedor')
        admin_token = self.token
        alice_token, _ = self.auth.login('atendimento.alice', 'senha-segura')
        bruno_token, _ = self.auth.login('atendimento.bruno', 'senha-segura')
        self.token = alice_token
        self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'vendedor_id': alice, 'valor_pago': 10, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Banner', 'quantidade': 1, 'valor_unitario': 30}],
        })
        self.token = bruno_token
        self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'vendedor_id': bruno, 'valor_pago': 20, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Adesivo', 'quantidade': 1, 'valor_unitario': 40}],
        })
        self.token = admin_token
        self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'valor_pago': 5, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Xerox', 'quantidade': 1, 'valor_unitario': 10}],
        })
        legacy = self.document('pedido-pizza')
        legacy.update({
            'tipo': 'Pedido', 'data': today, 'total': 50,
            'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
            'cliente': {'nome': 'Cliente', 'vendedor': 'Atendimento Alice'},
            'pagamentos': [{'valor': 15, 'forma': 'PIX'}],
        })
        self.token = alice_token
        self.request('/api/documentos', 'POST', legacy)
        self.token = bruno_token
        self.legacy_quick_sale({
            'descricao': 'Cópias', 'loja': 'Loja G1', 'vendedor_id': bruno,
            'valor_vendido': 20, 'valor_pago': 5, 'forma_pagamento': 'PIX', 'data_venda': today,
        })
        self.token = alice_token
        _, cancelled = self.request('/api/vendas-rapidas', 'POST', {
            'descricao': 'Teste cancelado', 'loja': 'Loja G1', 'vendedor_id': alice,
            'valor_vendido': 9, 'valor_pago': 9, 'forma_pagamento': 'PIX', 'data_venda': today,
        })
        self.request(f"/api/vendas-rapidas/{cancelled['id']}/cancelar", 'POST', {
            'login': 'admin', 'senha': 'senha-segura', 'motivo': 'Teste',
        })
        _, older_sale = self.request('/api/vendas-rapidas', 'POST', {
            'descricao': 'Ontem', 'loja': 'Loja G1', 'vendedor_id': alice,
            'valor_vendido': 7, 'valor_pago': 7, 'forma_pagamento': 'PIX', 'data_venda': previous,
        })
        # Somente o banco descartável simula uma venda anterior; a API não aceita retroagir.
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE vendas_rapidas SET data_venda=? WHERE id=?', (previous, older_sale['id']))
        self.token = admin_token
        period = f'inicio={today}&fim={today}'
        for token in (admin_token, alice_token):
            self.token = token
            _, dashboard = self.request(f'/api/dashboard?{period}')
            values = {item['vendedor']: item['total'] for item in dashboard['vendas_por_vendedor']}
            self.assertEqual(values, {'Atendimento Alice': 32, 'Atendimento Bruno': 25,
                                      'Administrador': 5})
            self.assertEqual(sum(values.values()), dashboard['total_vendido'])
        _, older = self.request(f'/api/dashboard?inicio={previous}&fim={today}')
        self.assertEqual(older['vendas_por_vendedor'][0], {'vendedor': 'Atendimento Alice', 'total': 32})

    def test_dashboard_lista_os_pedidos_que_compoem_o_indicador(self):
        payload = self.document('detalhe-dashboard')
        payload.update({
            'tipo': 'Pedido', 'status': 'Produção', 'data': date.today().isoformat(),
            'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
            'total': 100, 'valorPago': 40, 'valorRestante': 60,
            'pagamentos': [{'valor': 40, 'forma': 'PIX'}],
            'cliente': {'nome': 'Cliente do indicador'},
            'items': [{'desc': 'Banner do indicador', 'qtd': 1, 'valor': 100}],
        })
        self.request('/api/documentos', 'POST', payload)
        period = f"inicio={date.today().isoformat()}&fim={date.today().isoformat()}"
        _, pending = self.request(f'/api/dashboard/detalhes?tipo=receber&{period}')
        self.assertEqual(pending['itens'][0]['id'], 'detalhe-dashboard')
        self.assertEqual(pending['itens'][0]['saldo'], 60)
        _, production = self.request(f'/api/dashboard/detalhes?tipo=em_producao&{period}')
        self.assertEqual(production['itens'][0]['status'], 'Produção')
        _, production_status = self.request(f'/api/dashboard/detalhes?tipo=status_producao&{period}')
        self.assertEqual(production_status['itens'][0]['status'], 'Produção')

    def test_dashboard_atualiza_somente_status_do_pedido_sem_edicao_completa(self):
        today = date.today().isoformat()
        payload = self.document('pedido-status-dashboard')
        payload.update({
            'tipo': 'Pedido', 'status': 'Enviar para produção', 'data': today,
            'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
            'cliente': {'nome': 'Cliente do painel'},
            'items': [{'desc': 'Placa', 'qtd': 1, 'valor': 100}],
            'total': 100, 'valorPago': 0, 'valorRestante': 100,
        })
        _, original = self.request('/api/documentos', 'POST', payload)
        period = f'inicio={today}&fim={today}'
        _, pending = self.request(f'/api/dashboard/detalhes?tipo=enviar_producao&{period}')
        self.assertEqual(pending['itens'][0]['id'], original['id'])

        self.auth.create_user('Atendimento', 'atendimento.painel', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('atendimento.painel', 'senha-segura')
        for change in ({'status': 'Outro'}, {'status': ['Produção']},
                       {'status': 'Produção', 'total': 1}):
            with self.assertRaises(HTTPError) as error:
                self.request(f"/api/documentos/{original['id']}/status", 'POST', change)
            self.assertEqual(error.exception.code, 400)
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/documentos/{original['id']}/status", 'POST', {'status': 'Entregue'})
        self.assertEqual(error.exception.code, 400)

        _, updated = self.request(f"/api/documentos/{original['id']}/status", 'POST', {'status': 'Produção'})
        self.assertEqual(updated['status'], 'Produção')
        self.assertEqual({key: value for key, value in updated.items() if key not in ('status', 'atualizadoEm')},
                         {key: value for key, value in original.items() if key not in ('status', 'atualizadoEm')})
        _, pending = self.request(f'/api/dashboard/detalhes?tipo=enviar_producao&{period}')
        self.assertEqual(pending['itens'], [])
        _, production = self.request(f'/api/dashboard/detalhes?tipo=status_producao&{period}')
        self.assertEqual(production['itens'][0]['id'], original['id'])

        budget = self.document('orcamento-sem-status-de-pedido')
        budget.update({'tipo': 'Orçamento', 'status': 'Aguardando aprovação'})
        self.request('/api/documentos', 'POST', budget)
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/documentos/{budget['id']}/status", 'POST', {'status': 'Produção'})
        self.assertEqual(error.exception.code, 400)

    def test_pendencias_operacionais_do_dashboard_incluem_todas_as_datas(self):
        today = date.today().isoformat()
        older = (date.today() - timedelta(days=60)).isoformat()
        statuses = (
            ('Enviar para produção', 'enviar_producao'),
            ('Arte-Final', 'status_arte_final'),
            ('Produção', 'status_producao'),
            ('Parcialmente Entregue', 'status_parcialmente_entregue'),
            ('Disponível para Retirada', 'status_disponivel_retirada'),
        )
        _, structured = self.request('/api/pedidos', 'POST', {
            'data_pedido': older, 'status': 'Enviar para produção',
            'itens': [{'descricao': 'Banner antigo', 'quantidade': 1, 'valor_unitario': 20}],
        })
        for index, (status, _) in enumerate(statuses):
            document = self.document(f'pendencia-antiga-{index}')
            document.update({
                'numero': f'{index + 10:06d}', 'tipo': 'Pedido', 'status': status,
                'data': older, 'total': 30, 'valorPago': 0, 'valorRestante': 30,
                'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
                'cliente': {'nome': 'Cliente antigo'},
                'items': [{'desc': 'Adesivo', 'qtd': 1, 'valor': 30}],
            })
            self.request('/api/documentos', 'POST', document)

        for start in (today, (date.today() - timedelta(days=6)).isoformat(),
                      (date.today() - timedelta(days=29)).isoformat()):
            period = f'inicio={start}&fim={today}&status=Produ%C3%A7%C3%A3o'
            _, dashboard = self.request(f'/api/dashboard?{period}')
            self.assertEqual(dashboard['pedidos_total'], 0)
            self.assertEqual(dashboard['por_status'], [])
            self.assertEqual(dashboard['enviar_producao'], 2)
            self.assertEqual(dashboard['em_producao'], 1)
            self.assertEqual(dashboard['pedidos_inova'], 1)
            self.assertEqual(dashboard['pendencias_gerais'], {
                'Enviar para produção': 2, 'Arte-Final': 1, 'Produção': 1,
                'Parcialmente Entregue': 1, 'Disponível para Retirada': 1,
            })
            for index, (status, detail_type) in enumerate(statuses):
                _, details = self.request(f'/api/dashboard/detalhes?tipo={detail_type}&{period}')
                self.assertEqual({item['status'] for item in details['itens']}, {status})
                self.assertEqual({item['id'] for item in details['itens']},
                                 {f'pendencia-antiga-{index}', structured['id']} if index == 0
                                 else {f'pendencia-antiga-{index}'})

        self.request('/api/documentos/pendencia-antiga-0/status', 'POST', {'status': 'Produção'})
        _, dashboard = self.request(f'/api/dashboard?inicio={today}&fim={today}')
        self.assertEqual(dashboard['enviar_producao'], 1)
        self.assertEqual(dashboard['em_producao'], 2)
        _, details = self.request(f'/api/dashboard/detalhes?tipo=enviar_producao&inicio={today}&fim={today}')
        self.assertEqual([item['id'] for item in details['itens']], [structured['id']])
        _, production = self.request(f'/api/dashboard/detalhes?tipo=status_producao&inicio={today}&fim={today}')
        self.assertEqual({item['id'] for item in production['itens']},
                         {'pendencia-antiga-0', 'pendencia-antiga-2'})

    def test_status_da_producao_e_global_entre_usuarios_e_telas(self):
        today = date.today().isoformat()
        older = (date.today() - timedelta(days=60)).isoformat()
        admin_token = self.token
        _, structured = self.request('/api/pedidos', 'POST', {
            'data_pedido': older, 'status': 'Enviar para produção',
            'itens': [{'descricao': 'Banner', 'quantidade': 1, 'valor_unitario': 30}],
        })
        document = self.document('pedido-kanban-compartilhado')
        document.update({
            'tipo': 'Pedido', 'status': 'Enviar para produção', 'data': older,
            'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
            'total': 40, 'valorPago': 0, 'valorRestante': 40,
            'items': [{'desc': 'Placa', 'qtd': 1, 'valor': 40}],
        })
        self.request('/api/documentos', 'POST', document)

        self.auth.create_user('Atendimento', 'atendimento.kanban', 'senha-segura', 'vendedor')
        self.auth.create_user('Produção', 'producao.kanban', 'senha-segura', 'producao')
        vendor_token, _ = self.auth.login('atendimento.kanban', 'senha-segura')
        production_token, _ = self.auth.login('producao.kanban', 'senha-segura')
        self.token = production_token
        _, changed = self.request(f"/api/pedidos/{structured['id']}/status", 'POST', {'status': 'Produção'})
        self.assertEqual(changed['status'], 'Produção')
        self.token = vendor_token
        _, changed = self.request('/api/documentos/pedido-kanban-compartilhado/status', 'POST',
                                  {'status': 'Produção'})
        self.assertEqual(changed['status'], 'Produção')

        for token in (admin_token, vendor_token, production_token):
            self.token = token
            _, order = self.request(f"/api/pedidos/{structured['id']}")
            _, documents = self.request('/api/documentos')
            _, listed = self.request('/api/pedidos?status=Produ%C3%A7%C3%A3o')
            period = f'inicio={today}&fim={today}'
            _, dashboard = self.request(f'/api/dashboard?{period}')
            _, details = self.request(f'/api/dashboard/detalhes?tipo=status_producao&{period}')
            self.assertEqual(order['status'], 'Produção')
            self.assertEqual(next(item['status'] for item in documents
                                  if item['id'] == document['id']), 'Produção')
            self.assertEqual({item['id'] for item in listed['dados']}, {structured['id']})
            self.assertEqual((dashboard['pedidos_total'], dashboard['enviar_producao'],
                              dashboard['em_producao']), (0, 0, 2))
            self.assertEqual(dashboard['pendencias_gerais']['Produção'], 2)
            self.assertEqual({item['id'] for item in details['itens']},
                             {structured['id'], document['id']})

    def test_busca_do_dashboard_encontra_pedidos_por_numero_ou_cliente_em_todas_as_datas(self):
        older = (date.today() - timedelta(days=60)).isoformat()
        today = date.today().isoformat()
        _, customer = self.request('/api/clientes', 'POST', {'nome': 'João da Silva', 'tipo': 'fisica'})
        _, structured = self.request('/api/pedidos', 'POST', {
            'cliente_id': customer['id'], 'data_pedido': older,
            'itens': [{'descricao': 'Banner', 'quantidade': 1, 'valor_unitario': 25}],
        })
        legacy = self.document('pedido-busca-ana')
        legacy.update({
            'numero': '000123', 'tipo': 'Pedido', 'status': 'Arte-Final', 'data': older,
            'prazoEntrega': today, 'cliente': {'nome': 'Ana Maria'},
            'items': [{'desc': 'Adesivo', 'qtd': 1, 'valor': 30}], 'total': 30,
        })
        self.request('/api/documentos', 'POST', legacy)
        budget = self.document('orcamento-busca-ana')
        budget.update({'tipo': 'Orçamento', 'cliente': {'nome': 'Ana Maria'}, 'total': 100})
        self.request('/api/documentos', 'POST', budget)

        base = f'/api/dashboard/detalhes?tipo=buscar_pedidos&inicio={today}&fim={today}&status=Produ%C3%A7%C3%A3o&busca='
        for term, expected in (('Joao', structured['id']), ('000123', legacy['id']),
                               ('ana maria', legacy['id']), ('#000123', legacy['id'])):
            _, results = self.request(base + term.replace(' ', '%20').replace('#', '%23'))
            self.assertEqual(results['total'], 1)
            self.assertEqual([item['id'] for item in results['itens']], [expected])
        self.assertEqual(self.request(base)[1]['itens'], [])
        self.assertEqual(self.request(base + 'inexistente')[1]['total'], 0)
        with self.assertRaises(HTTPError) as error:
            self.request(base + 'x' * 101)
        self.assertEqual(error.exception.code, 400)

    def test_dashboard_e_pedidos_sao_gerais_para_todos_os_vendedores(self):
        today = date.today().isoformat()
        period = f'inicio={today}&fim={today}'
        admin_token = self.token
        _, admin_order = self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'valor_pago': 10, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Impressão', 'quantidade': 1, 'valor_unitario': 30}],
        })
        admin_budget = self.document('orcamento-geral-admin')
        admin_budget.update({'tipo': 'Orçamento', 'data': today, 'total': 60})
        self.request('/api/documentos', 'POST', admin_budget)

        self.auth.create_user('Atendimento Um', 'atendimento.um', 'senha-segura', 'vendedor')
        self.auth.create_user('Atendimento Dois', 'atendimento.dois', 'senha-segura', 'vendedor')
        first_token, _ = self.auth.login('atendimento.um', 'senha-segura')
        second_token, _ = self.auth.login('atendimento.dois', 'senha-segura')
        self.token = second_token
        _, second_order = self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'itens': [{'descricao': 'Xerox', 'quantidade': 1, 'valor_unitario': 40}],
        })
        second_budget = self.document('orcamento-geral-segundo')
        second_budget.update({'numero': '000002', 'tipo': 'Orçamento', 'data': today, 'total': 80})
        self.request('/api/documentos', 'POST', second_budget)
        legacy_order = self.document('pedido-geral-segundo')
        legacy_order.update({
            'tipo': 'Pedido', 'data': today, 'status': 'Enviar para produção',
            'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
            'total': 50, 'valorPago': 5, 'valorRestante': 45,
            'pagamentos': [{'valor': 5, 'forma': 'PIX'}],
            'items': [{'desc': 'Cartão de visita', 'qtd': 1, 'valor': 50}],
        })
        self.request('/api/documentos', 'POST', legacy_order)
        self.legacy_quick_sale({
            'descricao': 'Cópias', 'valor_vendido': 20, 'valor_pago': 10,
            'forma_pagamento': 'PIX', 'loja': 'Loja G1', 'data_venda': today,
        })

        self.token = admin_token
        _, expected = self.request(f'/api/dashboard?{period}')
        self.assertEqual((expected['pedidos_total'], expected['orcamentos_total'],
                          expected['valor_pedidos_total'], expected['vendas_rapidas_total']),
                         (3, 2, 15, 20))
        keys = ('pedidos_total', 'valor_pedidos_total', 'orcamentos_total',
                'valor_orcamentos_total', 'vendas_rapidas_total', 'total_vendido',
                'valores_a_receber', 'por_status')
        for token in (first_token, second_token):
            self.token = token
            _, dashboard = self.request(f'/api/dashboard?{period}')
            self.assertEqual({key: dashboard[key] for key in keys}, {key: expected[key] for key in keys})
            _, structured = self.request('/api/pedidos?por_pagina=20')
            self.assertEqual({item['id'] for item in structured['dados']},
                             {admin_order['id'], second_order['id']})
            self.assertEqual(self.request(f"/api/pedidos/{admin_order['id']}")[0], 200)
            _, documents = self.request('/api/documentos')
            self.assertEqual({item['id'] for item in documents},
                             {'orcamento-geral-admin', 'orcamento-geral-segundo', 'pedido-geral-segundo'})
            for detail_type, count in (('vendas', 3), ('orcamentos', 2), ('receber', 4), ('vendas_rapidas', 1)):
                _, details = self.request(f'/api/dashboard/detalhes?tipo={detail_type}&{period}')
                self.assertEqual(len(details['itens']), count)
        self.token = first_token
        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos/pedido-geral-segundo', 'DELETE')
        self.assertEqual(error.exception.code, 403)

    def test_meta_diaria_compartilhada_so_pode_ser_alterada_por_administrador(self):
        administrator_token = self.token
        self.auth.create_user('Atendimento', 'atendimento.meta', 'senha-segura', 'vendedor')
        seller_token, _ = self.auth.login('atendimento.meta', 'senha-segura')

        _, initial = self.request('/api/dashboard')
        self.assertEqual(initial['meta_diaria'], 1000)
        self.assertTrue(initial['pode_editar_meta_diaria'])
        self.assertEqual(self.request('/api/dashboard/meta-diaria', 'PUT', {'valor': 1250.75}),
                         (200, {'meta_diaria': 1250.75}))

        self.token = seller_token
        _, dashboard = self.request('/api/dashboard')
        self.assertEqual(dashboard['meta_diaria'], 1250.75)
        self.assertFalse(dashboard['pode_editar_meta_diaria'])
        with self.assertRaises(HTTPError) as error:
            self.request('/api/dashboard/meta-diaria', 'PUT', {'valor': 500})
        self.assertEqual(error.exception.code, 403)

        self.token = administrator_token
        for invalid in (0, -1, 19.999, '1500', True, None, 1_000_000_001):
            with self.subTest(valor=invalid), self.assertRaises(HTTPError) as error:
                self.request('/api/dashboard/meta-diaria', 'PUT', {'valor': invalid})
            self.assertEqual(error.exception.code, 400)
        initialize(self.server.application.settings.database_path)
        self.assertEqual(self.request('/api/dashboard')[1]['meta_diaria'], 1250.75)

    def test_dashboard_concilia_orcamento_pedido_e_venda_rapida(self):
        today = date.today().isoformat()
        budget = self.document('orcamento-pendente')
        budget.update({'tipo': 'Orçamento', 'data': today, 'status': 'Aguardando aprovação',
                       'total': 90, 'cliente': {'nome': 'Cliente orçamento'}})
        self.request('/api/documentos', 'POST', budget)
        approved = self.document('orcamento-aprovado')
        approved.update({'numero': '000002', 'tipo': 'Orçamento', 'data': today,
                         'status': 'Aprovado', 'total': 50})
        self.request('/api/documentos', 'POST', approved)
        order = self.document('pedido-enviar-producao')
        order.update({'numero': '000001', 'tipo': 'Pedido', 'data': today,
                      'prazoEntrega': (date.today() + timedelta(days=2)).isoformat(),
                      'status': 'Enviar para produção', 'total': 100,
                      'valorPago': 40, 'valorRestante': 60,
                      'pagamentos': [{'valor': 40, 'forma': 'PIX'}]})
        self.request('/api/documentos', 'POST', order)
        self.request('/api/vendas-rapidas', 'POST', {
            'descricao': 'Cópias', 'valor_vendido': 20, 'valor_pago': 20,
            'vendedor': 'Administrador', 'loja': 'Loja G1',
            'forma_pagamento': 'PIX', 'data_venda': today,
        })
        period = f'inicio={today}&fim={today}'
        _, dashboard = self.request(f'/api/dashboard?{period}')
        self.assertEqual((dashboard['orcamentos_total'], dashboard['valor_orcamentos_total']), (2, 140))
        self.assertEqual((dashboard['orcamentos_aprovacao'], dashboard['valor_orcamentos_aprovacao']), (1, 90))
        self.assertEqual((dashboard['pedidos_total'], dashboard['enviar_producao']), (1, 1))
        self.assertEqual((dashboard['valor_pedidos_total'], dashboard['vendas_rapidas_total'],
                          dashboard['total_vendido'], dashboard['pago_total'],
                          dashboard['valores_a_receber']), (40, 20, 60, 60, 60))
        self.assertEqual(dashboard['vendas_por_dia'], [{'data': today, 'total': 60}])
        _, budget_details = self.request(f'/api/dashboard/detalhes?tipo=orcamentos_aprovacao&{period}')
        self.assertEqual([item['id'] for item in budget_details['itens']], ['orcamento-pendente'])
        _, all_budgets = self.request(f'/api/dashboard/detalhes?tipo=orcamentos&{period}')
        self.assertEqual({item['id'] for item in all_budgets['itens']}, {'orcamento-pendente', 'orcamento-aprovado'})
        self.assertEqual(sum(item['total'] for item in all_budgets['itens']), dashboard['valor_orcamentos_total'])
        _, send_details = self.request(f'/api/dashboard/detalhes?tipo=enviar_producao&{period}')
        self.assertEqual([item['id'] for item in send_details['itens']], ['pedido-enviar-producao'])
        _, paid_details = self.request(f'/api/dashboard/detalhes?tipo=recebido&{period}')
        self.assertEqual(len(paid_details['itens']), 2)
        _, order_receipts = self.request(f'/api/dashboard/detalhes?tipo=pedidos_recebidos&{period}')
        self.assertEqual([(item['id'], item['valor_pago']) for item in order_receipts['itens']],
                         [('pedido-enviar-producao', 40)])
        _, filtered = self.request(f'/api/dashboard?{period}&status=Arte-Final')
        self.assertEqual((filtered['valor_pedidos_total'], filtered['total_vendido'],
                          filtered['valores_a_receber']), (0, 20, 60))
        _, filtered_details = self.request(f'/api/dashboard/detalhes?tipo=recebido&{period}&status=Arte-Final')
        self.assertEqual([item['origem'] for item in filtered_details['itens']], ['venda_rapida'])

    def test_dashboard_mostra_carteira_de_orcamentos_inteira_mesmo_filtrando_hoje(self):
        today = date.today().isoformat()
        previous_day = (date.today() - timedelta(days=1)).isoformat()
        for index in range(10):
            budget = self.document(f'orcamento-carteira-{index}')
            budget.update({
                'numero': f'{index + 1:06d}', 'tipo': 'Orçamento',
                'data': today if index < 5 else previous_day,
                'status': 'Aguardando aprovação' if index % 2 == 0 else 'Aprovado',
                'total': 100, 'cliente': {'nome': f'Cliente {index + 1}'},
            })
            self.request('/api/documentos', 'POST', budget)
        period = f'inicio={today}&fim={today}'
        _, dashboard = self.request(f'/api/dashboard?{period}')
        self.assertEqual((dashboard['orcamentos_total'], dashboard['valor_orcamentos_total']), (10, 1000))
        self.assertEqual(dashboard['total_vendido'], 0)
        _, details = self.request(f'/api/dashboard/detalhes?tipo=orcamentos&{period}')
        self.assertEqual(len(details['itens']), dashboard['orcamentos_total'])
        self.assertEqual(sum(item['total'] for item in details['itens']), dashboard['valor_orcamentos_total'])
        self.assertEqual({item['status'] for item in details['itens']}, {'Aprovado', 'Aguardando aprovação'})
        self.assertEqual({item['data'] for item in details['itens']}, {today, previous_day})

    def test_converter_orcamento_move_o_mesmo_registro_para_pedidos(self):
        today = date.today().isoformat()
        budget = self.document('orcamento-para-converter')
        budget.update({
            'numero': '000010', 'tipo': 'Orçamento', 'data': today,
            'status': 'Aprovado', 'total': 100,
            'cliente': {'nome': 'Cliente da conversão'},
            'items': [{'desc': 'Banner', 'qtd': 1, 'valor': 100}],
        })
        self.request('/api/documentos', 'POST', budget)
        before = self.request('/api/dashboard')[1]
        self.assertEqual((before['orcamentos_total'], before['valor_orcamentos_total']), (1, 100))

        order = dict(budget, tipo='Pedido', total=140, status='Enviar para produção',
                     prazoEntrega=(date.today() + timedelta(days=3)).isoformat(),
                     items=[{'desc': 'Banner', 'qtd': 1, 'valor': 140}])
        with self.assertRaises(HTTPError) as direct_save:
            self.request('/api/documentos', 'POST', order)
        self.assertEqual(direct_save.exception.code, 400)
        _, converted = self.request('/api/documentos/orcamento-para-converter/converter-pedido', 'POST', order)
        self.assertEqual((converted['id'], converted['number'], converted['orcamentoOrigemNumero']),
                         ('orcamento-para-converter', '000001', '000010'))
        self.assertEqual((converted['tipo'], converted['status'], converted['total']),
                         ('Pedido', 'Enviar para produção', 140))
        _, documents = self.request('/api/documentos')
        self.assertEqual(len(documents), 1)
        self.assertEqual(documents[0]['tipo'], 'Pedido')
        dashboard = self.request('/api/dashboard')[1]
        self.assertEqual((dashboard['orcamentos_total'], dashboard['valor_orcamentos_total']), (0, 0))
        self.assertEqual((dashboard['pedidos_total'], dashboard['valor_pedidos_total'],
                          dashboard['total_vendido'], dashboard['valores_a_receber']), (1, 0, 0, 140))
        _, budgets = self.request('/api/dashboard/detalhes?tipo=orcamentos')
        _, orders = self.request('/api/dashboard/detalhes?tipo=vendas')
        self.assertEqual(budgets['itens'], [])
        self.assertEqual([item['id'] for item in orders['itens']], ['orcamento-para-converter'])

        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos/orcamento-para-converter/converter-pedido', 'POST', order)
        self.assertEqual(error.exception.code, 400)
        _, next_order = self.request('/api/sequencias/pedido/proximo', 'POST', {})
        self.assertEqual(next_order['numero'], '000002')

    def test_dashboard_separa_pedidos_registrados_valores_pagos_e_pendentes(self):
        today = date.today().isoformat()
        deadline = (date.today() + timedelta(days=2)).isoformat()
        unpaid = self.document('pedido-sem-pagamento')
        unpaid.update({
            'tipo': 'Pedido', 'data': today, 'prazoEntrega': deadline,
            'status': 'Arte-Final', 'total': 100, 'valorPago': 0,
            'items': [{'desc': 'Banner', 'qtd': 1, 'valor': 100}],
        })
        self.request('/api/documentos', 'POST', unpaid)
        self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'status': 'Aguardando aprovação', 'valor_pago': 5, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Cópias', 'quantidade': 1,
                       'unidade': 'unidade', 'valor_unitario': 100}],
        })
        period = f'inicio={today}&fim={today}'

        def check(expected_paid, expected_pending):
            _, dashboard = self.request(f'/api/dashboard?{period}')
            self.assertEqual((dashboard['pedidos_total'], dashboard['valor_pedidos_total']),
                             (2, expected_paid))
            self.assertEqual((dashboard['total_vendido'], dashboard['pago_total'],
                              dashboard['valores_a_receber']),
                             (expected_paid, expected_paid, expected_pending))
            self.assertEqual(dashboard['vendas_por_dia'], [{'data': today, 'total': expected_paid}])
            _, orders = self.request(f'/api/dashboard/detalhes?tipo=vendas&{period}')
            _, order_receipts = self.request(f'/api/dashboard/detalhes?tipo=pedidos_recebidos&{period}')
            _, received = self.request(f'/api/dashboard/detalhes?tipo=recebido&{period}')
            _, pending = self.request(f'/api/dashboard/detalhes?tipo=receber&{period}')
            self.assertEqual(sum(item['total'] for item in orders['itens']), 200)
            self.assertEqual(sum(item['valor_pago'] for item in order_receipts['itens']), expected_paid)
            self.assertEqual(sum(item['valor_pago'] for item in received['itens']), expected_paid)
            self.assertEqual(sum(item['saldo'] for item in pending['itens']), expected_pending)

        check(5, 195)
        _, saved = self.request('/api/documentos')
        unpaid_saved = next(item for item in saved if item['id'] == 'pedido-sem-pagamento')
        self.request('/api/documentos', 'POST', {
            **unpaid_saved, 'valorPago': 50, 'pagamentos': [{'valor': 50, 'forma': 'PIX'}],
        })
        check(55, 145)

    def test_valores_a_receber_reune_todas_as_datas_ate_serem_pagos(self):
        old_day = (date.today() - timedelta(days=370)).isoformat()
        today = date.today().isoformat()
        future_day = (date.today() + timedelta(days=3)).isoformat()
        deadline = (date.today() + timedelta(days=4)).isoformat()

        legacy = self.document('pedido-antigo-por-receber')
        legacy.update({
            'tipo': 'Pedido', 'data': old_day, 'prazoEntrega': deadline,
            'status': 'Produção', 'total': 100, 'valorPago': 0,
            'items': [{'desc': 'Banner', 'qtd': 1, 'valor': 100}],
        })
        _, saved_legacy = self.request('/api/documentos', 'POST', legacy)
        _, structured = self.request('/api/pedidos', 'POST', {
            'data_pedido': old_day, 'status': 'Aguardando aprovação',
            'itens': [{'descricao': 'Adesivos', 'quantidade': 1,
                       'unidade': 'unidade', 'valor_unitario': 100}],
        })
        quick = self.legacy_quick_sale({
            'descricao': 'Cópias', 'valor_vendido': 20, 'valor_pago': 10,
            'vendedor': 'Administrador', 'loja': 'Loja G1',
            'forma_pagamento': 'PIX', 'data_venda': old_day,
        })
        _, current = self.request('/api/pedidos', 'POST', {
            'data_pedido': today,
            'itens': [{'descricao': 'Cartão', 'quantidade': 1,
                       'unidade': 'unidade', 'valor_unitario': 50}],
        })

        def check(day, pending):
            period = f'inicio={day}&fim={day}&status=Arte-Final'
            _, dashboard = self.request(f'/api/dashboard?{period}')
            self.assertEqual(dashboard['valores_a_receber'], pending)
            self.assertEqual(dashboard['valor_pedidos_total'], 0)
            _, details = self.request(f'/api/dashboard/detalhes?tipo=receber&{period}')
            self.assertEqual(sum(item['saldo'] for item in details['itens']), pending)
            self.assertEqual(len(details['itens']), 4 if pending else 0)

        check(today, 260)
        check(future_day, 260)
        self.request('/api/documentos', 'POST', {
            **saved_legacy, 'valorPago': 50,
            'pagamentos': [{'valor': 50, 'forma': 'PIX'}],
        })
        check(future_day, 210)
        self.request('/api/documentos', 'POST', {
            **saved_legacy, 'valorPago': 100,
            'pagamentos': [*self.request('/api/documentos')[1][0]['pagamentos'],
                           {'valor': 50, 'forma': 'PIX'}],
        })
        self.request(f"/api/pagamentos/{structured['id']}", 'POST',
                     {'valor': 100, 'forma_pagamento': 'PIX'})
        self.request(f"/api/vendas-rapidas/{quick['id']}/pagamentos", 'POST',
                     {'valor': 10, 'forma_pagamento': 'PIX'})
        self.request(f"/api/pagamentos/{current['id']}", 'POST',
                     {'valor': 50, 'forma_pagamento': 'PIX'})
        check(future_day, 0)

    def test_conversao_sem_prazo_preserva_orcamento_e_numero_de_pedido(self):
        budget = self.document('orcamento-sem-prazo')
        budget.update({'tipo': 'Orçamento', 'data': date.today().isoformat(), 'total': 95})
        self.request('/api/documentos', 'POST', budget)
        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos/orcamento-sem-prazo/converter-pedido', 'POST',
                         dict(budget, tipo='Pedido', prazoEntrega=''))
        self.assertEqual(error.exception.code, 400)
        _, documents = self.request('/api/documentos')
        self.assertEqual((len(documents), documents[0]['tipo']), (1, 'Orçamento'))
        _, next_order = self.request('/api/sequencias/pedido/proximo', 'POST', {})
        self.assertEqual(next_order['numero'], '000001')

    def test_venda_rapida_vincula_atendimento_e_identifica_cliente(self):
        _, attendant = self.request('/api/usuarios', 'POST', {
            'nome': 'Atendimento Ana', 'login': 'ana', 'senha': 'senha-segura',
            'perfil': 'vendedor',
        })
        _, attendants = self.request('/api/atendentes')
        self.assertIn(attendant['id'], [person['id'] for person in attendants])
        payload = {'descricao': 'Adesivos', 'valor_vendido': 30, 'valor_pago': 30,
                   'vendedor_id': attendant['id'], 'cliente_nome': 'Maria da Silva',
                   'loja': 'Loja G1', 'forma_pagamento': 'PIX'}
        admin_token = self.token
        self.token, _ = self.auth.login('ana', 'senha-segura')
        _, sale = self.request('/api/vendas-rapidas', 'POST', payload)
        self.assertEqual((sale['vendedor_id'], sale['vendedor'], sale['cliente_nome']),
                         (attendant['id'], 'Atendimento Ana', 'Maria da Silva'))
        _, protected = self.request('/api/vendas-rapidas', 'POST',
                                    {**payload, 'vendedor_id': 'usuario-inexistente', 'vendedor': 'Falso'})
        self.assertEqual((protected['vendedor_id'], protected['vendedor']),
                         (attendant['id'], 'Atendimento Ana'))
        _, own_sales = self.request('/api/vendas-rapidas')
        self.assertIn(sale['id'], [item['id'] for item in own_sales])
        _, own_sale = self.request('/api/vendas-rapidas', 'POST', {
            **payload, 'vendedor_id': attendant['id'], 'cliente_nome': 'Cliente Balcão',
        })
        self.assertEqual(own_sale['cliente_nome'], 'Cliente Balcão')
        self.token = admin_token
        _, admin_sale = self.request('/api/vendas-rapidas', 'POST', payload)
        self.assertNotEqual(admin_sale['vendedor_id'], attendant['id'])
        self.assertEqual(admin_sale['vendedor'], 'Administrador')

    def test_venda_rapida_seleciona_cliente_cadastrado_e_guarda_nome_historico(self):
        _, client = self.request('/api/clientes', 'POST', {
            'nome': 'Ana Cliente', 'tipo': 'fisica', 'telefone': '71999998888',
        })
        _, active = self.request('/api/clientes?somente_ativos=1&busca=Ana')
        self.assertEqual([entry['id'] for entry in active['dados']], [client['id']])
        administrator = next(user for user in self.auth.list_users() if user['perfil'] == 'administrador')
        payload = {
            'descricao': 'Xerox', 'valor_vendido': 5, 'valor_pago': 5,
            'vendedor_id': administrator['id'], 'cliente_id': client['id'],
            'cliente_nome': 'Nome adulterado', 'loja': 'Loja G1', 'forma_pagamento': 'PIX',
        }
        _, sale = self.request('/api/vendas-rapidas', 'POST', payload)
        self.assertEqual((sale['cliente_id'], sale['cliente_nome']), (client['id'], 'Ana Cliente'))

        self.request('/api/clientes/' + client['id'], 'PUT', {**client, 'nome': 'Ana Atualizada', 'ativo': False})
        _, listed = self.request('/api/vendas-rapidas')
        self.assertEqual((listed[0]['cliente_id'], listed[0]['cliente_nome']), (client['id'], 'Ana Cliente'))
        _, active_after = self.request('/api/clientes?somente_ativos=1&busca=Ana')
        self.assertEqual(active_after['dados'], [])
        with self.assertRaises(HTTPError) as error:
            self.request('/api/vendas-rapidas', 'POST', payload)
        self.assertEqual(error.exception.code, 400)
        with self.assertRaises(HTTPError) as error:
            self.request('/api/vendas-rapidas', 'POST', {**payload, 'cliente_id': 'cliente-inexistente'})
        self.assertEqual(error.exception.code, 400)

    def test_venda_rapida_cliente_balcao_usa_cadastro_opcional(self):
        administrator = next(user for user in self.auth.list_users() if user['perfil'] == 'administrador')
        payload = {
            'descricao': 'Cópias', 'valor_vendido': 4, 'valor_pago': 4,
            'vendedor_id': administrator['id'], 'loja': 'Loja G1', 'forma_pagamento': 'PIX',
        }
        _, sale = self.request('/api/vendas-rapidas', 'POST', payload)
        self.assertIsNone(sale['cliente_id'])
        self.assertEqual(sale['cliente_nome'], 'Cliente Balcão')
        _, created = self.request('/api/clientes', 'POST', {
            'nome': 'Cliente da venda rápida', 'tipo': 'fisica',
        })
        _, registered = self.request('/api/vendas-rapidas', 'POST', {**payload, 'cliente_id': created['id']})
        self.assertEqual(registered['cliente_nome'], 'Cliente da venda rápida')


    def test_registrar_venda_rapida_e_exibir_no_dashboard(self):
        payload = {
            'descricao': 'Impressão colorida', 'valor_vendido': 25,
            'vendedor': 'Administrador',
            'loja': 'Loja G1', 'forma_pagamento': 'PIX',
            'data_venda': date.today().isoformat(),
        }
        status, sale = self.request('/api/vendas-rapidas', 'POST', payload)
        self.assertEqual(status, 201)
        self.assertEqual((sale['valor_pago'], sale['saldo']), (25, 0))
        _, sales = self.request('/api/vendas-rapidas')
        self.assertEqual(sales[0]['descricao'], 'Impressão colorida (Quantidade: 1)')
        self.assertEqual(sales[0]['loja'], 'Loja G1')
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos", 'POST',
                         {'valor': 5, 'forma_pagamento': 'Dinheiro'})
        self.assertEqual(error.exception.code, 400)
        _, payments = self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos")
        self.assertEqual((len(payments), payments[0]['valor']), (1, 25))
        administrator_token = self.token
        self.auth.create_user('Atendente', 'atendente.cancela', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('atendente.cancela', 'senha-segura')
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/vendas-rapidas/{sale['id']}/cancelar", 'POST',
                         {'login': 'admin', 'senha': 'senha-incorreta', 'motivo': 'Lançamento errado'})
        self.assertEqual(error.exception.code, 403)
        _, cancelled = self.request(
            f"/api/vendas-rapidas/{sale['id']}/cancelar", 'POST',
            {'login': 'admin', 'senha': 'senha-segura', 'motivo': 'Correção de lançamento'},
        )
        self.assertTrue(cancelled['cancelado_em'])
        self.assertEqual(cancelled['motivo_cancelamento'], 'Correção de lançamento')
        day = date.today().isoformat()
        _, dashboard = self.request(f'/api/dashboard?inicio={day}&fim={day}')
        self.assertEqual(dashboard['vendas_rapidas_total'], 0)
        self.assertFalse(dashboard['vendas_rapidas'])
        self.assertEqual(dashboard['saldo_total'], 0)
        self.assertEqual(dashboard['total_vendido'], 0)
        self.assertEqual(dashboard['valores_a_receber'], 0)
        _, details = self.request(f'/api/dashboard/detalhes?tipo=vendas_rapidas&inicio={day}&fim={day}')
        self.assertEqual(details['itens'], [])
        self.token = administrator_token
        _, report = self.request(f'/api/financeiro?inicio={day}&fim={day}')
        self.assertEqual((report['resumo']['valor_vendas_rapidas'], report['resumo']['recebido']), (0, 0))
        _, history = self.request('/api/vendas-rapidas')
        self.assertTrue(history[0]['cancelado_em'])

    def test_venda_rapida_usa_dia_do_servidor_e_exige_pagamento(self):
        from backend.payment_dates import local_today
        base = {'descricao': 'Teste isolado', 'valor_vendido': 2, 'loja': 'Loja G1'}
        with self.assertRaises(HTTPError) as missing:
            self.request('/api/vendas-rapidas', 'POST', {**base, 'data_venda': '2020-01-01'})
        self.assertEqual(missing.exception.code, 400)
        _, sale = self.request('/api/vendas-rapidas', 'POST', {
            **base, 'data_venda': '2020-01-01', 'forma_pagamento': 'Cartão de crédito',
        })
        self.assertEqual(sale['data_venda'], local_today())
        self.assertEqual(sale['valor_pago'], 2)
        _, payments = self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos")
        self.assertEqual((len(payments), payments[0]['forma_pagamento']), (1, 'Cartão de crédito'))
        for method in ('PIX', 'Dinheiro', 'Cartão de débito'):
            _, another = self.request('/api/vendas-rapidas', 'POST', {**base, 'forma_pagamento': method})
            _, registered = self.request(f"/api/vendas-rapidas/{another['id']}/pagamentos")
            self.assertEqual(registered[0]['forma_pagamento'], method)
        for method in ('Transferência', 'Boleto', 'Link de pagamento', 'Outro'):
            with self.assertRaises(HTTPError) as invalid:
                self.request('/api/vendas-rapidas', 'POST', {**base, 'forma_pagamento': method})
            self.assertEqual(invalid.exception.code, 400)

    def test_desconto_venda_rapida_recalculado_com_preco_oficial(self):
        from backend.payment_dates import local_today
        _, category = self.request('/api/categorias', 'POST', {'nome': 'Gráfica Rápida'})
        _, product = self.request('/api/produtos', 'POST', {
            'nome': 'Caneta de teste', 'categoria_id': category['id'],
            'unidade_venda': 'unidade', 'preco_padrao': 50, 'ativo': True,
        })
        base = {'loja': 'Loja G1', 'forma_pagamento': 'PIX',
                'itens': [{'produto_id': product['id'], 'quantidade': 2}]}
        _, no_discount = self.request('/api/vendas-rapidas', 'POST', base)
        self.assertEqual((no_discount['subtotal_bruto'], no_discount['desconto_valor'], no_discount['valor_vendido']), (100, 0, 100))
        _, integer = self.request('/api/vendas-rapidas', 'POST', {**base, 'desconto_valor': '15.00'})
        _, cents = self.request('/api/vendas-rapidas', 'POST', {**base, 'desconto_valor': '10.25',
                           'subtotal_bruto': '100.00', 'valor_vendido': '89.75'})
        self.assertEqual((integer['valor_vendido'], cents['valor_vendido']), (85, 89.75))
        self.assertEqual(cents['descricao'], 'Caneta de teste (Quantidade: 2)')
        for discount in ('100.00', '120.00', '-1.00', '0.001', 'invalido'):
            with self.subTest(discount=discount), self.assertRaises(HTTPError) as invalid:
                self.request('/api/vendas-rapidas', 'POST', {**base, 'desconto_valor': discount})
            self.assertEqual(invalid.exception.code, 400)
        for forged in ({'valor_vendido': '1.00'}, {'subtotal_bruto': '1.00'},
                       {'itens': [{'produto_id': product['id'], 'quantidade': 2, 'preco_padrao': 1}], 'valor_vendido': '1.00'}):
            with self.subTest(forged=forged), self.assertRaises(HTTPError) as invalid:
                self.request('/api/vendas-rapidas', 'POST', {**base, 'desconto_valor': '10.25', **forged})
            self.assertEqual(invalid.exception.code, 400)
        with self.assertRaises(HTTPError):
            self.request('/api/vendas-rapidas', 'POST', {'loja': 'Loja G1', 'forma_pagamento': 'PIX', 'valor_vendido': 100, 'itens': []})
        _, listed = self.request('/api/vendas-rapidas')
        saved = next(sale for sale in listed if sale['id'] == cents['id'])
        self.assertEqual((saved['subtotal_bruto'], saved['desconto_valor'], saved['forma_pagamento']), (100, 10.25, 'PIX'))
        day = local_today()
        _, dashboard = self.request(f'/api/dashboard?inicio={day}&fim={day}')
        _, finance = self.request(f'/api/financeiro?inicio={day}&fim={day}')
        self.assertEqual((dashboard['vendas_rapidas_total'], finance['resumo']['valor_vendas_rapidas']), (274.75, 274.75))
        _, legacy = self.request('/api/vendas-rapidas', 'POST', base)
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE vendas_rapidas SET subtotal_bruto = NULL WHERE id = ?', (legacy['id'],))
        _, history = self.request('/api/vendas-rapidas')
        old = next(sale for sale in history if sale['id'] == legacy['id'])
        self.assertEqual((old['subtotal_bruto'], old['desconto_valor'], old['valor_vendido']), (100, 0, 100))


    def test_administrador_cadastra_e_lista_usuarios(self):
        status, created = self.request('/api/usuarios', 'POST', {
            'nome': 'Vendedor Loja G1', 'login': 'vendedor.g1',
            'senha': 'senha-segura', 'perfil': 'vendedor',
        })
        self.assertEqual(status, 201)
        self.assertIn('id', created)
        _, users = self.request('/api/usuarios')
        self.assertTrue(any(user['login'] == 'vendedor.g1' for user in users))

    def test_financeiro_concilia_pagamentos_mistos_e_restringe_acesso(self):
        today = date.today().isoformat()
        old_day = (date.today() - timedelta(days=20)).isoformat()
        legacy = self.document('financeiro-legado')
        legacy.update({
            'tipo': 'Pedido', 'data': today, 'prazoEntrega': today, 'total': 100,
            'cliente': {'nome': 'Maria Financeiro'},
            'items': [{'desc': 'Adesivos', 'qtd': 1, 'valor': 100}],
            'pagamentos': [{'valor': 20, 'forma': 'PIX'}, {'valor': 30, 'forma': 'Link de pagamento'}],
        })
        self.request('/api/documentos', 'POST', legacy)
        _, structured = self.request('/api/pedidos', 'POST', {
            'data_pedido': today, 'itens': [{'descricao': 'Banner', 'quantidade': 1, 'valor_unitario': 80}],
        })
        self.request(f"/api/pagamentos/{structured['id']}", 'POST', {'valor': 25, 'forma_pagamento': 'link_pagamento'})
        self.request(f"/api/pagamentos/{structured['id']}", 'POST', {'valor': 10, 'forma_pagamento': 'dinheiro'})
        quick = self.legacy_quick_sale({
            'descricao': 'Cópias', 'valor_vendido': 40, 'valor_pago': 10,
            'cliente_nome': 'Cliente Balcão', 'loja': 'Loja G1', 'forma_pagamento': 'Dinheiro',
            'data_venda': today,
        })
        self.request(f"/api/vendas-rapidas/{quick['id']}/pagamentos", 'POST',
                     {'valor': 15, 'forma_pagamento': 'Link de pagamento'})
        _, quick_details = self.request(f'/api/dashboard/detalhes?tipo=vendas_rapidas&inicio={today}&fim={today}')
        payments = next(item['pagamentos'] for item in quick_details['itens'] if item['id'] == quick['id'])
        self.assertEqual({payment['forma']: payment['valor'] for payment in payments},
                         {'Dinheiro': 10, 'Link de pagamento': 15})
        _, cancelled = self.request('/api/vendas-rapidas', 'POST', {
            'descricao': 'Cancelada', 'valor_vendido': 9, 'valor_pago': 9,
            'loja': 'Loja G1', 'forma_pagamento': 'PIX', 'data_venda': today,
        })
        self.request(f"/api/vendas-rapidas/{cancelled['id']}/cancelar", 'POST',
                     {'login': 'admin', 'senha': 'senha-segura', 'motivo': 'Teste'})
        old = self.legacy_quick_sale({
            'descricao': 'Pedido antigo pendente', 'valor_vendido': 13, 'valor_pago': 0,
            'loja': 'Loja G1', 'data_venda': old_day,
        })
        self.assertEqual(old['saldo'], 13)

        _, report = self.request(f'/api/financeiro?inicio={today}&fim={today}')
        self.assertEqual(report['resumo'], {
            'lancamentos': 3, 'valor_pedidos': 180, 'valor_vendas_rapidas': 40,
            'recebido': 110, 'a_receber_periodo': 110, 'a_receber_geral': 123,
        })
        self.assertEqual({row['forma']: row['total'] for row in report['por_forma']},
                         {'PIX': 20, 'Dinheiro': 20, 'Link de pagamento': 70})
        _, link = self.request(f'/api/financeiro?inicio={today}&fim={today}&forma=Link%20de%20pagamento')
        self.assertEqual((link['resumo']['recebido'], link['resumo']['lancamentos']), (70, 3))
        self.assertEqual(sum(item['recebido_filtro'] for item in link['dados']), 70)
        _, search = self.request('/api/financeiro?busca=Maria%20Financeiro&forma=PIX')
        self.assertEqual((search['total'], search['resumo']['recebido'], search['dados'][0]['saldo']), (1, 20, 50))
        _, paged = self.request('/api/financeiro?por_pagina=2&pagina=2')
        self.assertEqual((paged['total'], paged['total_paginas'], len(paged['dados'])), (4, 2, 2))

        _, payments = self.request(f"/api/pagamentos/{structured['id']}")
        to_cancel = next(item for item in payments if item['forma_pagamento'] == 'link_pagamento')
        self.request(f"/api/pagamentos/{to_cancel['id']}/cancelar", 'POST',
                     {'motivo_cancelamento': 'Lançamento incorreto'})
        _, corrected = self.request('/api/financeiro?forma=Link%20de%20pagamento')
        self.assertEqual((corrected['resumo']['recebido'], corrected['total']), (45, 2))
        self.assertEqual(corrected['resumo']['a_receber_geral'], 148)

        self.auth.create_user('Atendente', 'atendente.financeiro', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('atendente.financeiro', 'senha-segura')
        with self.assertRaises(HTTPError) as forbidden:
            self.request('/api/financeiro')
        self.assertEqual(forbidden.exception.code, 403)

    def test_documento_parcelas_em_dias_diferentes_conciliam_dashboard_e_financeiro(self):
        today = datetime.now(ZoneInfo('America/Sao_Paulo')).date()
        old_day = (today - timedelta(days=2)).isoformat()
        current_day = today.isoformat()
        doc = self.document('pedido-parcelado')
        doc.update({'tipo': 'Pedido', 'data': old_day, 'prazoEntrega': current_day,
                    'total': 100, 'pagamentos': [{'valor': 40, 'forma': 'PIX'}]})
        _, saved = self.request('/api/documentos', 'POST', doc)
        self.assertEqual(payment_date(saved['pagamentos'][0]['registradoEm']), current_day)

        # Simula uma parcela já registrada no dia anterior, sem depender do relógio do teste.
        saved['pagamentos'][0]['registradoEm'] = old_day + 'T15:00:00-03:00'
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE registros SET dados_json=? WHERE id=?',
                               (json.dumps(saved), saved['id']))
        _, previous = self.request('/api/documentos')
        previous = previous[0]
        previous['pagamentos'].append({'valor': 60, 'forma': 'Dinheiro',
                                       'registradoEm': '2000-01-01T00:00:00Z'})
        _, updated = self.request('/api/documentos', 'POST', previous)
        self.assertEqual([payment_date(p['registradoEm']) for p in updated['pagamentos']],
                         [old_day, current_day])
        self.assertEqual([p['valor'] for p in updated['pagamentos']], [40, 60])
        _, edited = self.request('/api/documentos', 'POST', {**updated, 'status': 'Produção'})
        self.assertEqual(edited['pagamentos'], updated['pagamentos'])

        for day, gross, receipt in ((old_day, 100, 40), (current_day, 0, 60)):
            period = f'inicio={day}&fim={day}'
            _, dashboard = self.request(f'/api/dashboard?{period}')
            self.assertEqual((dashboard['valor_pedidos_total'], dashboard['total_vendido'],
                              dashboard['valores_a_receber']), (receipt, receipt, 0))
            self.assertEqual(dashboard['vendas_por_dia'], [{'data': day, 'total': receipt}])
            _, details = self.request(f'/api/dashboard/detalhes?tipo=recebido&{period}')
            self.assertEqual((details['itens'][0]['valor_pago'], details['itens'][0]['datas_pagamento']),
                             (receipt, [day]))
            _, order_receipts = self.request(f'/api/dashboard/detalhes?tipo=pedidos_recebidos&{period}')
            self.assertEqual((order_receipts['itens'][0]['valor_pago'], order_receipts['itens'][0]['datas_pagamento']),
                             (receipt, [day]))
            _, report = self.request(f'/api/financeiro?{period}')
            self.assertEqual((report['resumo']['valor_pedidos'], report['resumo']['recebido']),
                             (gross, receipt))
            self.assertEqual(report['dados'][0]['pagamentos_periodo'][0]['data'], day)

    def test_pagamentos_estruturados_e_vendas_rapidas_usam_dia_do_recebimento(self):
        today = datetime.now(ZoneInfo('America/Sao_Paulo')).date()
        old_day = (today - timedelta(days=2)).isoformat()
        current_day = today.isoformat()
        _, order = self.request('/api/pedidos', 'POST', {
            'data_pedido': old_day, 'valor_pago': 25, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Banner', 'quantidade': 1, 'valor_unitario': 50}],
        })
        sale = self.legacy_quick_sale({
            'data_venda': old_day, 'descricao': 'Cópias', 'valor_vendido': 20,
            'valor_pago': 10, 'forma_pagamento': 'PIX', 'loja': 'Loja G1',
        })
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE pagamentos SET data_pagamento=? WHERE pedido_id=?', (old_day, order['id']))
            connection.execute('UPDATE vendas_rapidas_pagamentos SET criado_em=? WHERE venda_rapida_id=?',
                               (old_day + 'T15:00:00-03:00', sale['id']))
        self.request(f"/api/pagamentos/{order['id']}", 'POST', {'valor': 25, 'forma_pagamento': 'PIX'})
        self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos", 'POST',
                     {'valor': 10, 'forma_pagamento': 'PIX'})
        _, detail = self.request(f"/api/pedidos/{order['id']}")
        self.assertEqual(sorted(p['data_pagamento'] for p in detail['pagamentos']), [old_day, current_day])
        _, quick_payments = self.request(f"/api/vendas-rapidas/{sale['id']}/pagamentos")
        self.assertEqual(sorted(payment_date(p['criado_em']) for p in quick_payments), [old_day, current_day])
        for day in (old_day, current_day):
            period = f'inicio={day}&fim={day}'
            dashboard = self.request(f'/api/dashboard?{period}')[1]
            report = self.request(f'/api/financeiro?{period}')[1]
            self.assertEqual((dashboard['total_vendido'], report['resumo']['recebido']), (35, 35))
            self.assertEqual((dashboard['valor_pedidos_total'], dashboard['vendas_rapidas_total']),
                             (25, 20) if day == old_day else (25, 0))
            _, order_receipts = self.request(f'/api/dashboard/detalhes?tipo=pedidos_recebidos&{period}')
            self.assertEqual([(item['id'], item['valor_pago'], item['datas_pagamento'])
                              for item in order_receipts['itens']], [(order['id'], 25, [day])])
            self.assertEqual((report['resumo']['valor_pedidos'], report['resumo']['valor_vendas_rapidas']),
                             (50, 20) if day == old_day else (0, 0))

    def test_fuso_de_pagamento_usa_dia_da_loja(self):
        self.assertEqual(payment_date('2026-10-02T01:30:00+00:00'), '2026-10-01')
        self.assertEqual(payment_date('2026-10-02T01:30:00'), '2026-10-01')

    def test_financeiro_valida_periodo_e_nao_expoe_sem_login(self):
        _, order = self.request('/api/pedidos', 'POST', {
            'valor_pago': 12, 'forma_pagamento': 'PIX',
            'itens': [{'descricao': 'Impressão', 'quantidade': 1, 'valor_unitario': 20}],
        })
        _, filtered = self.request('/api/financeiro?forma=PIX')
        self.assertEqual((filtered['dados'][0]['id'], filtered['resumo']['recebido'],
                          filtered['dados'][0]['saldo']), (order['id'], 12, 8))
        with self.assertRaises(HTTPError) as invalid:
            self.request('/api/financeiro?inicio=2026-10-02&fim=2026-10-01')
        self.assertEqual(invalid.exception.code, 400)
        self.token = 'sessao-invalida'
        with self.assertRaises(HTTPError) as unauthenticated:
            self.request('/api/financeiro')
        self.assertEqual(unauthenticated.exception.code, 401)

    def test_saida_do_caixa_registra_login_e_aparece_no_financeiro(self):
        today = datetime.now(ZoneInfo('America/Sao_Paulo')).date().isoformat()
        older = (date.fromisoformat(today) - timedelta(days=40)).isoformat()
        admin_token = self.token
        isaac_id = self.auth.create_user('Isaac', 'isaac', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('isaac', 'senha-segura')
        for invalid in (
            {'categoria': 'Outro', 'descricao': 'Copo descartável', 'valor': 10},
            {'categoria': 'Material Loja', 'descricao': '  ', 'valor': 10},
            {'categoria': 'Material Loja', 'descricao': 'Copo descartável', 'valor': 0},
            {'categoria': 'Material Loja', 'descricao': 'Copo descartável', 'valor': 10.999},
        ):
            with self.subTest(invalid=invalid), self.assertRaises(HTTPError) as error:
                self.request('/api/saidas', 'POST', invalid)
            self.assertEqual(error.exception.code, 400)
        status, first = self.request('/api/saidas', 'POST', {
            'categoria': 'Material Loja', 'descricao': '  Copo descartável  ', 'valor': 10,
            'usuario_id': 'falso', 'usuario_nome': 'Outro', 'data_saida': older,
        })
        self.assertEqual(status, 201)
        self.assertEqual((first['usuario_id'], first['usuario_nome'], first['data_saida'],
                          first['descricao'], first['valor']),
                         (isaac_id, 'Isaac', today, 'Copo descartável', 10))
        _, dashboard = self.request(f'/api/dashboard?inicio={older}&fim={older}')
        self.assertEqual(dashboard['saidas_hoje'], 10)
        with self.assertRaises(HTTPError) as forbidden:
            self.request('/api/financeiro/saidas')
        self.assertEqual(forbidden.exception.code, 403)
        with self.assertRaises(HTTPError) as no_history:
            self.request('/api/saidas')
        self.assertEqual(no_history.exception.code, 405)

        self.token = admin_token
        _, second = self.request('/api/saidas', 'POST', {
            'categoria': 'Motoboy', 'descricao': 'Entrega do banner', 'valor': 20.50,
        })
        with sqlite3.connect(self.server.application.settings.database_path) as connection:
            connection.execute('UPDATE saidas_caixa SET data_saida=? WHERE id=?', (older, second['id']))
        self.request(f'/api/usuarios/{isaac_id}', 'PUT', {
            'nome': 'Isaac Atualizado', 'login': 'isaac', 'perfil': 'vendedor', 'ativo': True,
        })
        _, report = self.request('/api/financeiro/saidas')
        self.assertEqual(report['resumo'], {'lancamentos': 2, 'total_saidas': 30.5})
        self.assertEqual({item['categoria']: item['total'] for item in report['por_categoria']},
                         {'Material Loja': 10, 'Motoboy': 20.5})
        self.assertEqual({item['id']: item['usuario_nome'] for item in report['dados']},
                         {first['id']: 'Isaac', second['id']: 'Administrador'})
        self.request(f'/api/usuarios/{isaac_id}', 'DELETE')
        _, retained = self.request('/api/financeiro/saidas?busca=isaac')
        self.assertEqual((retained['dados'][0]['usuario_id'], retained['dados'][0]['usuario_nome']),
                         (None, 'Isaac'))
        _, by_category = self.request('/api/financeiro/saidas?categoria=Material%20Loja')
        self.assertEqual([item['descricao'] for item in by_category['dados']], ['Copo descartável'])
        _, by_day = self.request(f'/api/financeiro/saidas?inicio={today}&fim={today}')
        self.assertEqual([item['id'] for item in by_day['dados']], [first['id']])
        _, by_search = self.request('/api/financeiro/saidas?busca=isaac')
        self.assertEqual([item['id'] for item in by_search['dados']], [first['id']])
        _, paged = self.request('/api/financeiro/saidas?por_pagina=1&pagina=2')
        self.assertEqual((paged['total'], paged['total_paginas'], len(paged['dados'])), (2, 2, 1))
        self.assertEqual(self.request('/api/dashboard')[1]['saidas_hoje'], 10)
        self.assertEqual(self.request('/api/financeiro')[1]['resumo']['recebido'], 0)
        initialize(self.server.application.settings.database_path)
        self.assertEqual(self.request('/api/financeiro/saidas')[1]['resumo']['total_saidas'], 30.5)

        for invalid_query in ('categoria=Outro', 'inicio=2026-09-32',
                              'inicio=2026-10-02&fim=2026-10-01'):
            with self.subTest(query=invalid_query), self.assertRaises(HTTPError) as error:
                self.request('/api/financeiro/saidas?' + invalid_query)
            self.assertEqual(error.exception.code, 400)
        self.token = 'sessao-invalida'
        with self.assertRaises(HTTPError) as unauthenticated:
            self.request('/api/saidas', 'POST', {'categoria': 'Fornecedor', 'descricao': 'Papel', 'valor': 30})
        self.assertEqual(unauthenticated.exception.code, 401)

    def test_administrador_edita_e_exclui_usuario(self):
        _, created = self.request('/api/usuarios', 'POST', {
            'nome': 'Vendedor Antigo', 'login': 'vendedor.antigo',
            'senha': 'senha-segura', 'perfil': 'vendedor',
        })
        status, updated = self.request(f"/api/usuarios/{created['id']}", 'PUT', {
            'nome': 'Vendedor Atualizado', 'login': 'vendedor.novo',
            'senha': 'nova-senha-segura', 'perfil': 'vendedor', 'ativo': True,
        })
        self.assertEqual(status, 200)
        self.assertEqual(updated['nome'], 'Vendedor Atualizado')
        token, user = self.auth.login('vendedor.novo', 'nova-senha-segura')
        self.assertEqual(user['id'], created['id'])
        status, body = self.request(f"/api/usuarios/{created['id']}", 'DELETE')
        self.assertEqual(status, 200)
        self.assertTrue(body['ok'])
        self.assertIsNone(self.auth.current(token))

    def test_nao_permite_excluir_ultimo_administrador(self):
        administrator = self.auth.current(self.token)
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/usuarios/{administrator['id']}", 'DELETE')
        self.assertEqual(error.exception.code, 400)

    def test_vendedor_nao_pode_gerenciar_usuarios(self):
        user_id = self.auth.create_user('Vendedor', 'vendedor.usuarios', 'senha-segura', 'vendedor')
        vendor_token, _ = self.auth.login('vendedor.usuarios', 'senha-segura')
        self.token = vendor_token
        with self.assertRaises(HTTPError) as error:
            self.request(f'/api/usuarios/{user_id}', 'PUT', {
                'nome': 'Outro Nome', 'login': 'vendedor.usuarios', 'perfil': 'vendedor', 'ativo': True,
            })
        self.assertEqual(error.exception.code, 403)


    def test_vendedor_precisa_de_autorizacao_administrativa_para_excluir_documento(self):
        _, document = self.request('/api/documentos', 'POST', self.document('documento-protegido'))
        self.auth.create_user('Vendedor', 'vendedor', 'senha-segura', 'vendedor')
        vendor_token, _ = self.auth.login('vendedor', 'senha-segura')
        administrator_token = self.token
        self.token = vendor_token
        with self.assertRaises(HTTPError) as error:
            self.request(f"/api/documentos/{document['id']}", 'DELETE')
        self.assertEqual(error.exception.code, 403)
        self.token = administrator_token
        status, body = self.request(
            f"/api/documentos/{document['id']}/excluir-autorizado", 'POST',
            {'login': 'admin', 'senha': 'senha-segura'},
        )
        self.assertEqual(status, 200)
        self.assertTrue(body['ok'])


    def test_documento_registra_usuario_criador_no_servidor(self):
        _, document = self.request('/api/documentos', 'POST', self.document('documento-com-criador'))
        self.assertEqual(document['criadoPor']['login'], 'admin')

    def test_atendimento_usa_usuario_logado_e_preserva_autoria_em_edicoes(self):
        admin_token = self.token
        attendant_id = self.auth.create_user('Jefferson', 'jefferson', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('jefferson', 'senha-segura')
        budget = self.document('orcamento-jefferson')
        budget['tipo'] = 'Orçamento'
        budget['cliente'] = {'nome': 'Maria', 'vendedor': 'Outro usuário'}
        _, saved_budget = self.request('/api/documentos', 'POST', budget)
        self.assertEqual(saved_budget['cliente']['vendedor'], 'Jefferson')

        order_document = self.document('pedido-jefferson')
        order_document.update({'tipo': 'Pedido', 'status': 'Enviar para produção',
                               'prazoEntrega': (date.today() + timedelta(days=1)).isoformat(),
                               'cliente': {'nome': 'João', 'vendedor': 'Outro usuário'}})
        _, saved_document = self.request('/api/documentos', 'POST', order_document)
        self.assertEqual(saved_document['cliente']['vendedor'], 'Jefferson')

        order_payload = {'vendedor_id': 'usuario-inexistente', 'criado_por': 'usuario-inexistente',
                         'itens': [{'descricao': 'Impressão', 'quantidade': 1, 'valor_unitario': 20}]}
        _, saved_order = self.request('/api/pedidos', 'POST', order_payload)
        self.assertEqual((saved_order['vendedor_id'], saved_order['criado_por']),
                         (attendant_id, attendant_id))
        _, sale = self.request('/api/vendas-rapidas', 'POST', {
            'descricao': 'Xerox', 'valor_vendido': 5, 'valor_pago': 5,
            'vendedor_id': 'usuario-inexistente', 'vendedor': 'Outro usuário',
            'loja': 'Loja G1', 'forma_pagamento': 'PIX',
        })
        self.assertEqual((sale['vendedor_id'], sale['vendedor']), (attendant_id, 'Jefferson'))

        self.token = admin_token
        edited_budget = dict(saved_budget)
        edited_budget['cliente'] = {**saved_budget['cliente'], 'vendedor': 'Administrador'}
        _, edited_budget = self.request('/api/documentos', 'POST', edited_budget)
        self.assertEqual(edited_budget['cliente']['vendedor'], 'Jefferson')
        _, edited_order = self.request(f"/api/pedidos/{saved_order['id']}", 'PUT', order_payload)
        self.assertEqual((edited_order['vendedor_id'], edited_order['criado_por']),
                         (attendant_id, attendant_id))
        _, copied = self.request(f"/api/pedidos/{saved_order['id']}/duplicar", 'POST', {})
        self.assertEqual(copied['vendedor_id'], self.auth.current(admin_token)['id'])
        converted = dict(edited_budget, tipo='Pedido', status='Enviar para produção',
                         prazoEntrega=(date.today() + timedelta(days=1)).isoformat())
        _, converted = self.request('/api/documentos/orcamento-jefferson/converter-pedido',
                                    'POST', converted)
        self.assertEqual(converted['cliente']['vendedor'], 'Administrador')


    def test_atendente_edita_pedido_e_preserva_pagamentos_anteriores(self):
        payload = self.document('pedido-restrito')
        payload.update({'tipo': 'Pedido', 'status': 'Arte-Final', 'prazoEntrega': date.today().isoformat(), 'total': 100, 'valorPago': 0, 'valorRestante': 100, 'items': [{'desc': 'Cartão de visita', 'qtd': 1, 'valor': 100, 'entregaStatus': 'Pendente'}]})
        _, document = self.request('/api/documentos', 'POST', payload)
        self.auth.create_user('Vendedor', 'vendedor.edicao', 'senha-segura', 'vendedor')
        self.token, _ = self.auth.login('vendedor.edicao', 'senha-segura')
        edited = dict(document, cliente={'nome': 'Cliente alterado', 'vendedor': 'Vendedor'},
                      items=[*document['items'], {'desc': 'Adesivo', 'qtd': 1, 'valor': 20, 'entregaStatus': 'Pendente'}],
                      subtotal=120, total=120)
        _, updated = self.request('/api/documentos', 'POST', edited)
        self.assertEqual((updated['number'] if 'number' in updated else updated['numero'],
                          updated['total'], updated['valorRestante'], len(updated['items'])),
                         ('000001', 120, 120, 2))
        self.assertEqual(updated['cliente']['nome'], 'Cliente alterado')
        self.assertEqual(updated['cliente']['vendedor'], 'Administrador')
        self.assertEqual(updated['criadoPor'], document['criadoPor'])
        allowed = dict(updated)
        allowed.update({'status': 'Disponível para Retirada', 'valorPago': 40, 'valorRestante': 80,
                        'pagamentos': [{'valor': 40, 'forma': 'PIX'}],
                        'items': [{**item, 'entregaStatus': 'Entregue'} for item in updated['items']]})
        _, saved = self.request('/api/documentos', 'POST', allowed)
        self.assertEqual(saved['status'], 'Disponível para Retirada')
        self.assertEqual(saved['valorRestante'], 80)
        self.assertEqual(saved['items'][0]['entregaStatus'], 'Entregue')
        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos', 'POST', dict(saved, total=30))
        self.assertEqual(error.exception.code, 400)
        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos', 'POST', dict(saved, pagamentos=[{'valor': 40, 'forma': 'Dinheiro'}]))
        self.assertEqual(error.exception.code, 400)

    def test_pedido_fica_parcialmente_entregue_quando_so_parte_dos_itens_e_entregue(self):
        payload = self.document('pedido-entrega-parcial')
        payload.update({
            'tipo': 'Pedido', 'status': 'Produção', 'prazoEntrega': date.today().isoformat(),
            'items': [
                {'desc': 'Cartão de visita', 'qtd': 1, 'valor': 30, 'entregaStatus': 'Entregue'},
                {'desc': 'Banner', 'qtd': 1, 'valor': 70, 'entregaStatus': 'Pendente'},
            ],
        })
        _, saved = self.request('/api/documentos', 'POST', payload)
        self.assertEqual(saved['status'], 'Parcialmente Entregue')


    def test_pedido_so_pode_ser_retirado_sem_saldo_pendente(self):
        payload = self.document('pedido-saldo-pendente')
        payload.update({
            'tipo': 'Pedido', 'status': 'Entregue', 'total': 100,
            'prazoEntrega': date.today().isoformat(),
            'valorPago': 0, 'valorRestante': 100,
        })
        with self.assertRaises(HTTPError) as error:
            self.request('/api/documentos', 'POST', payload)
        self.assertEqual(error.exception.code, 400)

        payload['pagamentos'] = [{'valor': 100, 'forma': 'PIX'}]
        _, saved = self.request('/api/documentos', 'POST', payload)
        self.assertEqual(saved['status'], 'Entregue')
        self.assertEqual(saved['valorRestante'], 0)


class MigrationTestCase(unittest.TestCase):
    def test_migracao_m2_unitario_preserva_produtos_antigos_e_reverte_sem_uso(self):
        from backend.migrations import square_meter_unit_v021
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'catalogo.db'
            initialize(path)
            with sqlite3.connect(path) as connection:
                connection.execute("INSERT INTO categorias (id,nome) VALUES ('c','Categoria')")
                connection.execute("INSERT INTO produtos (id,categoria_id,nome,unidade_venda,preco_padrao,preco_minimo) VALUES ('antigo','c','Produto antigo','metro_quadrado',100,69.9)")
                connection.execute("INSERT INTO produtos (id,categoria_id,nome,unidade_venda,preco_padrao,preco_minimo) VALUES ('novo','c','Produto novo','metro_quadrado_unitario',100,69.9)")
                self.assertEqual(connection.execute('PRAGMA foreign_key_check').fetchall(), [])
                with self.assertRaises(ValueError):
                    square_meter_unit_v021.downgrade(connection)
                connection.execute("DELETE FROM produtos WHERE id='novo'")
                connection.execute('PRAGMA foreign_keys=OFF')
                square_meter_unit_v021.downgrade(connection)
                self.assertEqual(connection.execute("SELECT id, unidade_venda, preco_minimo FROM produtos WHERE id='antigo'").fetchone(),
                                 ('antigo', 'metro_quadrado', 69.9))
    def test_migracao_inicia_apos_maior_numero_existente(self):
        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / "legado.db"
            connection = sqlite3.connect(database_path)
            connection.execute(
                """
                CREATE TABLE registros (
                    id TEXT PRIMARY KEY, categoria TEXT NOT NULL, numero TEXT NOT NULL,
                    cliente TEXT, status TEXT, atualizado_em TEXT NOT NULL, dados_json TEXT NOT NULL
                )
                """
            )
            connection.executemany(
                "INSERT INTO registros VALUES (?, ?, ?, '', '', '', ?)",
                [
                    ("orcamento-legado", "documento", "000007", '{"tipo":"Orçamento"}'),
                    ("pedido-legado", "documento", "000021", '{"tipoDocumento":"Pedido"}'),
                    ("os-legado", "os", "000003", '{}'),
                ],
            )
            connection.commit()
            connection.close()

            initialize(database_path)
            connection = sqlite3.connect(database_path)
            sequences = dict(connection.execute("SELECT tipo, proximo_numero FROM sequencias"))
            connection.close()

        self.assertEqual(sequences, {"orcamento": 8, "pedido": 22, "os": 4})


if __name__ == "__main__":
    unittest.main()
