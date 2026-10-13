/* Consulta somente leitura da programação compartilhada com a Agenda. */
(function () {
  'use strict';
  let request, timer;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const money = value => Number(value || 0).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
  const statusClass = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-');
  const today = () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date()).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const dateLabel = day => new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  function activePanel() {
    const panel = document.getElementById('dashboardDeliveries');
    return panel && !panel.closest('#catalogView')?.hidden && !document.body.classList.contains('auth-pending') ? panel : null;
  }
  function header(panel, day, count) {
    panel.dataset.day = day;
    panel.querySelector('[data-deliveries-date]').textContent = dateLabel(day);
    panel.querySelector('[data-deliveries-count]').textContent = count == null ? 'Consultando programação…' : `${count} ${count === 1 ? 'pedido programado' : 'pedidos programados'}`;
  }
  async function refresh() {
    const panel = activePanel();
    if (!panel || document.hidden) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const list = panel.querySelector('[data-deliveries-list]');
    if (panel.dataset.day !== today()) {
      header(panel, today(), null);
      list.innerHTML = '<p class="dash-empty">Carregando pedidos do dia…</p>';
    }
    panel.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/agenda-entregas/hoje', {cache: 'no-store', signal: controller.signal});
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data.pedidos) || !/^\d{4}-\d{2}-\d{2}$/.test(data.data)) throw new Error();
      if (!panel.isConnected || request !== controller) return;
      const orders = [...new Map(data.pedidos.map(item => [`${item.origem}:${item.id}`, item])).values()];
      header(panel, data.data, orders.length);
      const scrollTop = list.scrollTop;
      list.innerHTML = orders.length ? orders.map((item, index) => `<article class="dashboard-delivery-item${item.status === 'Entregue' ? ' is-completed' : ''}">
        <div class="dashboard-delivery-title"><strong>Pedido Nº ${escape(String(item.numero).padStart(6, '0'))}</strong><span class="status-badge status-${escape(statusClass(item.status))}">${escape(item.status)}</span></div>
        <span class="dashboard-delivery-client">${escape(item.cliente)}</span>
        <small class="dashboard-delivery-description" title="${escape(item.descricao)}">Itens previstos para hoje: ${escape(item.descricao)}</small>
        ${item.status === 'Entregue' ? '<span class="dashboard-delivery-completed">✓ Concluído</span>' : ''}
        <div class="dashboard-delivery-footer"><span>Total do pedido<strong>${money(item.total)}</strong></span><button type="button" class="mini-btn" data-open-today-order="${index}" aria-label="Abrir pedido ${escape(item.numero)}">Abrir pedido</button></div>
      </article>`).join('') : '<p class="dash-empty">Nenhum pedido programado para entrega hoje.</p>';
      list.scrollTop = scrollTop;
      list.querySelectorAll('[data-open-today-order]').forEach(button => button.onclick = () => {
        const order = orders[Number(button.dataset.openTodayOrder)];
        if (order.origem === 'documento') window.openOrderDetail?.(order.numero);
        else if (window.publigrafRouter?.navigate('producao')) window.openProductionOrder?.(order.id);
      });
    } catch (error) {
      if (error.name === 'AbortError' || !panel.isConnected || request !== controller) return;
      header(panel, today(), null);
      panel.querySelector('[data-deliveries-count]').textContent = 'Programação indisponível';
      list.innerHTML = '<p class="dash-empty" role="alert">Não foi possível carregar os pedidos do dia.</p><button type="button" class="mini-btn" data-deliveries-retry>Tentar novamente</button>';
      list.querySelector('[data-deliveries-retry]').onclick = refresh;
    } finally {
      if (request === controller) panel.removeAttribute('aria-busy');
    }
  }
  window.mountDashboardDeliveries = function () {
    const panel = activePanel();
    if (!panel) return;
    header(panel, today(), null);
    panel.querySelector('[data-deliveries-agenda]').onclick = () => {
      window.publigrafDeliveryAgendaDate = today();
      if (!window.publigrafRouter?.navigate('agenda')) delete window.publigrafDeliveryAgendaDate;
    };
    refresh();
  };
  function tick() {
    clearTimeout(timer);
    const panel = activePanel();
    if (panel && !document.hidden && panel.dataset.day !== today()) refresh();
    timer = setTimeout(tick, 1000);
  }
  // Mesma cadência das notificações; alterações locais também disparam atualização.
  setInterval(refresh, 30000);
  tick();
  document.addEventListener('publigraf:documents-changed', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
})();
