from __future__ import annotations

import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend.app import Application
from backend.auth import AuthService
from backend.config import Settings
from backend.frontend_routes import FRONTEND_PATHS
from backend.wsgi import WsgiApplication


class FrontendRoutesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        settings = Settings(root, root / 'test.db', Path(__file__).resolve().parent.parent,
                            '127.0.0.1', 0, 6291456)
        self.application = Application(settings)
        self.wsgi = WsgiApplication(self.application)
        self.server = self.application.create_server()
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = 'http://127.0.0.1:%s' % self.server.server_port
        auth = AuthService(settings.database_path)
        self.tokens = {}
        for role in ('administrador', 'vendedor'):
            auth.create_user('Teste', role, 'senha-temporaria', role)
            self.tokens[role] = auth.login(role, 'senha-temporaria')[0]

    def tearDown(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()
        self.temp.cleanup()

    def wsgi_request(self, path, token=None, query=''):
        response = {}
        def start(status, headers):
            response.update(status=int(status.split()[0]), headers=dict(headers))
        content = b''.join(self.wsgi({
            'REQUEST_METHOD': 'GET', 'PATH_INFO': path, 'wsgi.input': io.BytesIO(),
            'QUERY_STRING': query,
            'HTTP_COOKIE': 'publigraf_session=' + (token or ''),
        }, start))
        return response['status'], response['headers'], content

    def test_all_routes_serve_identical_html_in_both_servers(self):
        original = (self.application.settings.static_dir / 'orcamento-publigraf.html').read_bytes()
        for path in FRONTEND_PATHS:
            for requested in (path, path.rstrip('/') + '/'):
                with self.subTest(path=requested):
                    status, headers, content = self.wsgi_request(requested)
                    self.assertEqual(status, 200)
                    self.assertIn('text/html', headers['Content-Type'])
                    self.assertEqual(content, original)
                    with urlopen(self.url + requested, timeout=2) as response:
                        self.assertEqual(response.status, 200)
                        self.assertEqual(response.read(), original)

    def test_old_production_url_redirects_without_losing_query(self):
        from urllib.request import HTTPRedirectHandler, build_opener
        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                return None
        opener = build_opener(NoRedirect())
        for path in ('/producao', '/producao/'):
            for query in ('', 'busca=123&filtro=entregue'):
                expected = '/kanban' + ('?' + query if query else '')
                status, headers, content = self.wsgi_request(path, query=query)
                self.assertEqual(status, 308)
                self.assertEqual(headers['Location'], expected)
                self.assertEqual(content, b'')
                with self.assertRaises(HTTPError) as error:
                    opener.open(self.url + path + ('?' + query if query else ''), timeout=2)
                self.assertEqual(error.exception.code, 308)
                self.assertEqual(error.exception.headers['Location'], expected)
                with urlopen(self.url + path + ('?' + query if query else ''), timeout=2) as response:
                    self.assertEqual(response.geturl(), self.url + expected)
                    self.assertEqual(response.status, 200)

    def test_static_and_unknown_paths_do_not_become_html(self):
        status, headers, content = self.wsgi_request('/assets/js/frontend-routes.js')
        self.assertEqual(status, 200)
        self.assertNotIn('text/html', headers['Content-Type'])
        self.assertIn(b'publigrafRouter', content)
        for path, expected in (('/rota-inexistente', 404), ('/assets/js/ausente.js', 404),
                               ('/backend/app.py', 403), ('/../backend/app.py', 403)):
            with self.subTest(path=path):
                self.assertEqual(self.wsgi_request(path)[0], expected)
                with self.assertRaises(HTTPError) as error:
                    urlopen(self.url + path, timeout=2)
                self.assertEqual(error.exception.code, expected)

    def test_api_authentication_and_permissions_are_preserved(self):
        for path, role, expected in (
            ('/api/health', None, 200), ('/api/auth/me', None, 401),
            ('/api/pedidos', None, 401), ('/api/pedidos', 'vendedor', 200),
            ('/api/usuarios', 'vendedor', 403), ('/api/financeiro', 'vendedor', 403),
            ('/api/usuarios', 'administrador', 200), ('/api/financeiro', 'administrador', 200),
            ('/api/rota-inexistente', 'administrador', 404),
        ):
            with self.subTest(path=path, role=role):
                token = self.tokens.get(role)
                status, headers, content = self.wsgi_request(path, token)
                self.assertEqual(status, expected)
                self.assertIn('application/json', headers['Content-Type'])
                json.loads(content)
                request = Request(self.url + path, headers={'Cookie': 'publigraf_session=' + (token or '')})
                try:
                    with urlopen(request, timeout=2) as response:
                        self.assertEqual(response.status, expected)
                        json.loads(response.read())
                except HTTPError as error:
                    self.assertEqual(error.code, expected)
                    json.loads(error.read())

    def test_assets_are_absolute_for_trailing_slash_routes(self):
        from html.parser import HTMLParser
        assets = []
        class Parser(HTMLParser):
            def handle_starttag(self, tag, attrs):
                for name, value in attrs:
                    if name in ('src', 'href') and value and 'assets/' in value:
                        assets.append(value)
        Parser().feed((self.application.settings.static_dir / 'orcamento-publigraf.html').read_text())
        self.assertTrue(assets)
        self.assertTrue(all(path.startswith('/assets/') for path in assets))


if __name__ == '__main__':
    unittest.main()
