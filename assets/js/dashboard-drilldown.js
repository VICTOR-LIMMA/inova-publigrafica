/* Torna os indicadores do dashboard clicáveis e mostra os lançamentos que formam cada valor. */
(function () {
  const mapping = {
    'Orçamentos': 'orcamentos',
    'Pedidos': 'vendas',
    'Total dos Pedidos': 'vendas',
    'Enviar para Produção': 'enviar_producao',
    'Arte-Final': 'status_arte_final',
    'Produção': 'status_producao',
    'Parcialmente Entregue': 'status_parcialmente_entregue',
    'Disponível para Retirada': 'status_disponivel_retirada',
    'Entregue': 'status_entregue',
    'Total Vendido': 'recebido',
    'Pago': 'recebido',
    'Valores a Receber': 'receber',
    'Vendas Rápidas': 'vendas_rapidas',
  };
  const persistentTypes = new Set([
    'enviar_producao', 'status_arte_final', 'status_producao',
    'status_parcialmente_entregue', 'status_disponivel_retirada',
  ]);
  let dashboardQuery = '';

  const escapeHtml = value => {
    const node = document.createElement('div');
    node.textContent = value || '';
    return node.innerHTML;
  };
  const money = value => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dateBR = value => value ? String(value).split('-').reverse().join('/') : '—';
  const statusClass = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-');
  const paymentBadges = (item, className, showPending) => {
    const recorded = Array.isArray(item.pagamentos) ? item.pagamentos.filter(payment => Number(payment.valor) > 0) : [];
    const payments = recorded.length ? recorded : Number(item.valor_pago) > 0
      ? [{valor: item.valor_pago, forma: item.forma_pagamento}] : [];
    const badges = payments.map(payment => {
      const method = String(payment.forma || '').trim() || 'Forma não informada';
      return `<small class="${className}">${escapeHtml(method)} · ${money(payment.valor)}</small>`;
    });
    const remaining = Math.max(0, Number(item.saldo) || 0);
    if (showPending && remaining > 0.005) {
      badges.push(`<small class="${className} pending-payment-method">Pendente · ${money(remaining)}</small>`);
    }
    if (!badges.length && showPending) badges.push(`<small class="${className}">Sem pagamento</small>`);
    if (!badges.length && !showPending) badges.push(`<small class="${className}">Forma não informada</small>`);
    return badges.join('');
  };

  const originalFetch = window.fetch;
  window.fetch = function (url, options) {
    const target = new URL(String(url), window.location.origin);
    if (target.pathname === '/api/dashboard') dashboardQuery = target.search;
    return originalFetch.call(this, url, options);
  };

  function metricCards() {
    const grid = document.querySelector('#dashContent .dashboard-metrics');
    if (!grid) return;
    grid.querySelectorAll('.dash-card').forEach(card => {
      const label = card.querySelector('b')?.textContent.trim();
      const type = label === 'Pedidos' && card.closest('.dashboard-finance-grid')
        ? 'pedidos_recebidos' : mapping[label];
      if (type === 'recebido' && !card.querySelector('[data-receipts-button]')) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mini-btn dashboard-receipts-button';
        button.dataset.receiptsButton = '';
        button.textContent = 'Mais detalhes';
        button.onclick = event => {
          event.stopPropagation();
          const query = new URLSearchParams(dashboardQuery);
          const status = document.getElementById('dashStatusFilter')?.value;
          if (status) query.set('status', status); else query.delete('status');
          window.openReceiptsConference?.(query);
        };
        card.append(button);
      }
      if (!type || card.dataset.dashboardDetail === type) return;
      card.dataset.dashboardDetail = type;
      card.classList.add('dash-card-clickable');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Ver detalhes de ${label}`);
      card.onclick = () => showDetails(type, label);
      card.onkeydown = event => {
        if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          showDetails(type, label);
        }
      };
    });
  }

  async function showDetails(type, title) {
    const content = document.getElementById('dashContent');
    if (!content) return;
    let section = document.getElementById('dashboardMetricDetails');
    if (!section) {
      section = document.createElement('section');
      section.id = 'dashboardMetricDetails';
      section.className = 'dash-side dashboard-metric-details';
      content.appendChild(section);
    }
    section.dataset.metricType = type;
    section.dataset.metricTitle = title;
    document.querySelectorAll('.dash-card-clickable.is-selected').forEach(card => card.classList.remove('is-selected'));
    document.querySelector(`.dash-card[data-dashboard-detail="${CSS.escape(type)}"]`)?.classList.add('is-selected');
    section.innerHTML = `<div class="metric-details-head"><div><h3>${escapeHtml(title)}</h3><p>${type === 'orcamentos' ? 'Todos os orçamentos salvos, de qualquer data.' : type === 'receber' ? 'Todos os valores pendentes, de qualquer data.' : type === 'pedidos_recebidos' ? 'Pagamentos de pedidos no período selecionado.' : persistentTypes.has(type) ? 'Todos os pedidos nesta etapa, de qualquer data.' : 'Pedidos e lançamentos que compõem este indicador.'}</p></div><button type="button" class="mini-btn" id="closeMetricDetails" aria-label="Fechar lista">Fechar</button></div><div class="loading-state">Carregando detalhes...</div>`;
    section.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      const query = new URLSearchParams(dashboardQuery);
      query.set('tipo', type);
      const status = document.getElementById('dashStatusFilter')?.value;
      if (type === 'receber' || persistentTypes.has(type)) {
        query.delete('inicio');
        query.delete('fim');
        query.delete('status');
      } else if (status) query.set('status', status);
      const response = await fetch(`/api/dashboard/detalhes?${query.toString()}`);
      if (!response.ok) throw new Error();
      const data = await response.json();
      section.innerHTML = renderDetails(title, data.itens || [], type);
      section.querySelector('#closeMetricDetails').onclick = () => {
        section.remove();
        document.querySelectorAll('.dash-card-clickable.is-selected').forEach(card => card.classList.remove('is-selected'));
      };
      section.querySelectorAll('[data-open-dashboard-document]').forEach(button => {
        button.onclick = () => {
          window.openOrderDetail?.(button.dataset.openDashboardDocument);
        };
      });
      section.querySelectorAll('[data-open-budget-document]').forEach(button => {
        button.onclick = async () => {
          try {
            const response = await fetch('/api/documentos');
            if (!response.ok) throw new Error();
            const docs = await response.json();
            const budget = docs.find(doc => doc.id === button.dataset.openBudgetDocument);
            if (!budget) throw new Error();
            window.openDocumentPage?.('Orçamento');
            window.openDocumentEditor?.(budget);
          } catch (_) {
            section.querySelector('.metric-details-head p').textContent = 'Não foi possível abrir este orçamento.';
          }
        };
      });
      section.querySelectorAll('[data-open-quick-sales]').forEach(button => {
        button.onclick = () => document.querySelector('.sidebar-nav [data-tab="vendas-rapidas"]')?.click();
      });
      section.querySelectorAll('[data-cancel-quick-sale]').forEach(button => {
        button.onclick = async () => {
          if (await window.confirmQuickSaleCancellation?.(button.dataset.cancelQuickSale)) {
            document.getElementById('dashApply')?.click();
          }
        };
      });
    } catch (_) {
      section.innerHTML = `<div class="metric-details-head"><div><h3>${escapeHtml(title)}</h3><p>Pedidos e lançamentos que compõem este indicador.</p></div><button type="button" class="mini-btn" id="closeMetricDetails">Fechar</button></div><div class="dash-empty">Não foi possível carregar os detalhes agora.</div>`;
      section.querySelector('#closeMetricDetails').onclick = () => section.remove();
    }
  }

  function renderDetails(title, items, type) {
    const rows = items.map(item => {
      const action = item.origem === 'orcamento'
        ? `<button type="button" class="mini-btn" data-open-budget-document="${escapeHtml(item.id)}">Abrir orçamento</button>`
        : item.origem === 'documento'
        ? `<button type="button" class="mini-btn" data-open-dashboard-document="${escapeHtml(item.numero)}">Abrir pedido</button>`
        : item.origem === 'venda_rapida'
          ? `<button type="button" class="mini-btn" data-open-quick-sales>Vendas rápidas</button>${type === 'vendas_rapidas' ? `<button type="button" class="mini-btn danger" data-cancel-quick-sale="${escapeHtml(item.id)}">Cancelar venda</button>` : ''}`
          : '<span class="metric-detail-static">Pedido registrado</span>';
      const documentName = item.origem === 'orcamento' ? 'Orçamento' : 'Pedido';
      const received = type === 'recebido' || type === 'pedidos_recebidos';
      const amount = received ? item.valor_pago : type === 'receber' ? item.saldo : item.total;
      const secondary = received || type === 'receber'
        ? `<small>Valor do lançamento ${money(item.total)}</small>`
        : Number(item.saldo) > 0 && type !== 'vendas' ? `<small>Restante ${money(item.saldo)}</small>`
        : type !== 'vendas_rapidas' && type !== 'vendas' && Number(item.valor_pago) > 0 ? `<small>Recebido ${money(item.valor_pago)}</small>` : '';
      const quickSale = type === 'vendas_rapidas';
      const quickPayments = quickSale ? paymentBadges(item, 'quick-sale-payment-method', false) : '';
      const orderPayments = (type === 'vendas' || type === 'pedidos_recebidos')
        ? paymentBadges(item, 'order-payment-method', true) : '';
      const statusControl = window.dashboardStatusControl?.(item) || '';
      const paymentDates = received && item.datas_pagamento?.length
        ? `<span>Pagamento: ${item.datas_pagamento.map(dateBR).join(', ')}</span>` : '';
      return `<div class="metric-detail-row"><div><strong>${item.numero === '—' ? 'Venda rápida' : `${documentName} Nº ${escapeHtml(String(item.numero).padStart(6, '0'))}`}</strong><span>${escapeHtml(item.cliente)}</span><small>${escapeHtml(item.descricao)}</small></div><div class="metric-detail-date"><span>Pedido: ${dateBR(item.data)}</span>${paymentDates}${item.prazo_entrega ? `<span>Entrega: ${dateBR(item.prazo_entrega)}</span>` : ''}</div><span class="status-badge status-${statusClass(item.status)}">${escapeHtml(item.status)}</span><div class="metric-detail-values${quickSale ? ' quick-sale-detail-values' : ''}${orderPayments ? ' order-detail-values' : ''}">${orderPayments}${quickPayments}<strong>${money(amount)}</strong>${secondary}</div><div class="metric-detail-actions">${action}${statusControl}</div></div>`;
    }).join('');
    const amountKey = type === 'recebido' || type === 'pedidos_recebidos' ? 'valor_pago' : type === 'receber' ? 'saldo' : type === 'vendas' ? 'total' : '';
    const summary = type === 'orcamentos'
      ? `${items.length} ${items.length === 1 ? 'orçamento' : 'orçamentos'} · ${money(items.reduce((total, item) => total + Number(item.total || 0), 0))} · todas as datas`
      : amountKey && items.length ? `${items.length} ${items.length === 1 ? 'lançamento' : 'lançamentos'} · ${money(items.reduce((total, item) => total + Number(item[amountKey] || 0), 0))}${type === 'receber' ? ' · todas as datas' : ''}`
      : items.length ? `${items.length} ${items.length === 1 ? 'lançamento encontrado' : 'lançamentos encontrados'}${persistentTypes.has(type) ? ' · todas as datas' : ''}.` : type === 'receber' ? 'Nenhum valor pendente em qualquer data.' : 'Nenhum lançamento encontrado para este indicador.';
    return `<div class="metric-details-head"><div><h3>${escapeHtml(title)}</h3><p>${summary}</p></div><button type="button" class="mini-btn" id="closeMetricDetails" aria-label="Fechar lista">Fechar</button></div>${items.length ? `<div class="metric-detail-list">${rows}</div>` : `<div class="empty-state">${type === 'receber' ? 'Não há valores pendentes.' : 'Não há itens para listar com o filtro atual.'}</div>`}`;
  }

  window.showDashboardMetricDetails = showDetails;

  const observer = new MutationObserver(() => setTimeout(metricCards, 0));
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('publigraf:dashboard-data', () => setTimeout(metricCards, 30));
  document.addEventListener('DOMContentLoaded', () => setInterval(metricCards, 500));
})();

