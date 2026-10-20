"""Executa navegador e API no mesmo ambiente, com SQLite e sessão descartáveis."""
import json
import os
import subprocess
import tempfile
from pathlib import Path
from tests.test_api import ApiTestCase


def main():
    test = ApiTestCase()
    test.setUp()
    try:
        category = test.request('/api/categorias', 'POST', {'nome': 'Teste linear'})[1]
        products = []
        for name, unit, width, price in [
            ('Faixa A', 'metro_linear', 27, 90), ('Faixa B', 'metro_linear', 60, 150),
            ('Peça', 'unidade', None, 10), ('Metro antigo', 'metro', None, 90),
            ('Banner', 'metro_quadrado', None, 100),
        ]:
            products.append(test.request('/api/produtos', 'POST', {
                'nome': name, 'categoria_id': category['id'], 'unidade_venda': unit,
                'largura_faixa_cm': width, 'preco_padrao': price, 'preco_minimo': 45, 'ativo': True,
            })[1])
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Path(tmp) / 'fixture.json'
            fixture.write_text(json.dumps({'base': test.base_url, 'token': test.token, 'products': products}))
            subprocess.run(['node', 'tests/test_linear_meter_ui.cjs'],
                           env={**os.environ, 'LINEAR_FIXTURE': str(fixture)}, check=True)
    finally:
        test.tearDown()


if __name__ == '__main__':
    main()
