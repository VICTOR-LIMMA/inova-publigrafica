"""Execute explicitamente com RUN_BROWSER_TESTS=1 e Playwright/Chromium instalados."""
import os
import subprocess
import unittest
from tests import test_shared_access

@unittest.skipUnless(os.environ.get('RUN_BROWSER_TESTS') == '1', 'Teste opt-in com Chromium')
class SharedAccessBrowserTest(unittest.TestCase):
    def test_two_sessions(self):
        fixture = test_shared_access.SharedAccessTest()
        fixture.setUp()
        try:
            budget = fixture.budget('browser')
            status, _ = fixture.convert('b', budget)
            self.assertEqual(status, 200)
            fixture.budget('browser-click')
            for day in ['2026-10-14','2020-01-01']:
                status, _ = fixture.call('a','/api/vendas-rapidas','POST',{
                    'descricao':'Venda temporária '+day,'valor_vendido':10,'loja':'Loja G1',
                    'forma_pagamento':'PIX','data_venda':day})
                self.assertEqual(status,201)
            env = dict(os.environ, INOVA_TEST_URL=fixture.base_url,
                       INOVA_TOKEN_A=fixture.users['a'][0], INOVA_TOKEN_B=fixture.users['b'][0])
            result = subprocess.run(['node','tests/test_shared_access_ui.cjs'],env=env,capture_output=True,text=True,timeout=90)
            self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        finally:
            fixture.tearDown()
