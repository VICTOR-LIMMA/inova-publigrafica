/* Quadro de produção dos pedidos existentes nos dois módulos. */
(function () {
  const legacyStatuses = [
    'Arte-Final', 'Enviar para produção', 'Aguardando Liberação de Produção',
    'Produção', 'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue'
  ];
  const structuredStatuses = [
    'Aprovado', 'Enviar para produção', 'Aguardando Liberação de Produção',
    'Produção', 'Aguardando acabamento', 'Pronto', 'Entregue'
  ];
  const columns = [
    'Arte-Final', 'Enviar para produção', 'Produção',
    'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue'
  ];
  // Agrupamento apenas visual: preserve o status original e os históricos.
  const groupedStatuses = new Map([
    ['Aprovado', 'Enviar para produção'],
    ['Aguardando Liberação de Produção', 'Enviar para produção'],
    ['Aguardando acabamento', 'Produção'],
    ['Pronto', 'Disponível para Retirada']
  ]);
  const columnFor = status => groupedStatuses.get(status) || status;
  const visible = new Set([...columns, ...groupedStatuses.keys()]);
  const money = value => Number(value || 0).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
  const dateBR = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
    ? String(value).split('-').reverse().join('/') : 'Não informado';
  const dateTimeBR = value => value && !Number.isNaN(Date.parse(value))
    ? new Date(value).toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo'}) : 'Data não informada';

  function toast(message) {
    const box = document.getElementById('toast');
    const label = document.getElementById('toastMsg');
    if (!box || !label) return;
    label.textContent = message;
    box.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => box.classList.remove('show'), 2600);
  }

  async function request(url, options) {
    const response = await fetch(url, options || {cache: 'no-store'});
    if (!response.ok) {
      let message = 'Não foi possível carregar ou salvar o pedido.';
      try { message = (await response.json())?.error?.message || message; } catch (_) {}
      throw new Error(message);
    }
    return response.json();
  }

  async function allOrders() {
    const [first, documents] = await Promise.all([
      request('/api/pedidos?pagina=1&por_pagina=100'),
      request('/api/documentos')
    ]);
    const totalPages = Number(first.total_paginas) || 1;
    const rest = await Promise.all(Array.from({length: totalPages - 1}, (_, index) =>
      request('/api/pedidos?pagina=' + (index + 2) + '&por_pagina=100')));
    const structured = [...first.dados, ...rest.flatMap(page => page.dados)]
      .filter(order => visible.has(order.status))
      .map(order => ({
        key: 'pedido:' + order.id, source: 'pedido', id: order.id, number: order.numero,
        client: order.cliente_nome || 'Consumidor final', status: order.status,
        deadline: order.prazo_entrega, total: order.total
      }));
    const legacy = documents.filter(doc => doc.tipo === 'Pedido' && visible.has(doc.status))
      .map(doc => ({
        key: 'documento:' + doc.id, source: 'documento', id: doc.id, number: doc.number,
        client: doc.cliente?.nome || 'Consumidor final', status: doc.status,
        deadline: doc.prazoEntrega, total: doc.total,
        outstanding: Number(doc.valorRestante ?? (Number(doc.total || 0) - Number(doc.valorPago || 0))),
        description: (doc.items || []).map(item => item.desc).filter(Boolean).slice(0, 2).join(' · ')
      }));
    return [...new Map([...structured, ...legacy].map(order => [order.key, order])).values()];
  }

  function allowed(order, status) {
    if (!order) return false;
    const flow = order.source === 'documento' ? legacyStatuses : structuredStatuses;
    return flow.includes(status) && !(order.source === 'documento' &&
      status === 'Entregue' && order.outstanding > 0.005);
  }

  function cardFor(order, config) {
    const {columns, allowed, noun} = config;
    const card = document.createElement('article');
    card.className = 'production-card';
    card.dataset.key = order.key;
    card.draggable = true;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', 'Abrir ' + noun.toLowerCase() + ' número ' + order.number + ', ' + order.client);
    const heading = document.createElement('div');
    heading.className = 'production-card-heading';
    const number = document.createElement('strong');
    number.textContent = noun + ' Nº ' + String(order.number || '').padStart(6, '0');
    const grip = document.createElement('span');
    grip.className = 'production-grip';
    grip.setAttribute('aria-hidden', 'true');
    grip.title = 'Arraste para mudar o status';
    grip.textContent = '⠿';
    heading.append(number, grip);
    const client = document.createElement('span');
    client.className = 'production-card-client';
    client.textContent = order.client;
    card.append(heading, client);
    if (config.budget) {
      const attendant = document.createElement('small');
      attendant.className = 'production-card-description';
      attendant.textContent = 'Atendimento: ' + (order.attendant || 'Não informado');
      card.append(attendant);
    }
    if (config.budget || groupedStatuses.has(order.status)) {
      const status = document.createElement('small');
      status.className = 'production-card-description';
      status.textContent = 'Status atual: ' + order.status;
      card.append(status);
    }
    if (order.description) {
      const description = document.createElement('small');
      description.className = 'production-card-description';
      description.textContent = order.description;
      card.append(description);
    }
    const footer = document.createElement('div');
    footer.className = 'production-card-footer';
    const deadline = document.createElement('span');
    deadline.textContent = (config.budget ? 'Data: ' : 'Entrega: ') + dateBR(config.budget ? order.date : order.deadline);
    if (order.deadline && order.deadline < new Date().toLocaleDateString('en-CA', {timeZone: 'America/Sao_Paulo'}) && order.status !== 'Entregue') {
      deadline.classList.add('production-late');
    }
    const total = document.createElement('strong');
    total.textContent = money(order.total);
    footer.append(deadline, total);
    card.append(footer);
    const select = document.createElement('select');
    select.className = 'production-move-select';
    select.setAttribute('aria-label', 'Mover ' + noun.toLowerCase() + ' número ' + order.number + ' para outro status');
    select.add(new Option('Mover para…', ''));
    columns.filter(status => status !== order.status && allowed(order, status))
      .forEach(status => select.add(new Option(status, status)));
    card.append(select);
    card.insertAdjacentHTML('beforeend', WhatsAppCenter.button(order.source,order.id,order.status,config.budget?'Orçamento':'Pedido'));
    return card;
  }

  async function openStructuredOrder(board, order) {
    try {
      const detail = await request('/api/pedidos/' + encodeURIComponent(order.id));
      if (!board.isConnected || board.closest('#catalogView')?.hidden) return;
      const dialog = board.querySelector('#productionOrderDialog');
      const items = (detail.itens || []).map(item =>
        '<li><span>' + escapeHtml(item.descricao) + ' · ' + escapeHtml(item.quantidade) +
        (item.unidade === 'metro_linear' ? '<small>' + escapeHtml(window.linearMeterMeasures(item)) + '</small>' : '') +
        (item.unidade === 'metro_quadrado_unitario' ? '<small>' + escapeHtml(window.squareUnitMeasures(item)) + '</small>' : '') +
        '</span><strong>' + money(item.valor_total) + '</strong></li>').join('');
      const history = (detail.historico || []).map(entry =>
        '<li>' + dateTimeBR(entry.criado_em) + ' · ' + escapeHtml(entry.acao || '') +
        (entry.observacao ? ' · ' + escapeHtml(entry.observacao) : '') + '</li>').join('');
      dialog.innerHTML = '<form method="dialog"><button class="mini-btn production-detail-close" type="submit">Fechar</button></form>' +
        '<h2>Pedido Nº ' + escapeHtml(detail.numero) + '</h2>' +
        '<p>' + escapeHtml(detail.cliente_nome || 'Consumidor final') + ' · ' + escapeHtml(detail.status) + '</p>' +
        '<p>Entrega: ' + dateBR(detail.prazo_entrega) + '</p>' +
        '<h3>Itens do pedido</h3><ul class="production-detail-items">' + (items || '<li>Sem itens.</li>') + '</ul>' +
        '<p><strong>Total: ' + money(detail.total) + '</strong> · Saldo: ' + money(detail.saldo) + '</p>' +
        '<h3>Histórico</h3><ul class="production-detail-history">' + (history || '<li>Sem histórico.</li>') + '</ul>';
      dialog.insertAdjacentHTML('beforeend',WhatsAppCenter.button('pedido',detail.id,detail.status));
      dialog.showModal();
    } catch (error) { toast(error.message); }
  }

  // Atalho do sino para o mesmo detalhe, inclusive pedidos fora das colunas.
  window.openProductionOrder = async function (id) {
    const start = Date.now();
    while (!document.querySelector('.production-board')) {
      if (Date.now() - start > 10000) { toast('Não foi possível abrir o Kanban Pedidos.'); return; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await openStructuredOrder(document.querySelector('.production-board'), {id});
  };

  window.showProductionBoard = host => showBoard(host, false);
  window.showBudgetBoard = host => showBoard(host, true);

  async function allBudgets() {
    return (await request('/api/documentos')).filter(doc => doc.tipo === 'Orçamento').map(doc => ({
      key: 'documento:' + doc.id, source: 'documento', id: doc.id,
      number: doc.number || doc.numero, client: doc.cliente?.nome || 'Não informado',
      status: doc.status || '', total: doc.total, date: doc.data,
      attendant: doc.cliente?.vendedor, document: doc
    }));
  }

  // Reutiliza as opções de recusa do formulário, sem uma segunda lista de motivos.
  function rejectionReason(board) {
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'production-order-dialog';
      dialog.innerHTML = '<form><h2>Recusar orçamento</h2><label>Motivo da recusa</label>' +
        '<div class="production-card-footer"><button class="mini-btn" type="button">Cancelar</button>' +
        '<button class="mini-btn" type="submit">Confirmar recusa</button></div></form>';
      const form = dialog.querySelector('form');
      const select = document.getElementById('fMotivoRecusa').cloneNode(true);
      select.removeAttribute('id'); select.required = true; select.disabled = false; select.value = '';
      form.querySelector('label').append(select);
      const finish = value => { dialog.close(); dialog.remove(); resolve(value); };
      form.onsubmit = event => { event.preventDefault(); if (form.reportValidity()) finish(select.value); };
      form.querySelector('[type="button"]').onclick = () => finish(null);
      dialog.oncancel = event => { event.preventDefault(); finish(null); };
      board.append(dialog); dialog.showModal(); select.focus();
    });
  }

  async function showBoard(host, budget) {
    const noun = budget ? 'Orçamento' : 'Pedido';
    const plural = budget ? 'orçamentos' : 'pedidos';
    const baseColumns = budget ? [...window.publigrafBudgetStatuses] : columns;
    let boardColumns = [...baseColumns];
    const permitted = budget ? (order, status) => !!order && baseColumns.includes(status) : allowed;
    const grouping = budget ? status => status : columnFor;
    const config = () => ({columns: boardColumns, allowed: permitted, columnFor: grouping, noun, budget});
    host.innerHTML = '<section class="catalog-card full production-board" id="productionBoard">' +
      '<div class="catalog-head production-board-head"><div><h2>' + (budget ? 'Kanban Orçamentos' : 'Kanban Pedidos') + '</h2>' +
      '<p>Arraste os ' + plural + ' entre as etapas ou use “Mover para” no card.</p></div>' +
      '<button type="button" class="mini-btn" id="productionRefresh">Atualizar</button></div>' +
      '<div id="boardSearchHost"></div>' +
      '<p class="production-board-message" role="status">Carregando ' + plural + '...</p>' +
      '<div class="production-board-top-scroll" id="productionTopScroll" aria-label="Rolagem horizontal das colunas" tabindex="0"><div class="production-board-top-spacer"></div></div>' +
      '<div class="production-board-scroll" id="productionColumns" aria-label="Etapas do ' + (budget ? 'Kanban Orçamentos' : 'Kanban Pedidos') + '"></div>' +
      '<dialog id="productionOrderDialog" class="production-order-dialog"></dialog></section>';
    const board = host.querySelector('#productionBoard');
    board.classList.toggle('budget-board', budget);
    const scroll = board.querySelector('#productionColumns');
    const topScroll = board.querySelector('#productionTopScroll');
    const topSpacer = topScroll.firstElementChild;
    const message = board.querySelector('.production-board-message');
    let orders = new Map();
    let searchTerm = '';
    window.publigrafRecordSearch.mount(board.querySelector('#boardSearchHost'), {
      id: 'boardSearch', label: 'Buscar ' + plural,
      hint: 'Pesquisa por cliente ou número em todas as colunas deste quadro.',
      onChange: term => { searchTerm = term; draw(); },
    });
    const collapsed = new Set(budget ? [] : ['Entregue']);
    let busy = false;
    let loadVersion = 0;
    let nativeKey = '';
    let pointerDrag = null;
    let suppressClickUntil = 0;

    function syncTopScroll() {
      topSpacer.style.width = scroll.scrollWidth + 'px';
      topScroll.hidden = scroll.scrollWidth <= scroll.clientWidth + 1;
      topScroll.scrollLeft = scroll.scrollLeft;
    }
    scroll.addEventListener('scroll', () => {
      if (topScroll.scrollLeft !== scroll.scrollLeft) topScroll.scrollLeft = scroll.scrollLeft;
    });
    topScroll.addEventListener('scroll', () => {
      if (scroll.scrollLeft !== topScroll.scrollLeft) scroll.scrollLeft = topScroll.scrollLeft;
    });
    if (window.ResizeObserver) new ResizeObserver(syncTopScroll).observe(scroll);

    function draw() {
      const left = scroll.scrollLeft;
      scroll.replaceChildren();
      const matchingOrders = [...orders.values()].filter(order => window.publigrafRecordSearch.matches(searchTerm, order.client, order.number));
      boardColumns.forEach((status, index) => {
        const column = document.createElement('section');
        column.className = 'production-column';
        column.dataset.productionColumn = status;
        const isCollapsed = !searchTerm && collapsed.has(status);
        column.classList.toggle('is-collapsed', isCollapsed);
        const heading = document.createElement('header');
        heading.className = 'production-column-head';
        const title = document.createElement('div');
        title.className = 'production-column-title';
        const label = document.createElement('h3');
        label.textContent = status || 'Status não informado';
        const count = document.createElement('span');
        const cards = matchingOrders.filter(order => grouping(order.status) === status);
        count.textContent = cards.length;
        count.setAttribute('aria-label', cards.length + (cards.length === 1 ? ' ' + noun.toLowerCase() : ' ' + plural));
        title.append(label, count);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.hidden = !!searchTerm;
        toggle.className = 'production-column-toggle';
        toggle.dataset.productionToggle = status;
        toggle.setAttribute('aria-controls', 'production-column-cards-' + index);
        toggle.setAttribute('aria-expanded', String(!isCollapsed));
        toggle.setAttribute('aria-label', (isCollapsed ? 'Expandir ' : 'Recolher ') + status);
        toggle.title = isCollapsed ? 'Expandir coluna' : 'Recolher coluna';
        toggle.textContent = isCollapsed ? '+' : '−';
        heading.append(title, toggle);
        const list = document.createElement('div');
        list.className = 'production-column-cards';
        list.id = 'production-column-cards-' + index;
        list.hidden = isCollapsed;
        if (!isCollapsed) cards.forEach(order => list.append(cardFor(order, config())));
        if (!isCollapsed && !cards.length) {
          const empty = document.createElement('p');
          empty.className = 'production-column-empty';
          empty.textContent = 'Nenhum ' + noun.toLowerCase();
          list.append(empty);
        }
        column.append(heading, list);
        scroll.append(column);
      });
      window.CommercialFollowup?.decorateBoard(board);
      scroll.scrollLeft = left;
      syncTopScroll();
      message.textContent = searchTerm ? (matchingOrders.length ? matchingOrders.length + ' de ' + orders.size + ' ' + plural + ' encontrados' : 'Nenhum ' + noun.toLowerCase() + ' encontrado com esse nome ou número.') : orders.size + (orders.size === 1 ? ' ' + noun.toLowerCase() : ' ' + plural) + ' no quadro';
    }

    async function reload() {
      if (!board.isConnected || busy) return;
      const version = ++loadVersion;
      message.textContent = 'Carregando ' + plural + '...';
      try {
        const data = await (budget ? allBudgets() : allOrders());
        if (budget) boardColumns = [...new Set([...baseColumns, ...data.map(order => order.status)])];
        if (!board.isConnected || version !== loadVersion) return;
        orders = new Map(data.map(order => [order.key, order]));
        draw();
      } catch (error) {
        if (board.isConnected) message.textContent = error.message;
        toast(error.message);
      }
    }

    async function move(key, target) {
      const order = orders.get(key);
      if (!order || !target || target === order.status || busy) return;
      if (!permitted(order, target)) { toast('Este status não está disponível para este pedido.'); return; }
      busy = true;
      ++loadVersion;
      board.setAttribute('aria-busy', 'true');
      try {
        const resource = order.source === 'documento' ? 'documentos' : 'pedidos';
        const change = {status: target};
        if (budget && target === 'Recusado') {
          change.motivoRecusa = await rejectionReason(board);
          if (!change.motivoRecusa || !board.isConnected) return;
        }
        const result = await request('/api/' + resource + '/' + encodeURIComponent(order.id) + '/status', {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(change)
        });
        order.status = result.status;
        if (budget) order.document = result;
        if (order.source === 'documento') {
          order.outstanding = Number(result.valorRestante ?? order.outstanding);
          document.dispatchEvent(new Event('publigraf:documents-changed'));
        }
        draw();
        toast('Status do ' + noun.toLowerCase() + ' atualizado.');
      } catch (error) {
        draw();
        toast(error.message || 'Não foi possível atualizar o status.');
      } finally {
        busy = false;
        board.removeAttribute('aria-busy');
      }
    }

    function clearHighlight() {
      scroll.querySelectorAll('.production-column.is-drop-target').forEach(column =>
        column.classList.remove('is-drop-target'));
    }

    function locate(x, y, key) {
      const column = document.elementFromPoint(x, y)?.closest('[data-production-column]');
      return column && board.contains(column) && permitted(orders.get(key), column.dataset.productionColumn)
        ? column : null;
    }

    board.querySelector('#productionRefresh').onclick = reload;
    board.addEventListener('click', event => {
      const toggle = event.target.closest('[data-production-toggle]');
      if (toggle) {
        const status = toggle.dataset.productionToggle;
        if (collapsed.has(status)) collapsed.delete(status);
        else collapsed.add(status);
        draw();
        return;
      }
      if (busy || event.target.closest('select') || Date.now() < suppressClickUntil) return;
      const card = event.target.closest('.production-card');
      if (!card || !board.contains(card)) return;
      const order = orders.get(card.dataset.key);
      if (budget && order) {
        window.publigrafRouter.navigate('orcamento');
        window.openDocumentEditor(order.document);
        document.getElementById('fStatus').dispatchEvent(new Event('change'));
      } else if (order?.source === 'documento') window.openOrderDetail?.(order.number);
      else if (order) openStructuredOrder(board, order);
    });
    board.addEventListener('keydown', event => {
      const card = event.target.closest('.production-card');
      if (event.target !== card || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      card.click();
    });
    board.addEventListener('change', event => {
      const select = event.target.closest('.production-move-select');
      if (!select) return;
      const target = select.value;
      select.value = '';
      move(select.closest('.production-card').dataset.key, target);
    });
    board.addEventListener('dragstart', event => {
      const card = event.target.closest('.production-card');
      if (!card || busy || event.target.closest('[data-wa-source]')) { event.preventDefault(); return; }
      nativeKey = card.dataset.key;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', nativeKey);
      card.classList.add('is-dragging');
    });
    board.addEventListener('dragover', event => {
      clearHighlight();
      const column = nativeKey && locate(event.clientX, event.clientY, nativeKey);
      if (!column) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      column.classList.add('is-drop-target');
    });
    board.addEventListener('drop', event => {
      const column = nativeKey && locate(event.clientX, event.clientY, nativeKey);
      if (!column) return;
      event.preventDefault();
      clearHighlight();
      move(nativeKey, column.dataset.productionColumn);
    });
    board.addEventListener('dragend', () => {
      nativeKey = '';
      suppressClickUntil = Date.now() + 400;
      clearHighlight();
      board.querySelectorAll('.production-card.is-dragging').forEach(card =>
        card.classList.remove('is-dragging'));
    });

    // No celular, a alça usa Pointer Events; o restante do card continua rolando normalmente.
    board.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
      const grip = event.target.closest('.production-grip');
      const card = grip?.closest('.production-card');
      if (!card || busy) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      pointerDrag = {id: event.pointerId, key: card.dataset.key, card,
        x: event.clientX, y: event.clientY, ghost: null};
    });
    board.addEventListener('pointermove', event => {
      const drag = pointerDrag;
      if (!drag || drag.id !== event.pointerId) return;
      if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
      if (!drag.ghost) {
        drag.ghost = drag.card.cloneNode(true);
        drag.ghost.classList.add('production-drag-ghost');
        drag.ghost.style.width = drag.card.getBoundingClientRect().width + 'px';
        document.body.append(drag.ghost);
        drag.card.classList.add('is-dragging');
      }
      event.preventDefault();
      drag.ghost.style.left = event.clientX - 24 + 'px';
      drag.ghost.style.top = event.clientY - 24 + 'px';
      const bounds = scroll.getBoundingClientRect();
      if (event.clientX > bounds.right - 32) scroll.scrollLeft += 18;
      else if (event.clientX < bounds.left + 32) scroll.scrollLeft -= 18;
      clearHighlight();
      locate(event.clientX, event.clientY, drag.key)?.classList.add('is-drop-target');
    });
    function endPointer(event) {
      const drag = pointerDrag;
      if (!drag || drag.id !== event.pointerId) return;
      const column = drag.ghost && event.type === 'pointerup'
        ? locate(event.clientX, event.clientY, drag.key) : null;
      drag.ghost?.remove();
      drag.card.classList.remove('is-dragging');
      clearHighlight();
      pointerDrag = null;
      if (drag.ghost) suppressClickUntil = Date.now() + 400;
      if (column) move(drag.key, column.dataset.productionColumn);
    }
    board.addEventListener('pointerup', endPointer);
    board.addEventListener('pointercancel', endPointer);
    await reload();
  }
})();



