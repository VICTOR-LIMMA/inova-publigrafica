/* Consulta financeira: disponível somente para administradores. */
(function () {
  const forms = ['PIX', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Transferência', 'Boleto', 'Link de pagamento', 'Outro', 'Não informado'];
  const expenseCategories = ['Material Loja', 'Fornecedor', 'Motoboy', 'Adiantamentos'];
  const money = value => Number(value || 0).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const dateBR = value => value ? String(value).split('-').reverse().join('/') : 'Não informada';
  const timeBR = value => value ? new Date(value).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo'}) : '';
  const localISO = value => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  let administrator = false;
  let currentQuery = '';
  let page = 1;
  let requestId = 0;
  let expenseRequestId = 0;

  async function request(query) {
    const response = await fetch('/api/financeiro?' + query);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error?.message || 'Não foi possível carregar o financeiro.');
    return result;
  }

  async function requestExpenses(query) {
    const response = await fetch('/api/financeiro/saidas?' + query);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error?.message || 'Não foi possível carregar as saídas.');
    return result;
  }

  function setPeriod(form, days) {
    if (days === 0) {
      form.elements.inicio.value = '';
      form.elements.fim.value = '';
    } else {
      const end = new Date(), start = new Date();
      start.setDate(end.getDate() - days + 1);
      form.elements.inicio.value = localISO(start);
      form.elements.fim.value = localISO(end);
    }
  }

  function queryFromForm(form) {
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (value && value !== 'todos') query.set(key, String(value).trim());
    }
    return query.toString();
  }

  function summaryCard(label, value, detail = '') {
    return `<div class="finance-card"><span>${label}</span><strong>${money(value)}</strong>${detail ? `<small>${detail}</small>` : ''}</div>`;
  }

  function resultsMarkup(result, method) {
    const summary = result.resumo;
    const maximum = Math.max(1, ...result.por_forma.map(item => Number(item.total) || 0));
    const breakdown = result.por_forma.length
      ? result.por_forma.map(item => `<div class="finance-form-row"><div><strong>${escape(item.forma)}</strong><span>${money(item.total)}</span></div><div class="finance-bar"><span style="width:${Math.min(100, item.total / maximum * 100)}%"></span></div></div>`).join('')
      : '<p class="finance-empty">Nenhum pagamento encontrado nesses filtros.</p>';
    const rows = result.dados.map(item => `<tr>
      <td><strong>${item.tipo === 'pedido' ? `Pedido Nº ${escape(item.numero)}` : 'Venda rápida'}</strong><small>${escape(dateBR(item.data))} · ${escape(item.atendimento)}</small></td>
      <td><strong>${escape(item.cliente)}</strong><small>${escape(item.descricao)}</small></td>
      <td><span class="finance-status is-${escape(item.situacao)}">${({pendente:'Pendente', parcial:'Parcial', quitado:'Quitado'})[item.situacao] || 'Pendente'}</span><small>${escape(item.formas.join(', ') || 'Sem pagamento')}</small></td>
      <td class="finance-number">${money(item.total)}</td>
      <td class="finance-number">${money(item.recebido_filtro)}</td>
      <td class="finance-number">${money(item.saldo)}</td>
    </tr>`).join('');
    return `<div class="finance-summary">
      ${summaryCard('Pedidos lançados', summary.valor_pedidos)}
      ${summaryCard('Vendas rápidas', summary.valor_vendas_rapidas)}
      ${summaryCard(method ? `Recebido por ${escape(method)}` : 'Recebido', summary.recebido, 'Nos lançamentos encontrados')}
      ${summaryCard('A receber nos resultados', summary.a_receber_periodo)}
      ${summaryCard('A receber geral', summary.a_receber_geral, 'Todas as datas, sem os filtros')}
    </div>
    <div class="finance-content">
      <section class="catalog-card finance-breakdown"><h3>Recebimentos por forma</h3><p>Valores registrados nos lançamentos encontrados.</p>${breakdown}</section>
      <section class="catalog-card finance-list"><div class="finance-list-heading"><div><h3>Lançamentos encontrados</h3><p>${result.total} ${result.total === 1 ? 'resultado' : 'resultados'} · Valores a receber consideram o saldo total de cada lançamento.</p></div></div>
        <div class="finance-table-scroll"><table class="finance-table"><thead><tr><th>Lançamento</th><th>Cliente / descrição</th><th>Situação / formas</th><th>Total</th><th>${method ? 'Pago nesta forma' : 'Pago'}</th><th>A receber</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="finance-empty">Nenhum pedido ou venda rápida encontrado.</td></tr>'}</tbody></table></div>
        <div class="finance-pagination"><button type="button" class="mini-btn" data-finance-page="${result.pagina - 1}" ${result.pagina <= 1 ? 'disabled' : ''}>Anterior</button><span>Página ${result.pagina} de ${result.total_paginas}</span><button type="button" class="mini-btn" data-finance-page="${result.pagina + 1}" ${result.pagina >= result.total_paginas ? 'disabled' : ''}>Próxima</button></div>
      </section>
    </div>`;
  }

  async function load(nextPage = 1) {
    const form = document.getElementById('financeFilters');
    const target = document.getElementById('financeResults');
    if (!form || !target) return;
    if (form.elements.inicio.value && form.elements.fim.value && form.elements.inicio.value > form.elements.fim.value) {
      target.textContent = 'A data inicial não pode ser posterior à final.';
      return;
    }
    page = nextPage;
    currentQuery = queryFromForm(form);
    const id = ++requestId;
    target.innerHTML = '<div class="catalog-card loading-state">Carregando relatório...</div>';
    try {
      const query = new URLSearchParams(currentQuery);
      query.set('pagina', page);
      const result = await request(query.toString());
      if (id !== requestId || !target.isConnected) return;
      target.innerHTML = resultsMarkup(result, form.elements.forma.value);
      target.querySelectorAll('[data-finance-page]').forEach(button => button.onclick = () => load(Number(button.dataset.financePage)));
    } catch (error) {
      if (id === requestId && target.isConnected) {
        target.innerHTML = `<div class="catalog-card finance-error" role="alert">${escape(error.message)}</div>`;
      }
    }
  }

  function expenseMarkup(result) {
    const categoryRows = result.por_categoria.map(item => `<div><strong>${escape(item.categoria)}</strong><span>${money(item.total)}</span></div>`).join('');
    const rows = result.dados.map(item => `<tr><td>${escape(dateBR(item.data_saida))}<small>${escape(timeBR(item.criado_em))}</small></td><td>${escape(item.categoria)}</td><td>${escape(item.descricao)}</td><td>${escape(item.usuario_nome)}</td><td class="finance-number">${money(item.valor)}</td></tr>`).join('');
    return `<div class="finance-expense-summary"><div class="finance-card"><span>Saídas encontradas</span><strong>${money(result.resumo.total_saidas)}</strong><small>${result.resumo.lancamentos} ${result.resumo.lancamentos === 1 ? 'lançamento' : 'lançamentos'}</small></div><div class="finance-expense-categories">${categoryRows || '<p class="finance-empty">Nenhuma saída encontrada.</p>'}</div></div>
      <div class="finance-table-scroll"><table class="finance-table finance-expense-table"><thead><tr><th>Data</th><th>Tópico</th><th>Descrição</th><th>Quem lançou</th><th>Valor</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="finance-empty">Nenhuma saída encontrada com esses filtros.</td></tr>'}</tbody></table></div>
      <div class="finance-pagination"><button type="button" class="mini-btn" data-expense-page="${result.pagina - 1}" ${result.pagina <= 1 ? 'disabled' : ''}>Anterior</button><span>Página ${result.pagina} de ${result.total_paginas}</span><button type="button" class="mini-btn" data-expense-page="${result.pagina + 1}" ${result.pagina >= result.total_paginas ? 'disabled' : ''}>Próxima</button></div>`;
  }

  async function loadExpenses(nextPage = 1) {
    const form = document.getElementById('financeExpenseFilters');
    const target = document.getElementById('financeExpenseResults');
    if (!form || !target) return;
    if (form.elements.inicio.value && form.elements.fim.value && form.elements.inicio.value > form.elements.fim.value) {
      target.textContent = 'A data inicial não pode ser posterior à final.';
      return;
    }
    const id = ++expenseRequestId;
    target.innerHTML = '<div class="loading-state">Carregando saídas...</div>';
    try {
      const query = new URLSearchParams(queryFromForm(form));
      query.set('pagina', nextPage);
      const result = await requestExpenses(query.toString());
      if (id !== expenseRequestId || !target.isConnected) return;
      target.innerHTML = expenseMarkup(result);
      target.querySelectorAll('[data-expense-page]').forEach(button => button.onclick = () => loadExpenses(Number(button.dataset.expensePage)));
    } catch (error) {
      if (id === expenseRequestId && target.isConnected) {
        target.innerHTML = `<div class="finance-error" role="alert">${escape(error.message)}</div>`;
      }
    }
  }

  function csvCell(value) {
    let content = String(value ?? '');
    if (/^[\s]*[=+@\-]/.test(content)) content = "'" + content;
    return '"' + content.replaceAll('"', '""') + '"';
  }

  async function exportCSV(button) {
    button.disabled = true;
    button.textContent = 'Preparando arquivo...';
    try {
      const rows = [];
      let next = 1, totalPages;
      do {
        const query = new URLSearchParams(currentQuery);
        query.set('pagina', next);
        query.set('por_pagina', '100');
        const result = await request(query.toString());
        rows.push(...result.dados);
        totalPages = result.total_paginas;
        next += 1;
      } while (next <= totalPages);
      const header = ['Tipo', 'Número', 'Data do pedido/venda', 'Cliente', 'Descrição', 'Atendimento', 'Situação', 'Formas de pagamento', 'Total (R$)', 'Pago na forma filtrada (R$)', 'Saldo (R$)'];
      const line = item => [item.tipo === 'pedido' ? 'Pedido' : 'Venda rápida', item.numero, dateBR(item.data), item.cliente, item.descricao, item.atendimento, item.situacao, item.formas.join(', '), item.total.toFixed(2).replace('.', ','), item.recebido_filtro.toFixed(2).replace('.', ','), item.saldo.toFixed(2).replace('.', ',')].map(csvCell).join(';');
      const csv = '\uFEFF' + [header.map(csvCell).join(';'), ...rows.map(line)].join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = `financeiro-inova-${localISO(new Date())}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      document.getElementById('financeResults').innerHTML = `<div class="catalog-card finance-error" role="alert">${escape(error.message)}</div>`;
    } finally {
      button.disabled = false;
      button.textContent = 'Baixar planilha CSV';
    }
  }

  function showFinance() {
    if (!administrator) return;
    document.querySelector('.topbar').hidden = true;
    document.getElementById('documentView').hidden = true;
    const view = document.getElementById('catalogView');
    view.hidden = false;
    delete view.dataset.resource;
    delete view.dataset.editing;
    view.classList.add('finance-mode');
    document.querySelectorAll('.tab').forEach(tab => tab.classList.remove('active'));
    document.querySelectorAll('.sidebar-nav button').forEach(button => {
      const active = button.id === 'financeMenu';
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.getElementById('pageTitle').textContent = 'Financeiro';
    document.getElementById('pageSubtitle').textContent = 'Pedidos, recebimentos, valores em aberto e saídas';
    const formOptions = forms.map(form => `<option value="${escape(form)}">${escape(form)}</option>`).join('');
    const categoryOptions = expenseCategories.map(category => `<option value="${escape(category)}">${escape(category)}</option>`).join('');
    view.innerHTML = `<section class="catalog-card finance-heading"><div><h2>Financeiro</h2><p>Consulte entradas e saídas de todos os atendimentos. Apenas administradores têm acesso.</p></div><div class="finance-heading-actions"><a class="mini-btn" href="#financeExpenses">Ver saídas</a><button type="button" class="mini-btn" id="financeExport">Baixar planilha CSV</button></div></section>
      <section class="catalog-card finance-filters"><form id="financeFilters" class="finance-filter-grid">
        <label class="finance-search">Buscar pedido, cliente ou produto<input name="busca" type="search" maxlength="120" placeholder="Número do pedido, nome ou descrição"></label>
        <label>Data inicial<input name="inicio" type="date"></label><label>Data final<input name="fim" type="date"></label>
        <label>Forma de pagamento<select name="forma"><option value="">Todas as formas</option>${formOptions}</select></label>
        <label>Tipo<select name="tipo"><option value="todos">Pedidos e vendas rápidas</option><option value="pedido">Somente pedidos</option><option value="venda_rapida">Somente vendas rápidas</option></select></label>
        <label>Situação<select name="situacao"><option value="todos">Todas</option><option value="pendente">Pendente</option><option value="parcial">Parcialmente pago</option><option value="quitado">Quitado</option></select></label>
        <div class="finance-filter-actions"><button class="btn btn-primary" type="submit">Aplicar filtros</button><button class="mini-btn" type="button" id="financeClear">Limpar</button></div>
      </form><div class="finance-shortcuts"><span>Período:</span><button type="button" class="mini-btn" data-finance-days="1">Hoje</button><button type="button" class="mini-btn" data-finance-days="7">7 dias</button><button type="button" class="mini-btn" data-finance-days="30">30 dias</button><button type="button" class="mini-btn" data-finance-days="0">Todas as datas</button></div>
      <p class="finance-note">O período usa a data do pedido ou da venda rápida. Quando um pedido tem várias formas de pagamento, o filtro soma somente os valores pagos na forma escolhida.</p></section>
      <div id="financeResults" aria-live="polite"></div>
      <section class="catalog-card finance-expenses" id="financeExpenses"><h3>Saídas do caixa</h3><p>Histórico detalhado das saídas, com o nome de quem registrou. Sem período selecionado, mostra todas as datas.</p>
        <form id="financeExpenseFilters" class="finance-filter-grid"><label>Buscar descrição ou responsável<input name="busca" type="search" maxlength="120" placeholder="Ex.: copo descartável ou Isaac"></label><label>Data inicial<input name="inicio" type="date"></label><label>Data final<input name="fim" type="date"></label><label>Tópico<select name="categoria"><option value="">Todos os tópicos</option>${categoryOptions}</select></label><div class="finance-filter-actions"><button type="submit" class="btn btn-primary">Filtrar saídas</button><button type="button" class="mini-btn" id="financeExpenseClear">Limpar</button></div></form>
        <div id="financeExpenseResults" aria-live="polite"></div>
      </section>`;
    const filter = view.querySelector('#financeFilters');
    setPeriod(filter, 30);
    filter.onsubmit = event => {event.preventDefault();load()};
    view.querySelector('#financeClear').onclick = () => {filter.reset();setPeriod(filter, 0);load()};
    view.querySelectorAll('[data-finance-days]').forEach(button => button.onclick = () => {setPeriod(filter, Number(button.dataset.financeDays));load()});
    view.querySelector('#financeExport').onclick = event => exportCSV(event.currentTarget);
    const expenseFilter = view.querySelector('#financeExpenseFilters');
    expenseFilter.onsubmit = event => {event.preventDefault();loadExpenses()};
    view.querySelector('#financeExpenseClear').onclick = () => {expenseFilter.reset();loadExpenses()};
    load();
    loadExpenses();
  }

  async function initialize() {
    if (document.getElementById('financeMenu')) return;
    try {
      const response = await fetch('/api/auth/me');
      if (!response.ok) return;
      administrator = (await response.json()).perfil === 'administrador';
    } catch (_) { return; }
    if (!administrator) return;
    const navigation = document.querySelector('.sidebar-nav');
    if (!navigation || document.getElementById('financeMenu')) return;
    const button = document.createElement('button');
    button.id = 'financeMenu';
    button.type = 'button';
    button.dataset.tab = 'financeiro';
    button.innerHTML = '<i data-lucide="wallet-cards"></i><span>Financeiro</span>';
    button.onclick = showFinance;
    navigation.querySelector('[data-tab="dashboard"]')?.after(button);
    window.lucide?.createIcons();
  }

  document.addEventListener('click', event => {
    if (event.target.closest('.tab,.sidebar-nav button:not(#financeMenu)')) {
      document.getElementById('catalogView')?.classList.remove('finance-mode');
    }
  }, true);
  document.addEventListener('DOMContentLoaded', () => {setTimeout(initialize, 300);setTimeout(initialize, 1000)});
  document.addEventListener('publigraf:documents-changed', () => {
    if (document.getElementById('financeResults')?.isConnected && !document.getElementById('catalogView')?.hidden) load(page);
  });
})();
