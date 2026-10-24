/* Indicadores de pedidos e financeiro separados por linha. */
(function () {
  const money = value => Number(value || 0).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const localISO = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const card = (label, value, detail = '') => `<div class="dash-card"><b>${label}</b><strong>${value}</strong>${detail ? `<small>${detail}</small>` : ''}</div>`;
  const sellerColors = ['#6d42f5', '#ff7a00', '#00a6c8', '#e43d89', '#159a74', '#d6a100', '#3266c8', '#d74d3f', '#734eaa', '#5d850c', '#a4438b', '#617080'];
  function sellerPie(items) {
    const sales = items.map(item => ({vendedor: item.vendedor, total: Number(item.total) || 0}))
      .filter(item => Number.isFinite(item.total) && item.total > 0);
    if (!sales.length) return '<div class="seller-pie-layout"><div class="seller-pie seller-pie-empty" role="img" aria-label="Ainda não há vendas pagas neste período"></div><div class="dash-empty">Nenhuma venda paga neste período. Selecione 7 ou 30 dias para ver outros lançamentos.</div></div>';
    const total = sales.reduce((sum, item) => sum + item.total, 0);
    let start = 0;
    const slices = sales.map((item, index) => {
      const end = index === sales.length - 1 ? 100 : start + item.total / total * 100;
      const slice = `${sellerColors[index % sellerColors.length]} ${start.toFixed(4)}% ${end.toFixed(4)}%`;
      start = end;
      return slice;
    });
    const legend = sales.map((item, index) => `<li><span class="seller-pie-swatch" style="background:${sellerColors[index % sellerColors.length]}" aria-hidden="true"></span><span class="seller-pie-name">${escape(item.vendedor)}<small>${(item.total / total * 100).toLocaleString('pt-BR', {maximumFractionDigits: 1})}% do total</small></span><strong>${money(item.total)}</strong></li>`).join('');
    return `<div class="seller-pie-layout"><div class="seller-pie" style="background:conic-gradient(${slices.join(',')})" role="img" aria-label="Distribuição das vendas pagas por atendimento"></div><ul class="seller-pie-legend" aria-label="Valores por atendimento">${legend}</ul></div>`;
  }
  function weeklyTrend(items) {
    const points = items.map(item => ({date: String(item.data || ''), value: Math.max(0, Number(item.total) || 0)}));
    if (points.length !== 7) return '<div class="dash-empty">Não foi possível carregar os últimos sete dias.</div>';
    const peak = Math.max(0, ...points.map(point => point.value));
    const ceiling = peak > 0 ? peak * 1.12 : 1;
    const plotted = points.map((point, index) => ({
      ...point, x: 42 + index * 86, y: 156 - point.value / ceiling * 136,
    }));
    const line = plotted.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y.toFixed(2)}`).join(' ');
    const area = `${line} L 558 156 L 42 156 Z`;
    const dots = plotted.map(point => {
      const label = `${point.date.slice(8)}/${point.date.slice(5, 7)}: ${money(point.value)}`;
      return `<g class="weekly-trend-point" tabindex="0" role="img" aria-label="${escape(label)}" data-date="${escape(point.date)}" data-value="${point.value}" data-x="${point.x}" data-y="${point.y.toFixed(2)}"><circle class="weekly-trend-halo" cx="${point.x}" cy="${point.y.toFixed(2)}" r="11"/><circle class="weekly-trend-dot" cx="${point.x}" cy="${point.y.toFixed(2)}" r="5"/><circle class="weekly-trend-hit" cx="${point.x}" cy="${point.y.toFixed(2)}" r="18"/><title>${escape(label)}</title></g>`;
    }).join('');
    return `<div class="weekly-trend"><div class="weekly-trend-heading"><strong>Últimos 7 dias</strong><span>Recebimentos por data do pagamento · sempre de hoje para trás</span></div><div class="weekly-trend-chart"><div class="weekly-trend-scale" aria-hidden="true"><span>${peak ? money(ceiling) : ''}</span><span>${peak ? money(ceiling / 2) : ''}</span><span>${money(0)}</span></div><div class="weekly-trend-plot"><svg viewBox="0 0 600 180" preserveAspectRatio="none" aria-label="Recebimentos dos últimos sete dias" role="group"><defs><linearGradient id="weeklyTrendFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#6d42f5" stop-opacity=".28"/><stop offset="100%" stop-color="#6d42f5" stop-opacity=".02"/></linearGradient></defs><path class="weekly-trend-grid" d="M 0 20 H 600 M 0 88 H 600 M 0 156 H 600"/><path class="weekly-trend-area" d="${area}"/><path class="weekly-trend-line" d="${line}"/>${dots}</svg><span class="weekly-trend-tooltip" role="status" hidden></span></div></div><div class="weekly-trend-days" aria-hidden="true">${points.map(point => `<span>${escape(point.date.slice(8))}/${escape(point.date.slice(5, 7))}</span>`).join('')}</div></div>`;
  }
  function enableTrendTooltips(content) {
    const tooltip = content.querySelector('.weekly-trend-tooltip');
    content.querySelectorAll('.weekly-trend-point').forEach(point => {
      const show = () => {
        tooltip.textContent = `${point.dataset.date.slice(8)}/${point.dataset.date.slice(5, 7)}: ${money(point.dataset.value)}`;
        tooltip.style.left = `${Math.max(15, Math.min(85, Number(point.dataset.x) / 6))}%`;
        tooltip.style.top = `${Number(point.dataset.y) / 180 * 100}%`;
        tooltip.hidden = false;
        point.classList.add('active');
      };
      const hide = () => { tooltip.hidden = true; point.classList.remove('active'); };
      point.addEventListener('mouseenter', show);
      point.addEventListener('mouseleave', hide);
      point.addEventListener('focus', show);
      point.addEventListener('blur', hide);
      point.addEventListener('click', show);
    });
  }
  window.showRequestedDashboard = async function () {
    const catalogView = document.getElementById('catalogView');
    catalogView.innerHTML = `<div class="catalog-card full"><div class="catalog-head"><h2>Dashboard</h2><div><button class="mini-btn" data-period="1">Hoje</button><button class="mini-btn" data-period="7">7 dias</button><button class="mini-btn" data-period="30">30 dias</button><input type="date" id="dashStart"><input type="date" id="dashEnd"><button class="mini-btn" id="dashApply">Aplicar</button></div></div>
      <dialog id="dashboardExpenseDialog" class="dashboard-expense-dialog" aria-labelledby="dashboardExpenseTitle"><form id="dashboardExpenseForm"><h2 id="dashboardExpenseTitle">Registrar saída de dinheiro</h2><p>O responsável será registrado automaticamente pelo login.</p><label>Tópico<select name="categoria" required><option value="">Selecione o tópico</option><option>Material Loja</option><option>Fornecedor</option><option>Motoboy</option><option>Adiantamentos</option></select></label><label class="dashboard-expense-description" hidden>O que foi pago?<input name="descricao" maxlength="300" placeholder="Ex.: copo descartável" required disabled></label><label>Valor (R$)<input name="valor" type="number" min="0.01" max="1000000000" step="0.01" required></label><small class="dashboard-expense-error" role="alert" hidden></small><div class="dashboard-expense-buttons"><button type="button" class="mini-btn" id="dashExpenseCancel">Cancelar</button><button type="submit" class="btn btn-primary">Salvar saída</button></div></form></dialog>
      <form id="dashboardOrderSearchForm" class="dashboard-order-search" role="search"><label for="dashboardOrderSearch">Buscar pedidos</label><div><input id="dashboardOrderSearch" type="search" placeholder="Nome do cliente ou número do pedido" autocomplete="off" maxlength="100"><button class="mini-btn" type="submit">Buscar</button><button class="mini-btn" id="dashboardOrderSearchClear" type="button" hidden>Limpar</button></div><small>Pesquisa todos os pedidos, independentemente dos filtros de data e status.</small></form>
      <section id="dashboardOrderSearchResults" class="dash-side dashboard-search-results" aria-live="polite" hidden></section>
      <div id="dashContent" class="dash-empty">Carregando dados do dashboard...</div></div>`;
    const searchForm = document.getElementById('dashboardOrderSearchForm');
    const searchInput = document.getElementById('dashboardOrderSearch');
    const searchClear = document.getElementById('dashboardOrderSearchClear');
    const searchResults = document.getElementById('dashboardOrderSearchResults');
    let searchTimer, searchRequest;
    async function searchOrders() {
      const term = searchInput.value.trim();
      searchRequest?.abort();
      searchClear.hidden = !term;
      if (!term) {
        searchResults.hidden = true;
        searchResults.replaceChildren();
        return;
      }
      const request = new AbortController();
      searchRequest = request;
      searchResults.hidden = false;
      searchResults.innerHTML = '<h3>Resultados da pesquisa</h3><div class="loading-state">Buscando pedidos...</div>';
      try {
        const response = await fetch(`/api/dashboard/detalhes?tipo=buscar_pedidos&busca=${encodeURIComponent(term)}`, {signal: request.signal});
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (request !== searchRequest || !searchResults.isConnected) return;
        const items = data.itens || [];
        const rows = items.map(item => `<div class="dashboard-search-row"><div><strong>Pedido Nº ${escape(item.numero)}</strong><span>${escape(item.cliente)}</span></div><div><span class="status-badge">${escape(item.status)}</span><small>Data: ${escape(item.data ? String(item.data).split('-').reverse().join('/') : 'Não informada')}</small></div><strong>${money(item.total)}</strong>${item.origem === 'documento' ? `<button type="button" class="mini-btn" data-open-search-order="${escape(item.numero)}">Abrir pedido</button>` : '<span class="dashboard-search-source">Pedido registrado</span>'}</div>`).join('');
        searchResults.innerHTML = `<h3>Resultados da pesquisa</h3><p>${data.total} ${data.total === 1 ? 'pedido encontrado' : 'pedidos encontrados'}${data.total > items.length ? ` · mostrando os ${items.length} mais recentes` : ''}</p>${rows || '<div class="dash-empty">Nenhum pedido encontrado com esse nome ou número.</div>'}`;
        searchResults.querySelectorAll('[data-open-search-order]').forEach(button => {
          button.onclick = () => window.openOrderDetail?.(button.dataset.openSearchOrder);
        });
      } catch (error) {
        if (error.name === 'AbortError' || request !== searchRequest || !searchResults.isConnected) return;
        searchResults.innerHTML = '<h3>Resultados da pesquisa</h3><div class="dash-empty">Não foi possível buscar os pedidos agora.</div>';
      }
    }
    searchForm.onsubmit = event => {
      event.preventDefault();
      clearTimeout(searchTimer);
      searchOrders();
    };
    searchInput.oninput = () => {
      clearTimeout(searchTimer);
      if (!searchInput.value.trim()) searchOrders();
      else searchTimer = setTimeout(searchOrders, 350);
    };
    searchClear.onclick = () => {
      searchInput.value = '';
      clearTimeout(searchTimer);
      searchOrders();
      searchInput.focus();
    };
    const expenseDialog = document.getElementById('dashboardExpenseDialog');
    const expenseForm = document.getElementById('dashboardExpenseForm');
    const expenseDescription = expenseForm.querySelector('.dashboard-expense-description');
    const expenseError = expenseForm.querySelector('.dashboard-expense-error');
    function openExpenseDialog() {
      expenseForm.reset();
      expenseDescription.hidden = true;
      expenseForm.elements.descricao.disabled = true;
      expenseError.hidden = true;
      expenseDialog.showModal();
      expenseForm.elements.categoria.focus();
    }
    expenseForm.elements.categoria.onchange = () => {
      const chosen = Boolean(expenseForm.elements.categoria.value);
      expenseDescription.hidden = !chosen;
      expenseForm.elements.descricao.disabled = !chosen;
      if (chosen) expenseForm.elements.descricao.focus();
    };
    document.getElementById('dashExpenseCancel').onclick = () => expenseDialog.close();
    expenseForm.onsubmit = async event => {
      event.preventDefault();
      const saveButton = expenseForm.querySelector('button[type="submit"]');
      saveButton.disabled = true;
      expenseError.hidden = true;
      try {
        const response = await fetch('/api/saidas', {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({categoria: expenseForm.elements.categoria.value,
            descricao: expenseForm.elements.descricao.value.trim(), valor: Number(expenseForm.elements.valor.value)}),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || 'Não foi possível registrar a saída.');
        expenseDialog.close();
        await load();
        const feedback = document.getElementById('dashboardExpenseFeedback');
        if (feedback) {
          feedback.textContent = `Saída de ${money(result.valor)} registrada.`;
          feedback.hidden = false;
        }
      } catch (error) {
        expenseError.textContent = error.message;
        expenseError.hidden = false;
      } finally {
        saveButton.disabled = false;
      }
    };
    async function load(days) {
      const content = document.getElementById('dashContent');
      content.className = 'dash-empty';
      content.textContent = 'Carregando dados reais...';
      try {
        let inicio, fim;
        if (days) {
          const end = new Date(), start = new Date();
          start.setDate(end.getDate() - days + 1);
          inicio = localISO(start);fim = localISO(end);
        } else {
          inicio = document.getElementById('dashStart').value;
          fim = document.getElementById('dashEnd').value;
        }
        document.getElementById('dashStart').value = inicio;
        document.getElementById('dashEnd').value = fim;
        window.publigrafDashboardPeriod = {inicio, fim};
        const response = await fetch(`/api/dashboard?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`);
        if (!response.ok) throw new Error();
        const root = await response.json();
        const statusCounts = Object.fromEntries((root.por_status || []).map(item => [item.status, Number(item.total) || 0]));
        const persistentCounts = root.pendencias_gerais || {};
        const budgetCount = Number(root.orcamentos_total) || 0;
        const statusCard = status => Object.hasOwn(persistentCounts, status)
          ? card(status, Number(persistentCounts[status]) || 0, 'todas as datas')
          : card(status, statusCounts[status] || 0);
        const statusCards = [
          card('Orçamentos', budgetCount, root.valor_orcamentos_total === undefined
            ? 'todas as datas'
            : `Valores orçados: ${money(root.valor_orcamentos_total)} · todas as datas`),
          card('Pedidos', Number(root.pedidos_total) || 0),
          statusCard('Arte-Final'),
          card('Enviar para Produção', Number(root.enviar_producao) || 0, 'todas as datas'),
          ...['Produção', 'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue'].map(statusCard),
        ];
        const financialCards = [
          ['Pedidos', root.valor_pedidos_total],
          ['Vendas Rápidas', root.vendas_rapidas_total],
          ['Total Vendido', root.total_vendido],
          ['Pago', root.pago_total],
          ['Valores a Receber', root.valores_a_receber, 'todas as datas'],
          ['Saídas de Hoje', root.saidas_hoje, 'somente hoje'],
        ].filter(([, value]) => value !== undefined).map(([label, value, detail]) =>
          label === 'Saídas de Hoje'
            ? `<div class="dash-card dashboard-expense-card"><b>${label}</b><strong>${money(value)}</strong><div class="dashboard-expense-footer"><small>${detail}</small><button type="button" class="mini-btn" id="dashAddExpense">+ Registrar saída</button></div><span id="dashboardExpenseFeedback" role="status" hidden></span></div>`
            : card(label, money(value), detail));
        const week = root.recebimentos_ultimos_7_dias || [], dailyGoal = Number(root.meta_diaria) || 1000;
        window.publigrafDailyGoal = dailyGoal;
        const dailySales = Number(week[week.length - 1]?.total) || 0;
        content.className = '';
        content.innerHTML = `<div class="dashboard-metrics"><div class="dash-grid dashboard-status-grid">${statusCards.join('')}</div>${financialCards.length ? `<div class="dash-grid dashboard-finance-grid">${financialCards.join('')}</div>` : ''}</div>
        <div class="dashboard-charts"><div class="dash-chart"><div class="dash-chart-head"><h2>Valor pago por data do pagamento</h2><span class="daily-goal-value">${money(dailySales)} de ${money(dailyGoal)}</span></div><div class="daily-goal"><div class="daily-goal-info"><strong>Meta diária</strong><span>Progresso dos pagamentos registrados hoje</span>${root.pode_editar_meta_diaria ? '<button type="button" class="mini-btn daily-goal-edit">Alterar meta</button>' : ''}</div><div class="daily-goal-track" role="progressbar" aria-label="Meta diária de valores pagos" aria-valuemin="0" aria-valuemax="${dailyGoal}" aria-valuenow="${dailySales}"><span style="width:${Math.min(100,dailySales/dailyGoal*100)}%"></span></div><b>${Math.min(100,Math.round(dailySales/dailyGoal*100))}%</b></div>${weeklyTrend(week)}</div>
        <section class="dash-chart dashboard-deliveries" id="dashboardDeliveries" aria-labelledby="dashboardDeliveriesTitle"><div class="dashboard-deliveries-head"><div><h2 id="dashboardDeliveriesTitle">Pedidos do dia</h2><p data-deliveries-date></p><p data-deliveries-count aria-live="polite"></p></div><button type="button" class="mini-btn" data-deliveries-agenda>Ver na Agenda</button></div><div class="dashboard-deliveries-list" data-deliveries-list tabindex="0" role="region" aria-label="Pedidos com entrega hoje"><p class="dash-empty">Carregando pedidos do dia…</p></div></section>
        <section class="dash-chart seller-chart" aria-labelledby="sellerChartTitle"><div class="dash-chart-head"><h2 id="sellerChartTitle">Vendas por atendimento</h2><span class="daily-goal-value">Total: ${money(root.total_vendido)}</span></div><p class="seller-chart-description">Valores pagos em pedidos e vendas rápidas no período selecionado.</p>${sellerPie(root.vendas_por_vendedor || [])}</section></div>
        <div class="catalog-view"><div class="catalog-card"><h2>Pedidos por status</h2><div class="catalog-list">${(root.por_status || []).map(item => `<div class="catalog-item"><strong>${escape(item.status)}</strong><span>${item.total}</span></div>`).join('') || '<div class="dash-empty">Sem pedidos no período.</div>'}</div></div><div class="catalog-card"><h2>Produtos mais vendidos</h2><div class="catalog-list">${(root.produtos_mais_vendidos || []).map(item => `<div class="catalog-item"><strong>${escape(item.descricao)}</strong><span>${item.quantidade}</span></div>`).join('') || '<div class="dash-empty">Sem produtos vendidos no período.</div>'}</div></div></div>`;
        content.querySelector('#dashAddExpense')?.addEventListener('click', openExpenseDialog);
        enableTrendTooltips(content);
        const crm=document.createElement('section');crm.id='commercialDashboard';crm.className='dash-chart';document.getElementById('dashboardDeliveries').parentElement.append(crm);
        window.CommercialFollowup?.mountDashboard();
        window.mountDashboardDeliveries?.();
        const editButton = content.querySelector('.daily-goal-edit');
        if (editButton) editButton.onclick = () => {
          const form = document.createElement('form');
          form.className = 'daily-goal-form';
          form.innerHTML = `<label for="dailyGoalAmount">Nova meta (R$)</label><input id="dailyGoalAmount" type="number" min="0.01" max="1000000000" step="0.01" required value="${dailyGoal.toFixed(2)}"><span class="daily-goal-actions"><button type="submit" class="mini-btn">Salvar</button><button type="button" class="mini-btn daily-goal-cancel">Cancelar</button></span><small class="daily-goal-error" role="alert" hidden></small>`;
          editButton.replaceWith(form);
          form.querySelector('.daily-goal-cancel').onclick = () => form.replaceWith(editButton);
          form.onsubmit = async event => {
            event.preventDefault();
            const saveButton = form.querySelector('button[type="submit"]');
            saveButton.disabled = true;
            try {
              const response = await fetch('/api/dashboard/meta-diaria', {
                method: 'PUT', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({valor: Number(form.querySelector('input').value)}),
              });
              const data = await response.json();
              if (!response.ok) throw new Error(data.error?.message || 'Não foi possível salvar a meta diária.');
              await load();
            } catch (error) {
              const feedback = form.querySelector('.daily-goal-error');
              feedback.textContent = error.message;
              feedback.hidden = false;
              saveButton.disabled = false;
            }
          };
          form.querySelector('input').focus();
        };
      } catch (_) {
        content.className = 'dash-empty';
        content.textContent = 'Não foi possível carregar o dashboard. Verifique o login e o servidor.';
      }
    }
    window.refreshRequestedDashboard = () => load();
    catalogView.querySelectorAll('[data-period]').forEach(button => button.onclick = () => load(Number(button.dataset.period)));
    document.getElementById('dashApply').onclick = () => load();
    await load(1);
  };
})();

