/* Executar com Node e Playwright instalados somente no ambiente de testes.
 * node tests/test_navigation_browser.cjs
 * PLAYWRIGHT_MODULE e CHROMIUM_EXECUTABLE podem indicar instalações externas.
 * O servidor abaixo usa banco temporário; não acessa o banco de produção.
 */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { resolve } = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const fixture = String.raw`
import tempfile
from pathlib import Path
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server, WSGIRequestHandler
from backend.app import Application
from backend.config import Settings
from backend.auth import AuthService
from backend.wsgi import WsgiApplication
folder = tempfile.TemporaryDirectory(prefix='inova-navigation-')
root = Path(folder.name)
settings = Settings(root, root/'test.db', Path.cwd(), '127.0.0.1', 0, 6291456)
application = Application(settings)
auth = AuthService(settings.database_path)
for role in ('administrador', 'vendedor', 'producao'):
    auth.create_user('Teste '+role, role, 'senha-temporaria', role)
wsgi = WsgiApplication(application)
def fixture(environ, start):
    if environ['PATH_INFO'] == '/__test_login':
        query = parse_qs(environ.get('QUERY_STRING', ''))
        token, _ = auth.login(query.get('role', ['administrador'])[0], 'senha-temporaria')
        start('302 Found', [('Set-Cookie', 'publigraf_session='+token+'; Path=/; HttpOnly; SameSite=Lax'),
                            ('Location', query.get('route', ['/dashboard'])[0])])
        return [b'']
    return wsgi(environ, start)
class Quiet(WSGIRequestHandler):
    def log_message(self, *args): pass
server = make_server('127.0.0.1', 0, fixture, handler_class=Quiet)
print(server.server_port, flush=True)
server.serve_forever()
`;

(async () => {
  const server = spawn(process.env.PYTHON || 'python', ['-u', '-c', fixture], {
    cwd: resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let browser;
  const checks = [];
  const errors = [];
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', data => resolve(Number(data.toString().trim())));
      server.stderr.on('data', data => process.stderr.write(data));
      server.once('exit', code => reject(new Error('Fixture encerrou: ' + code)));
    });
    const base = 'http://127.0.0.1:' + port;
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/Sao_Paulo' });
    await context.addInitScript(() => {
      if (location.protocol === 'http:') localStorage.setItem('publigraf_pagina_ativa', 'dashboard');
    });
    context.on('page', tab => tab.on('pageerror', error => errors.push(error.message)));
    const page = await context.newPage();
    const link = (tab, key) => tab.locator(`.sidebar-nav a[data-tab="${key}"]`);
    const routes = [
      ['dashboard', '/dashboard', 'Dashboard', '#dashContent'],
      ['orcamento', '/orcamentos', 'Orçamentos', '#documentView'],
      ['pedido', '/pedidos', 'Pedidos', '#documentView'],
      ['vendas-rapidas', '/venda-rapida', 'Vendas rápidas', '#quickSaleForm'],
      ['producao', '/kanban', 'Kanban', '#productionBoard'],
      ['agenda', '/agenda-pedidos', 'Agenda de pedidos', '.delivery-agenda'],
      ['clientes', '/clientes', 'Clientes', '#catalogForm'],
      ['produtos', '/produtos', 'Produtos e serviços', '#catalogForm'],
      ['financeiro', '/financeiro', 'Financeiro', '#financeFilters'],
      ['usuarios', '/usuarios', 'Usuários', '#userForm'],
    ];
    async function visible(tab, row) {
      const [key, path, title, selector] = row;
      await tab.waitForURL(base + path);
      if (title) await tab.locator('#pageTitle').filter({ hasText: title }).waitFor();
      await tab.locator(selector).waitFor({ state: 'visible' });
      assert.equal(await link(tab, key).getAttribute('aria-current'), 'page');
      if (key === 'pedido' || key === 'orcamento') {
        assert.equal(await tab.locator('#fTipo').inputValue(), key === 'pedido' ? 'Pedido' : 'Orçamento');
      }
    }
    await page.goto(base + '/__test_login');
    await page.locator('#financeMenu').waitFor();
    await page.locator('#usersMenu').waitFor();
    let documents = 0;
    page.on('request', request => { if (request.resourceType() === 'document') documents++; });
    for (const row of routes) {
      await link(page, row[0]).click();
      await visible(page, row);
    }
    assert.equal(documents, 0, 'Menu deve navegar sem recarregar o HTML');
    checks.push('Menu, URL e telas existentes: todos os 10 módulos visíveis, sem recarregar HTML');

    for (const key of ['dashboard', 'pedido', 'producao']) {
      await link(page, key).click();
      await visible(page, routes.find(row => row[0] === key));
    }
    await page.goBack();
    await visible(page, routes.find(row => row[0] === 'pedido'));
    await page.goBack();
    await visible(page, routes[0]);
    await page.goForward();
    await visible(page, routes.find(row => row[0] === 'pedido'));
    await page.goForward();
    await visible(page, routes.find(row => row[0] === 'producao'));
    checks.push('Dashboard → Pedidos → Kanban, Voltar duas vezes e Avançar duas vezes');

    const today = new Date().toISOString().slice(0, 10);
    const created = await page.request.post(base + '/api/documentos', { data: {
      id: 'navigation-order', number: '000001', tipo: 'Pedido', status: 'Enviar para produção',
      data: today, prazoEntrega: today, cliente: { nome: 'Cliente de teste isolado' },
      items: [{ desc: 'Item de teste isolado', qtd: 1, valor: 100 }],
      total: 100, valorPago: 0, valorRestante: 100,
    } });
    assert.equal(created.status(), 200);
    await page.locator('#productionRefresh').click();
    const card = page.locator('[data-key="documento:navigation-order"]');
    await card.waitFor();
    const target = page.locator('[data-production-column="Arte-Final"]');
    await card.dragTo(target);
    await target.locator('[data-key="documento:navigation-order"]').waitFor();
    const saved = await (await page.request.get(base + '/api/documentos')).json();
    assert.equal(saved.find(doc => doc.id === 'navigation-order').status, 'Arte-Final');
    const collapse = target.locator('[data-production-toggle]');
    await collapse.click();
    assert.equal(await collapse.getAttribute('aria-expanded'), 'false');
    await collapse.click();
    await target.locator('[data-key="documento:navigation-order"]').click();
    await page.waitForURL(base + '/pedidos');
    await page.locator('#orderDetailBack').waitFor();
    await page.locator('#orderDetailBack').click();
    await visible(page, routes.find(row => row[0] === 'pedido'));
    checks.push('Kanban: arrastar com persistência, recolher/expandir, detalhes e voltar aos Pedidos');

    // Os status retirados do cabeçalho continuam acessíveis sem migrar pedidos.
    const grouped = [
      ['Aprovado', 'Enviar para produção'],
      ['Aguardando Liberação de Produção', 'Enviar para produção'],
      ['Aguardando acabamento', 'Produção'],
      ['Pronto', 'Disponível para Retirada'],
      ['Entregue', 'Entregue'],
    ];
    const preserved = [];
    for (const [status, column] of grouped) {
      const id = 'preserved-' + preserved.length;
      const legacyResponse = await page.request.post(base + '/api/documentos', { data: {
        id, tipo: 'Pedido', status, data: today, prazoEntrega: today,
        cliente: { nome: 'Cliente de teste isolado' },
        items: [{ desc: 'Item preservado', qtd: 1, valor: 50 }],
        total: 50, valorPago: 50, valorRestante: 0, formaPagamento: 'PIX',
      } });
      assert.equal(legacyResponse.status(), 200);
      const legacyOrder = await legacyResponse.json();
      const structuredResponse = await page.request.post(base + '/api/pedidos', { data: {
        status, prazo_entrega: today, valor_pago: 50, forma_pagamento: 'PIX',
        itens: [{ descricao: 'Item preservado', quantidade: 1, valor_unitario: 50 }],
      } });
      assert.equal(structuredResponse.status(), 201);
      const structuredOrder = await structuredResponse.json();
      preserved.push({ status, column, legacy: legacyOrder, structured: structuredOrder });
    }
    const beforeDocuments = await (await page.request.get(base + '/api/documentos')).json();
    await link(page, 'producao').click();
    await page.waitForFunction(() => document.querySelector('.production-board-message')?.textContent === '11 pedidos no quadro');
    assert.deepEqual(await page.locator('.production-column h3').allTextContents(), [
      'Arte-Final', 'Enviar para produção', 'Produção',
      'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue',
    ]);
    async function deliveredCollapsed(tab) {
      const column = tab.locator('[data-production-column="Entregue"]');
      await column.waitFor();
      assert.equal(await column.locator('[data-production-toggle]').getAttribute('aria-expanded'), 'false');
      assert.equal(await column.locator('.production-column-cards').isVisible(), false);
      assert.equal(await column.locator('.production-column-title span').textContent(), '2');
    }
    await deliveredCollapsed(page);
    await page.locator('[data-production-toggle="Entregue"]').click();
    for (const entry of preserved) {
      const column = page.locator(`[data-production-column="${entry.column}"]`);
      const structuredCard = column.locator(`[data-key="pedido:${entry.structured.id}"]`);
      await structuredCard.waitFor();
      await column.locator(`[data-key="documento:${entry.legacy.id}"]`).waitFor();
      if (entry.status !== 'Entregue') {
        assert.match(await structuredCard.textContent(), new RegExp('Status atual: ' + entry.status));
      }
      await structuredCard.click();
      await page.locator('#productionOrderDialog[open]').waitFor();
      assert.match(await page.locator('#productionOrderDialog').textContent(), new RegExp(entry.status));
      await page.locator('.production-detail-close').click();
      const current = await (await page.request.get(base + '/api/pedidos/' + entry.structured.id)).json();
      assert.deepEqual(current, entry.structured, 'Abrir e agrupar não pode alterar status, dados ou histórico');
    }
    assert.deepEqual(await (await page.request.get(base + '/api/documentos')).json(), beforeDocuments);
    await page.reload();
    await deliveredCollapsed(page);
    await page.locator('[data-production-toggle="Entregue"]').click();
    await link(page, 'pedido').click();
    await link(page, 'producao').click();
    await deliveredCollapsed(page);
    const accents = await page.locator('.production-column').evaluateAll(columns => columns.map(column =>
      getComputedStyle(column).getPropertyValue('--production-tint').trim()));
    assert.deepEqual(accents, ['#fff0f8', '#fff3e6', '#eaf2ff', '#fff4df', '#e8f8f7', '#eef7f2']);
    checks.push('Seis colunas com as cores preservadas; dez pedidos nos status removidos/Entregue acessíveis, dados e históricos intactos');
    checks.push('Entregue recolhida ao entrar, após F5 e ao sair/voltar; expansão mostra todos os entregues');

    for (const row of routes) {
      await page.goto(base + row[1]);
      await visible(page, row);
      await page.reload();
      await visible(page, row);
      // Cobre os inicializadores tardios legados (300/450/1000 ms).
      await page.waitForTimeout(1100);
      await visible(page, row);
    }
    checks.push('Acesso direto e F5 em todos os módulos, com localStorage antigo apontando para Dashboard');

    await link(page, 'producao').click();
    const initialURL = page.url();
    await link(page, 'pedido').click({ button: 'right' });
    assert.equal(page.url(), initialURL);
    assert.equal(await link(page, 'pedido').getAttribute('href'), '/pedidos');
    await page.keyboard.press('Escape');
    checks.push('Clique direito preserva a tela e o menu possui href real para nova guia/copiar link');
    for (const options of [{ modifiers: ['Control'] }, { modifiers: ['Shift'] }, { button: 'middle' }]) {
      console.log('Testando abertura em nova aba:', options);
      const [tab] = await Promise.all([
        context.waitForEvent('page'), link(page, 'pedido').click(options),
      ]);
      await visible(tab, routes.find(row => row[0] === 'pedido'));
      assert.equal(page.url(), initialURL);
      assert.equal((await tab.request.get(base + '/api/auth/me')).status(), 200);
      assert.equal((await page.request.get(base + '/api/auth/me')).status(), 200);
      await tab.close();
    }
    const parallel = await context.newPage();
    await parallel.goto(base + '/dashboard');
    await visible(parallel, routes[0]);
    await link(parallel, 'pedido').click();
    await visible(parallel, routes.find(row => row[0] === 'pedido'));
    await page.reload();
    await visible(page, routes.find(row => row[0] === 'producao'));
    assert.equal(parallel.url(), base + '/pedidos');
    checks.push('Ctrl+clique, Shift+clique, clique do meio, abas independentes e sessão compartilhada');

    for (const path of ['/categorias', '/documentos-antigos', '/kanban/']) {
      await parallel.goto(base + path);
      await parallel.locator('#catalogView h2').first().waitFor({ state: 'visible' });
      assert.equal(parallel.url(), base + path.replace(/\/$/, ''));
    }
    checks.push('Rotas auxiliares existentes e normalização de barra final');
    await parallel.goto(base + '/producao/?origem=antiga#quadro');
    await parallel.waitForURL(base + '/kanban?origem=antiga#quadro');
    await deliveredCollapsed(parallel);
    checks.push('/producao redireciona para /kanban preservando parâmetros e fragmento');
    const vendor = await browser.newContext();
    const vendorPage = await vendor.newPage();
    await vendorPage.goto(base + '/__test_login?role=vendedor&route=/financeiro');
    await vendorPage.waitForURL(base + '/dashboard');
    assert.equal((await vendorPage.request.get(base + '/api/financeiro')).status(), 403);
    await vendorPage.goto(base + '/usuarios');
    await vendorPage.waitForURL(base + '/dashboard');
    assert.equal((await vendorPage.request.get(base + '/api/usuarios')).status(), 403);
    assert.equal(await vendorPage.locator('#financeMenu,#usersMenu').count(), 0);
    await vendorPage.goto(base + '/pedidos');
    await visible(vendorPage, routes.find(row => row[0] === 'pedido'));
    await vendorPage.goto(base + '/kanban');
    await deliveredCollapsed(vendorPage);
    const production = await browser.newContext();
    const productionPage = await production.newPage();
    await productionPage.goto(base + '/__test_login?role=producao&route=/kanban');
    await deliveredCollapsed(productionPage);
    await productionPage.locator('[data-production-toggle="Entregue"]').click();
    assert.equal(await productionPage.locator('[data-production-column="Entregue"] .production-card').count(), 2);
    await productionPage.reload();
    await deliveredCollapsed(productionPage);
    checks.push('Estado inicial de Entregue em navegadores novos e perfis Administrador, Vendedor e Produção');
    checks.push('Vendedor: Financeiro/Usuários bloqueados e Pedidos acessível');
    const anonymous = await browser.newContext();
    const anonymousPage = await anonymous.newPage();
    await anonymousPage.goto(base + '/producao');
    await anonymousPage.locator('#loginOverlay').waitFor({ state: 'visible' });
    assert.equal(anonymousPage.url(), base + '/kanban');
    assert.equal((await anonymousPage.request.get(base + '/api/pedidos')).status(), 401);
    checks.push('Sem sessão: acesso direto permanece no login e API retorna 401');
    assert.deepEqual(errors, [], 'Nenhum erro de JavaScript');
    if (process.env.NAVIGATION_SCREENSHOT) {
      await page.screenshot({ path: process.env.NAVIGATION_SCREENSHOT });
    }
    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
