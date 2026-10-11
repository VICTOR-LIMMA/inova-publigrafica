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
  let currentExpenseQuery = '';
  let currentType = 'todos';
  let page = 1;
  let requestId = 0;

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

  function financeQuery(form) {
    const query = new URLSearchParams();
    const names = form.elements.tipo.value === 'saidas'
      ? ['inicio', 'fim'] : ['inicio', 'fim', 'busca', 'tipo', 'forma', 'situacao'];
    for (const key of names) {
      const value = String(form.elements[key].value || '').trim();
      if (value && value !== 'todos') query.set(key, value);
    }
    return query.toString();
  }

  function expenseQuery(form) {
    const query = new URLSearchParams();
    const names = form.elements.tipo.value === 'saidas'
      ? ['inicio', 'fim', 'busca', 'categoria'] : ['inicio', 'fim'];
    for (const key of names) {
      const value = String(form.elements[key].value || '').trim();
      if (value) query.set(key, value);
    }
    return query.toString();
  }

  function summaryCard(label, value, detail, icon, color, type = '') {
    const interactive = Boolean(type);
    const element = interactive ? 'button' : 'div';
    return `<${element} ${interactive ? `type="button" data-finance-kind="${type}" aria-label="Ver ${label.toLowerCase()}"` : ''} class="finance-card finance-card-${color}${interactive ? ' finance-card-link' : ''}${type === currentType ? ' is-selected' : ''}">
      <span class="finance-card-icon" aria-hidden="true"><i data-lucide="${icon}"></i></span>
      <span class="finance-card-label">${label}</span><strong>${money(value)}</strong><small>${detail}</small>
    </${element}>`;
  }

  function summaryMarkup(result, expenses, method) {
    const summary = result.resumo;
    const expenseSummary = expenses.resumo;
    return `<div class="finance-summary">
      ${summaryCard('Pedidos lançados', summary.valor_pedidos, 'Valor dos pedidos', 'clipboard-list', 'purple', 'pedido')}
      ${summaryCard('Vendas rápidas', summary.valor_vendas_rapidas, 'Valor das vendas rápidas', 'zap', 'pink', 'venda_rapida')}
      ${summaryCard(method ? `Recebido por ${escape(method)}` : 'Recebido', summary.recebido, 'Pagamentos na data selecionada', 'wallet', 'green')}
      ${summaryCard('Saídas', expenseSummary.total_saidas, `${expenseSummary.lancamentos} ${expenseSummary.lancamentos === 1 ? 'lançamento' : 'lançamentos'} no período`, 'arrow-up-right', 'orange', 'saidas')}
    </div><div class="finance-balances">
      <div class="finance-balance"><span>A receber nos resultados</span><strong>${money(summary.a_receber_periodo)}</strong><small>Saldo dos pedidos e vendas encontrados</small></div>
      <div class="finance-balance"><span>A receber geral</span><strong>${money(summary.a_receber_geral)}</strong><small>Todas as datas, sem os filtros</small></div>
    </div>`;
  }

  function resultsMarkup(result, method) {
    const maximum = Math.max(1, ...result.por_forma.map(item => Number(item.total) || 0));
    const breakdown = result.por_forma.length
      ? result.por_forma.map(item => `<div class="finance-form-row"><div><strong>${escape(item.forma)}</strong><span>${money(item.total)}</span></div><div class="finance-bar"><span style="width:${Math.min(100, item.total / maximum * 100)}%"></span></div></div>`).join('')
      : '<p class="finance-empty">Nenhum pagamento encontrado nesses filtros.</p>';
    const rows = result.dados.map(item => `<tr>
      <td><strong>${item.tipo === 'pedido' ? `Pedido Nº ${escape(item.numero)}` : 'Venda rápida'}</strong><small>Venda: ${escape(dateBR(item.data))} · ${escape(item.atendimento)}</small>${item.pagamentos_periodo.length ? `<small>Pagamento: ${escape([...new Set(item.pagamentos_periodo.map(payment => dateBR(payment.data)))].join(', '))}</small>` : ''}</td>
      <td><strong>${escape(item.cliente)}</strong><small>${escape(item.descricao)}</small></td>
      <td><span class="finance-status is-${escape(item.situacao)}">${({pendente:'Pendente', parcial:'Parcial', quitado:'Quitado'})[item.situacao] || 'Pendente'}</span><small>${escape(item.formas.join(', ') || 'Sem pagamento')}</small></td>
      <td class="finance-number">${money(item.total)}</td>
      <td class="finance-number">${money(item.recebido_filtro)}</td>
      <td class="finance-number">${money(item.saldo)}</td>
    </tr>`).join('');
    return `<div class="finance-content">
      <section class="catalog-card finance-breakdown"><h3>Recebimentos por forma</h3><p>Pagamentos registrados no período selecionado.</p>${breakdown}</section>
      <section class="catalog-card finance-list"><div class="finance-list-heading"><div><h3>Lançamentos encontrados</h3><p>${result.total} ${result.total === 1 ? 'resultado' : 'resultados'} · Pedidos do período e pedidos com pagamento no período. O saldo considera o lançamento inteiro.</p></div></div>
        <div class="finance-table-scroll"><table class="finance-table"><thead><tr><th>Lançamento</th><th>Cliente / descrição</th><th>Situação / formas</th><th>Total</th><th>${method ? 'Pago nesta forma' : 'Pago'}</th><th>A receber</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="finance-empty">Nenhum pedido ou venda rápida encontrado.</td></tr>'}</tbody></table></div>
        <div class="finance-pagination"><button type="button" class="mini-btn" data-finance-page="${result.pagina - 1}" ${result.pagina <= 1 ? 'disabled' : ''}>Anterior</button><span>Página ${result.pagina} de ${result.total_paginas}</span><button type="button" class="mini-btn" data-finance-page="${result.pagina + 1}" ${result.pagina >= result.total_paginas ? 'disabled' : ''}>Próxima</button></div>
      </section>
    </div>`;
  }

  function expenseMarkup(result) {
    const categoryRows = result.por_categoria.map(item => `<div><strong>${escape(item.categoria)}</strong><span>${money(item.total)}</span></div>`).join('');
    const rows = result.dados.map(item => `<tr><td>${escape(dateBR(item.data_saida))}<small>${escape(timeBR(item.criado_em))}</small></td><td>${escape(item.categoria)}</td><td>${escape(item.descricao)}</td><td>${escape(item.usuario_nome)}</td><td class="finance-number">${money(item.valor)}</td></tr>`).join('');
    return `<div class="finance-content">
      <section class="catalog-card finance-breakdown"><h3>Saídas por tópico</h3><p>Valores das saídas encontradas.</p><div class="finance-expense-categories">${categoryRows || '<p class="finance-empty">Nenhuma saída encontrada.</p>'}</div></section>
      <section class="catalog-card finance-list"><div class="finance-list-heading"><div><h3>Saídas encontradas</h3><p>${result.total} ${result.total === 1 ? 'lançamento' : 'lançamentos'} · Data, tópico, descrição, responsável e valor.</p></div></div>
        <div class="finance-table-scroll"><table class="finance-table finance-expense-table"><thead><tr><th>Data</th><th>Tópico</th><th>Descrição</th><th>Quem lançou</th><th>Valor</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="finance-empty">Nenhuma saída encontrada com esses filtros.</td></tr>'}</tbody></table></div>
        <div class="finance-pagination"><button type="button" class="mini-btn" data-expense-page="${result.pagina - 1}" ${result.pagina <= 1 ? 'disabled' : ''}>Anterior</button><span>Página ${result.pagina} de ${result.total_paginas}</span><button type="button" class="mini-btn" data-expense-page="${result.pagina + 1}" ${result.pagina >= result.total_paginas ? 'disabled' : ''}>Próxima</button></div>
      </section></div>`;
  }

  function updateFilterVisibility(form) {
    const isExpense = form.elements.tipo.value === 'saidas';
    form.querySelectorAll('[data-finance-entry-field]').forEach(field => {field.hidden = isExpense});
    form.querySelectorAll('[data-finance-expense-field]').forEach(field => {field.hidden = !isExpense});
    form.elements.busca.placeholder = isExpense
      ? 'Descrição, tópico ou quem lançou' : 'Número do pedido, cliente ou produto';
    form.querySelector('[data-finance-search-label]').textContent = isExpense
      ? 'Buscar saída ou responsável' : 'Buscar pedido, cliente ou produto';
  }

  async function load(nextPage = 1) {
    const form = document.getElementById('financeFilters');
    const target = document.getElementById('financeResults');
    if (!form || !target) return;
    if (form.elements.inicio.value && form.elements.fim.value && form.elements.inicio.value > form.elements.fim.value) {
      target.innerHTML = '<div class="catalog-card finance-error" role="alert">A data inicial não pode ser posterior à final.</div>';
      return;
    }
    page = nextPage;
    currentType = form.elements.tipo.value;
    currentQuery = financeQuery(form);
    currentExpenseQuery = expenseQuery(form);
    const id = ++requestId;
    target.innerHTML = '<div class="catalog-card loading-state">Carregando relatório...</div>';
    try {
      const financePage = new URLSearchParams(currentQuery);
      const expensePage = new URLSearchParams(currentExpenseQuery);
      if (currentType === 'saidas') expensePage.set('pagina', page);
      else financePage.set('pagina', page);
      const [result, expenses] = await Promise.all([request(financePage.toString()), requestExpenses(expensePage.toString())]);
      if (id !== requestId || !target.isConnected) return;
      target.innerHTML = summaryMarkup(result, expenses, form.elements.forma.value && currentType !== 'saidas' ? form.elements.forma.value : '')
        + (currentType === 'saidas' ? expenseMarkup(expenses) : resultsMarkup(result, form.elements.forma.value));
      target.querySelectorAll('[data-finance-kind]').forEach(button => button.onclick = () => {
        form.elements.tipo.value = button.dataset.financeKind;
        form.elements.busca.value = '';
        updateFilterVisibility(form);
        load();
      });
      target.querySelectorAll('[data-finance-page]').forEach(button => button.onclick = () => load(Number(button.dataset.financePage)));
      target.querySelectorAll('[data-expense-page]').forEach(button => button.onclick = () => load(Number(button.dataset.expensePage)));
      window.lucide?.createIcons();
    } catch (error) {
      if (id === requestId && target.isConnected) {
        target.innerHTML = `<div class="catalog-card finance-error" role="alert">${escape(error.message)}</div>`;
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
    const label = button.querySelector('span');
    label.textContent = 'Preparando...';
    const expenseMode = currentType === 'saidas';
    const appliedQuery = expenseMode ? currentExpenseQuery : currentQuery;
    const message = document.getElementById('financeExportError');
    if (message) message.textContent = '';
    try {
      const rows = [];
      let next = 1, totalPages;
      do {
        const query = new URLSearchParams(appliedQuery);
        query.set('pagina', next);
        query.set('por_pagina', '100');
        const result = await (expenseMode ? requestExpenses(query.toString()) : request(query.toString()));
        rows.push(...result.dados);
        totalPages = result.total_paginas;
        next += 1;
      } while (next <= totalPages);
      const header = expenseMode
        ? ['Data da saída', 'Tópico', 'Descrição', 'Quem lançou', 'Valor (R$)']
        : ['Tipo', 'Número', 'Data do pedido/venda', 'Datas dos pagamentos no período', 'Cliente', 'Descrição', 'Atendimento', 'Situação', 'Formas de pagamento', 'Total (R$)', 'Pago no período (R$)', 'Saldo (R$)'];
      const line = expenseMode
        ? item => [dateBR(item.data_saida), item.categoria, item.descricao, item.usuario_nome, Number(item.valor).toFixed(2).replace('.', ',')].map(csvCell).join(';')
        : item => [item.tipo === 'pedido' ? 'Pedido' : 'Venda rápida', item.numero, dateBR(item.data), [...new Set(item.pagamentos_periodo.map(payment => dateBR(payment.data)))].join(', '), item.cliente, item.descricao, item.atendimento, item.situacao, item.formas.join(', '), item.total.toFixed(2).replace('.', ','), item.recebido_filtro.toFixed(2).replace('.', ','), item.saldo.toFixed(2).replace('.', ',')].map(csvCell).join(';');
      const csv = '\uFEFF' + [header.map(csvCell).join(';'), ...rows.map(line)].join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = `financeiro-inova-${expenseMode ? 'saidas-' : ''}${localISO(new Date())}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (message) message.textContent = error.message;
    } finally {
      button.disabled = false;
      label.textContent = 'Exportar CSV';
    }
  }

  async function exportPDF(button) {
    const form = document.getElementById('financeFilters');
    if (!administrator || !form || !form.reportValidity()) return;
    const start = form.elements.inicio.value, end = form.elements.fim.value;
    const message = document.getElementById('financeExportError');
    if (message) message.textContent = '';
    if (start && end && start > end) {
      if (message) message.textContent = 'A data inicial não pode ser posterior à final.';
      return;
    }
    const label = button.querySelector('span');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    label.textContent = 'Gerando PDF...';
    const query = new URLSearchParams({inicio: start, fim: end});
    try {
      const response = await fetch('/api/financeiro/relatorio.pdf?' + query);
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error?.message || 'Não foi possível gerar o relatório PDF.');
      }
      if (!response.headers.get('content-type')?.includes('application/pdf')) throw new Error('O servidor não retornou um PDF válido.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `relatorio-financeiro-${start || 'inicio'}-a-${end || localISO(new Date())}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      if (message?.isConnected) message.textContent = error.message;
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      label.textContent = 'Gerar relatório PDF';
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
    document.querySelectorAll('.sidebar-nav [data-tab]').forEach(button => {
      const active = button.id === 'financeMenu';
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.getElementById('pageTitle').textContent = 'Financeiro';
    document.getElementById('pageSubtitle').textContent = 'Pedidos, recebimentos, valores em aberto e saídas';
    document.body.classList.add('finance-active');
    const header = document.querySelector('.app-header');
    if (header && !document.getElementById('financeExport')) {
      const exportButton = document.createElement('button');
      exportButton.id = 'financeExport';
      exportButton.type = 'button';
      exportButton.className = 'mini-btn finance-export-btn';
      exportButton.setAttribute('aria-label', 'Exportar CSV');
      exportButton.title = 'Exportar CSV';
      exportButton.innerHTML = '<i data-lucide="download" aria-hidden="true"></i><span>Exportar CSV</span>';
      exportButton.onclick = () => exportCSV(exportButton);
      header.append(exportButton);
      window.lucide?.createIcons();
    }
    const formOptions = forms.map(form => `<option value="${escape(form)}">${escape(form)}</option>`).join('');
    const categoryOptions = expenseCategories.map(category => `<option value="${escape(category)}">${escape(category)}</option>`).join('');
    view.innerHTML = `<section class="catalog-card finance-filters"><form id="financeFilters" class="finance-filter-grid">
        <label class="finance-search"><span data-finance-search-label>Buscar pedido, cliente ou produto</span><input name="busca" type="search" maxlength="120" placeholder="Número do pedido, cliente ou produto"></label>
        <label>Data inicial<input name="inicio" type="date"></label><label>Data final<input name="fim" type="date"></label>
        <label>Tipo<select name="tipo"><option value="todos">Pedidos e vendas rápidas</option><option value="pedido">Somente pedidos</option><option value="venda_rapida">Somente vendas rápidas</option><option value="saidas">Somente saídas</option></select></label>
        <label data-finance-entry-field>Forma de pagamento<select name="forma"><option value="">Todas as formas</option>${formOptions}</select></label>
        <label data-finance-entry-field>Situação<select name="situacao"><option value="todos">Todas</option><option value="pendente">Pendente</option><option value="parcial">Parcialmente pago</option><option value="quitado">Quitado</option></select></label>
        <label data-finance-expense-field hidden>Tópico da saída<select name="categoria"><option value="">Todos os tópicos</option>${categoryOptions}</select></label>
        <div class="finance-filter-actions"><button class="btn btn-primary" type="submit">Aplicar filtros</button><button class="mini-btn" type="button" id="financeClear">Limpar</button></div>
      </form><div class="finance-shortcuts"><span>Período:</span><button type="button" class="mini-btn" data-finance-days="1">Hoje</button><button type="button" class="mini-btn" data-finance-days="7">7 dias</button><button type="button" class="mini-btn" data-finance-days="30">30 dias</button><button type="button" class="mini-btn" data-finance-days="0">Todas as datas</button></div>
      <p class="finance-note">Pedidos e vendas usam a data da venda; recebido usa a data de cada pagamento, mesmo quando o pedido é antigo. Saídas usam a data da saída. Pagamentos antigos sem data individual usam a data original do pedido.</p></section>
      <div class="finance-report-action"><div><strong>Relatório financeiro consolidado</strong><small>PDF gerencial em 3 páginas com vendas, recebimentos, saídas e pendências. Usa as datas acima, com todos os tipos e formas, independentemente dos outros filtros.</small></div><button type="button" id="financePDF" class="mini-btn"><i data-lucide="file-text" aria-hidden="true"></i><span>Gerar relatório PDF</span></button></div>
      <div id="financeExportError" class="finance-export-error" role="alert" aria-live="polite"></div>
      <div id="financeResults" aria-live="polite"></div>`;
    view.querySelector('#financePDF').onclick = event => exportPDF(event.currentTarget);
    const filter = view.querySelector('#financeFilters');
    setPeriod(filter, 30);
    filter.onsubmit = event => {event.preventDefault();load()};
    filter.elements.tipo.onchange = () => updateFilterVisibility(filter);
    view.querySelector('#financeClear').onclick = () => {filter.reset();setPeriod(filter, 0);updateFilterVisibility(filter);load()};
    view.querySelectorAll('[data-finance-days]').forEach(button => button.onclick = () => {setPeriod(filter, Number(button.dataset.financeDays));load()});
    load();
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
    const button = document.createElement('a');
    button.id = 'financeMenu';
    button.href = '/financeiro';
    button.dataset.tab = 'financeiro';
    button.innerHTML = '<i data-lucide="wallet-cards"></i><span>Financeiro</span>';
    button.onclick = showFinance;
    navigation.querySelector('[data-tab="dashboard"]')?.after(button);
    window.lucide?.createIcons();
  }

  document.addEventListener('click', event => {
    if (event.target.closest('.tab,.sidebar-nav [data-tab]:not(#financeMenu)')) {
      document.getElementById('catalogView')?.classList.remove('finance-mode');
      document.body.classList.remove('finance-active');
    }
  }, true);
  document.addEventListener('DOMContentLoaded', () => {setTimeout(initialize, 300);setTimeout(initialize, 1000)});
  document.addEventListener('publigraf:documents-changed', () => {
    if (document.getElementById('financeResults')?.isConnected && !document.getElementById('catalogView')?.hidden) load(page);
  });
})();
