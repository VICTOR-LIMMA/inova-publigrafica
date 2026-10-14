/* Agenda mensal de entregas: consulta somente dados reais já gravados. */
(function () {
  const finalStatuses = new Set(['Entregue', 'Entregue', 'Cancelado']);
  let selectedDate = '';
  let searchTerm = '';
  let monthDeliveries = [];
  let loadVersion = 0;

  const escapeHtml = value => {
    const node = document.createElement('div');
    node.textContent = value || '';
    return node.innerHTML;
  };
  const monthLabel = value => new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })
    .format(new Date(`${value}-01T12:00:00`));
  const dateLabel = value => new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
    .format(new Date(`${value}T12:00:00`));
  const statusClass = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-');
  const money = value => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const localDate = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  };

  function getMonthParts(month) {
    const [year, number] = month.split('-').map(Number);
    return { year, number };
  }

  function moveMonth(month, offset) {
    const { year, number } = getMonthParts(month);
    const date = new Date(year, number - 1 + offset, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  function renderAgenda(host, month) {
    const deliveries = monthDeliveries.filter(item => window.publigrafRecordSearch.matches(searchTerm, item.cliente, item.numero));
    renderCalendar(host, month, deliveries);
    if (searchTerm) renderDayDetails(host, selectedDate, deliveries, true);
  }

  function renderCalendar(host, month, deliveries) {
    const { year, number } = getMonthParts(month);
    const firstWeekday = (new Date(year, number - 1, 1).getDay() + 6) % 7;
    const totalDays = new Date(year, number, 0).getDate();
    const byDate = deliveries.reduce((all, delivery) => {
      (all[delivery.data_entrega] ||= []).push(delivery);
      return all;
    }, {});
    const today = localDate();
    if (!selectedDate || !selectedDate.startsWith(`${month}-`)) {
      selectedDate = today.startsWith(`${month}-`) ? today : (Object.keys(byDate)[0] || `${month}-01`);
    }
    const cells = Array.from({ length: firstWeekday }, () => '<div class="delivery-calendar-empty" aria-hidden="true"></div>');
    for (let day = 1; day <= totalDays; day += 1) {
      const iso = `${month}-${String(day).padStart(2, '0')}`;
      const dayDeliveries = byDate[iso] || [];
      const late = iso < today && dayDeliveries.some(item => !finalStatuses.has(item.status));
      cells.push(`<button type="button" class="delivery-day ${iso === today ? 'today' : ''} ${iso === selectedDate ? 'selected' : ''} ${late ? 'late' : ''}" data-delivery-date="${iso}">
        <span class="delivery-day-number">${day}</span>
        ${dayDeliveries.length ? `<span class="delivery-day-count">${dayDeliveries.length} ${dayDeliveries.length === 1 ? 'pedido' : 'pedidos'}</span>` : '<span class="delivery-day-empty">Sem entregas</span>'}
      </button>`);
    }
    host.querySelector('#deliveryCalendar').innerHTML = cells.join('');
    host.querySelectorAll('[data-delivery-date]').forEach(button => {
      button.addEventListener('click', () => {
        selectedDate = button.dataset.deliveryDate;
        renderCalendar(host, month, deliveries);
        renderDayDetails(host, selectedDate, byDate[selectedDate] || []);
        host.querySelector('#deliveryDayDetails')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
    renderDayDetails(host, selectedDate, byDate[selectedDate] || []);
  }

  function renderDayDetails(host, day, deliveries, searching = false) {
    const details = host.querySelector('#deliveryDayDetails');
    details.innerHTML = `<div class="delivery-details-head"><div><h3>${searching ? 'Resultados da pesquisa' : escapeHtml(dateLabel(day))}</h3><p>${searching ? (deliveries.length ? `${deliveries.length} ${deliveries.length === 1 ? 'pedido encontrado' : 'pedidos encontrados'} no mês selecionado.` : 'Nenhum pedido encontrado com esse nome ou número no mês selecionado.') : deliveries.length ? `${deliveries.length} ${deliveries.length === 1 ? 'pedido programado' : 'pedidos programados'}` : 'Nenhuma entrega programada para esta data.'}</p></div></div>${deliveries.length ? `<div class="delivery-list">${deliveries.map(item => `<article class="delivery-item ${item.finalizado ? 'is-final' : ''}"><div class="delivery-item-main"><strong>Pedido Nº ${escapeHtml(String(item.numero).padStart(6, '0'))}</strong><span>${escapeHtml(item.cliente)}</span><small>${escapeHtml(item.descricao)}</small>${searching ? `<small>Entrega: ${escapeHtml(String(item.data_entrega).split('-').reverse().join('/'))}</small>` : ''}</div><div class="delivery-item-meta"><span class="status-badge status-${statusClass(item.status)}">${escapeHtml(item.status)}</span><strong>${money(item.total)}</strong>${item.origem === 'documento' ? `<button type="button" class="mini-btn" data-open-document="${escapeHtml(item.numero)}">Abrir pedido</button>` : ''}</div></article>`).join('')}</div>` : ''}`;
    details.querySelectorAll('[data-open-document]').forEach(button => {
      button.onclick = () => {
        window.openOrderDetail?.(button.dataset.openDocument);
      };
    });
  }

  async function loadAgenda(month) {
    const host = document.getElementById('catalogView');
    if (!host) return;
    const monthInput = host.querySelector('#deliveryMonth');
    const content = host.querySelector('#deliveryAgendaContent');
    const version = ++loadVersion;
    monthDeliveries = [];
    content.innerHTML = '<div class="loading-state">Carregando agenda de pedidos...</div>';
    try {
      const response = await fetch(`/api/agenda-entregas?mes=${encodeURIComponent(month)}`);
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (version !== loadVersion || !content.isConnected) return;
      monthDeliveries = data.pedidos || [];
      selectedDate = selectedDate.startsWith(month) ? selectedDate : '';
      monthInput.value = data.mes;
      content.innerHTML = '<div class="delivery-calendar-weekdays"><span>Seg</span><span>Ter</span><span>Qua</span><span>Qui</span><span>Sex</span><span>Sáb</span><span>Dom</span></div><div class="delivery-calendar" id="deliveryCalendar"></div><section class="delivery-details" id="deliveryDayDetails"></section>';
      renderAgenda(host, data.mes);
    } catch (_) {
      if (version !== loadVersion || !content.isConnected) return;
      content.innerHTML = '<div class="empty-state">Não foi possível carregar a agenda. Verifique sua conexão com o servidor.</div>';
    }
  }

  window.showDeliveryAgenda = async function () {
    const host = document.getElementById('catalogView');
    if (!host) return;
    searchTerm = '';
    // O atalho do Dashboard seleciona a data antes da navegação existente.
    const targetDate = window.publigrafDeliveryAgendaDate;
    delete window.publigrafDeliveryAgendaDate;
    if (/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '')) selectedDate = targetDate;
    const currentMonth = (targetDate || localDate()).slice(0, 7);
    host.innerHTML = `<section class="catalog-card full delivery-agenda"><div class="catalog-head delivery-agenda-head"><div><h2>Agenda de pedidos</h2><p>Consulte os pedidos com entrega pendente por data de entrega.</p></div><div class="delivery-month-controls"><button type="button" class="mini-btn" id="deliveryPrevious" aria-label="Mês anterior">‹</button><input id="deliveryMonth" type="month" value="${currentMonth}" aria-label="Mês da agenda"><button type="button" class="mini-btn" id="deliveryNext" aria-label="Próximo mês">›</button></div></div><div id="agendaSearchHost"></div><div id="deliveryAgendaContent"></div></section>`;
    const input = host.querySelector('#deliveryMonth');
    window.publigrafRecordSearch.mount(host.querySelector('#agendaSearchHost'), {
      id: 'agendaSearch', label: 'Buscar pedidos na Agenda',
      hint: 'Pesquisa por cliente ou número em todo o mês selecionado.',
      onChange: term => {
        searchTerm = term;
        if (host.querySelector('#deliveryCalendar')) renderAgenda(host, input.value);
      },
    });
    host.querySelector('#deliveryPrevious').onclick = () => loadAgenda(moveMonth(input.value, -1));
    host.querySelector('#deliveryNext').onclick = () => loadAgenda(moveMonth(input.value, 1));
    input.onchange = () => loadAgenda(input.value);
    await loadAgenda(currentMonth);
  };
})();

