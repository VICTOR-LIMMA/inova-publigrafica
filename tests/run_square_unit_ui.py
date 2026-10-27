"""Confere a modalidade por unidade em navegador com banco e sessão descartáveis."""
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
        category = test.request('/api/categorias', 'POST', {'nome': 'Teste m² unidade'})[1]
        product = test.request('/api/produtos', 'POST', {
            'nome': 'Peça sob medida', 'categoria_id': category['id'],
            'unidade_venda': 'metro_quadrado_unitario', 'preco_padrao': 100,
            'preco_minimo': 69.9, 'ativo': True,
        })[1]
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / 'fixture.json'
            fixture.write_text(json.dumps({'base': test.base_url, 'token': test.token, 'product': product}))
            subprocess.run(['node', 'tests/test_square_unit_ui.cjs'],
                           env={**os.environ, 'SQUARE_UNIT_FIXTURE': str(fixture)}, check=True)
    finally:
        test.tearDown()


if __name__ == '__main__':
    main()
