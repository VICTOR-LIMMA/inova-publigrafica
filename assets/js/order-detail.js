/* Tela resumida de pedido: status, entregas por item e pagamentos sem abrir o formulário completo. */
(function () {
  const statusOptions = ['Arte-Final', 'Enviar para produção', 'Aguardando Liberação de Produção', 'Produção', 'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue'];
  const deliveryOptions = ['Pendente', 'Disponível para Retirada', 'Entregue'];
  const paymentOptions = ['PIX', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Transferência', 'Boleto', 'Link de pagamento', 'Outro'];
  let current = null;

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const money = value => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dateBR = value => value ? String(value).split('-').reverse().join('/') : 'Não informado';
  const paymentDate = (payment, orderDate) => payment.registradoEm
    ? new Date(payment.registradoEm).toLocaleDateString('pt-BR', {timeZone: 'America/Sao_Paulo'})
    : `${dateBR(orderDate)} (histórico)`;
  const optionList = (options, selected) => options.map(option => `<option${option === selected ? ' selected' : ''}>${escapeHtml(option)}</option>`).join('');

  function toast(message) {
    const target = document.getElementById('toastMsg');
    const box = document.getElementById('toast');
    if (!target || !box) return;
    target.textContent = message;
    box.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => box.classList.remove('show'), 2600);
  }

  async function request(url, options = {}) {
    const response = await fetch(url, options);
    if (!response.ok) {
      let message = 'Não foi possível salvar a alteração.';
      try { message = (await response.json())?.error?.message || message; } catch (_) {}
      throw new Error(message);
    }
    return response.json();
  }

  function setViewVisible() {
    window.publigrafRouter?.record('pedido');
    const number = String(current?.number || '').padStart(6, '0');
    const title = document.getElementById('pageTitle');
    const subtitle = document.getElementById('pageSubtitle');
    if (title) title.textContent = `Pedido #${number}`;
    if (subtitle) subtitle.textContent = 'Acompanhamento, entrega e pagamento do pedido';
    document.querySelectorAll('.sidebar-nav [data-tab]').forEach(button => {
      const active = button.dataset.tab === 'pedido';
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.querySelector('.topbar')?.setAttribute('hidden', '');
    document.getElementById('documentView')?.setAttribute('hidden', '');
    const view = document.getElementById('catalogView');
    view.hidden = false;
    return view;
  }

  function setSaveNote(message = '', kind = '') {
    const note = document.getElementById('orderDetailSaveNote');
    if (!note) return;
    note.textContent = message;
    note.className = `order-detail-save-note${kind ? ` is-${kind}` : ''}`;
  }

  function paymentList(documento) {
    const payments = Array.isArray(documento.pagamentos) ? documento.pagamentos : [];
    return payments.length
      ? `<div class="order-detail-payments">${payments.map(payment => `<div class="order-detail-payment-row"><span>${escapeHtml(payment.forma || 'Outro')} · ${escapeHtml(paymentDate(payment, documento.data))}</span><strong>${money(payment.valor)}</strong></div>`).join('')}</div>`
      : '<p class="order-detail-save-note">Nenhum pagamento registrado.</p>';
  }

  function render() {
    if (!current) return;
    const view = setViewVisible();
    const client = current.cliente || {};
    const total = Number(current.total || 0);
    const paid = Number(current.valorPago || 0);
    const remaining = Math.max(0, Number(current.valorRestante ?? total - paid));
    const items = Array.isArray(current.items) ? current.items : [];
    const itemRows = items.length ? items.map((item, index) => {
      const quantity = Number(item.qtd) || 0;
      const linear = item.unidade === 'metro_linear';
      const perUnit = item.unidade === 'metro_quadrado_unitario';
      const measured = item.unidade === 'metro_quadrado' || perUnit || linear;
      const amount = measured && item.valorTotal != null ? Number(item.valorTotal) : quantity * (Number(item.valor) || 0);
      const detail = perUnit ? `${quantity} peça(s) · Metro quadrado por unidade · ${escapeHtml(item.largura_cm)} × ${escapeHtml(item.altura_cm)} cm · ${money(item.preco_m2)} /m² · mínimo por unidade ${money(item.preco_minimo)} · valor unitário ${money(item.valor)}` : linear ? `${quantity} unidade(s) · Metro linear · faixa ${escapeHtml(item.largura_faixa_cm)} × ${escapeHtml(item.comprimento_cm)} cm · ${money(item.preco_metro_linear)} /m linear` : measured
        ? `${quantity} peça(s) · ${escapeHtml(item.largura_cm)} × ${escapeHtml(item.altura_cm)} cm · ${money(item.preco_m2)} /m²`
        : `${quantity} unidade(s) · ${money(item.valor || 0)} cada`;
      return `<article class="order-detail-item"><div><strong>${escapeHtml(item.desc || 'Item sem descrição')}</strong><small>${detail}</small></div><strong class="order-detail-item-value">${money(amount)}</strong><label><span class="sr-only">Situação de entrega do item ${index + 1}</span><select data-item-delivery="${index}">${optionList(deliveryOptions, item.entregaStatus || 'Pendente')}</select></label></article>`;
    }).join('') : '<div class="history-empty">Nenhum item registrado neste pedido.</div>';
    view.innerHTML = `<section class="order-detail" aria-label="Detalhes do pedido">
      <header class="order-detail-head">
        <div><p class="order-detail-eyebrow">Acompanhamento do pedido</p><h2>Pedido Nº ${escapeHtml(String(current.number || '').padStart(6, '0'))}</h2><p>Altere o andamento, a entrega de cada item e registre pagamentos sem editar o pedido inteiro.</p></div>
        <div class="order-detail-actions no-print"><button class="mini-btn" type="button" id="orderDetailBack">Voltar aos pedidos</button><button class="mini-btn" type="button" id="orderDetailEdit">Edição completa</button>${WhatsAppCenter.button('documento',current.id,current.status,current.tipo)}<button class="mini-btn" type="button" id="orderDetailCopy">Copiar para WhatsApp</button><button class="mini-btn" type="button" id="orderDetailPrint">Imprimir</button></div>
      </header>
      <div class="order-detail-grid">
        <div class="order-detail-main">
          <section class="order-detail-card"><h3 class="order-detail-section-title"><span>01</span>Resumo do pedido</h3>
            <div class="order-detail-summary"><div class="order-detail-meta"><span>Cliente</span><strong>${escapeHtml(client.nome || 'Consumidor final')}</strong></div><div class="order-detail-meta"><span>Telefone</span><strong>${escapeHtml(client.telefone || 'Não informado')}</strong></div><div class="order-detail-meta"><span>Vendedor</span><strong>${escapeHtml(client.vendedor || 'Não informado')}</strong></div><div class="order-detail-meta"><span>Entrega prevista</span><strong>${dateBR(current.prazoEntrega)}</strong></div></div>
            <div class="order-detail-status"><label class="field"><span>Status do pedido</span><select id="orderDetailStatus">${optionList(statusOptions, current.status)}</select></label><span class="status-badge status-${String(current.status || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-')}">${escapeHtml(current.status || '')}</span></div><p id="orderDetailSaveNote" class="order-detail-save-note"></p>
          </section>
          <section class="order-detail-card"><h3 class="order-detail-section-title"><span>02</span>Itens e entrega</h3><div class="order-detail-items">${itemRows}</div></section>
        </div>
        <aside class="order-detail-card"><h3 class="order-detail-section-title"><span>R$</span>Financeiro</h3><div class="order-detail-total"><span>Total geral</span><strong>${money(total)}</strong></div><div class="order-detail-money"><div><span>Já pago</span><strong>${money(paid)}</strong></div><div class="remaining"><span>Valor restante</span><strong>${money(remaining)}</strong></div></div>${current.creditoUtilizado?`<p>Crédito do cliente utilizado: <strong>${money(current.creditoUtilizado)}</strong></p>`:''}${client.id?`<button type="button" class="mini-btn" data-client-balance="${escapeHtml(client.id)}">Saldo / utilizar crédito</button>`:''}${paymentList(current)}${remaining > 0.005 ? `<div class="order-detail-payment"><label class="field"><span>Forma de pagamento</span><select id="orderDetailPaymentMethod" required><option value="">Selecione a forma de pagamento</option>${optionList(paymentOptions)}</select></label><label class="field"><span>Valor recebido</span><input id="orderDetailPaymentValue" type="number" min="0.01" max="${remaining}" step="0.01" value="${remaining}"></label><button type="button" class="btn btn-primary" id="orderDetailAddPayment">Registrar pagamento</button></div>` : '<p class="order-detail-save-note">Pedido quitado. Ele pode ser marcado como retirado.</p>'}</aside>
      </div>
    </section>`;
    bindEvents(view);
  }

  async function save(mutator, label) {
    if (!current) return;
    const draft = JSON.parse(JSON.stringify(current));
    mutator(draft);
    setSaveNote('Salvando alteração...', 'saving');
    document.getElementById('orderDetailCopy')?.setAttribute('disabled', '');
    try {
      current = await request('/api/documentos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) });
      setSaveNote(label || 'Alteração salva automaticamente.');
      document.dispatchEvent(new Event('publigraf:documents-changed'));
      render();
    } catch (error) {
      setSaveNote(error.message || 'Não foi possível salvar.', 'error');
      toast(error.message || 'Não foi possível salvar.');
      render();
    }
  }

  function bindEvents(view) {
    view.querySelector('#orderDetailBack')?.addEventListener('click', () => window.openDocumentPage?.('Pedido'));
    view.querySelector('#orderDetailEdit')?.addEventListener('click', () => {
      window.openDocumentPage?.('Pedido');
      setTimeout(() => window.openDocumentEditor?.(current), 0);
    });
    view.querySelector('#orderDetailCopy')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await window.copyOrderWhatsAppMessage?.(current); }
      finally { button.disabled = false; }
    });
    view.querySelector('#orderDetailPrint')?.addEventListener('click', () => {
      window.openDocumentPage?.('Pedido');
      setTimeout(() => { window.openDocumentEditor?.(current); window.print(); }, 80);
    });
    view.querySelector('#orderDetailStatus')?.addEventListener('change', event => save(doc => { doc.status = event.target.value; }, 'Status salvo automaticamente.'));
    view.querySelectorAll('[data-item-delivery]').forEach(select => select.addEventListener('change', event => {
      const index = Number(event.target.dataset.itemDelivery);
      save(doc => {
        if (doc.items?.[index]) doc.items[index].entregaStatus = event.target.value;
        const items = Array.isArray(doc.items) ? doc.items : [];
        const delivered = items.filter(item => item?.entregaStatus === 'Entregue').length;
        if (delivered > 0 && delivered < items.length) doc.status = 'Parcialmente Entregue';
      }, 'Situação de entrega salva automaticamente.');
    }));
    view.querySelector('#orderDetailAddPayment')?.addEventListener('click', () => {
      const value = Number(view.querySelector('#orderDetailPaymentValue')?.value || 0);
      const methodField = view.querySelector('#orderDetailPaymentMethod');
      const method = methodField?.value;
      const total = Number(current.total || 0);
      const paid = Number(current.valorPago || 0);
      const remaining = Math.max(0, total - paid - Number(current.creditoUtilizado||0));
      if (value <= 0 || value > remaining + 0.005) { toast('Informe um valor maior que zero e menor ou igual ao restante.'); return; }
      if (!method) { toast('Selecione a forma de pagamento antes de registrar.'); methodField?.focus(); return; }
      save(doc => {
        const payments = Array.isArray(doc.pagamentos) ? doc.pagamentos : [];
        payments.push({ valor: value, forma: method });
        doc.pagamentos = payments;
        doc.valorPago = paid + value;
        doc.valorRestante = Math.max(0, total - doc.valorPago - Number(doc.creditoUtilizado||0));
      }, 'Pagamento registrado automaticamente.');
    });
  }

  window.openOrderDetail = async function (number) {
    try {
      const docs = await request(`/api/documentos?_=${Date.now()}`);
      const found = docs.find(doc => String(doc.number) === String(number) && doc.tipo === 'Pedido');
      if (!found) { toast('Pedido não encontrado.'); return; }
      current = found;
      localStorage.setItem('publigraf_pagina_ativa', 'pedido');
      render();
    } catch (error) { toast(error.message || 'Não foi possível abrir o pedido.'); }
  };

  document.addEventListener('publigraf:credit-changed',()=>{if(current && document.querySelector('.order-detail'))window.openOrderDetail(current.number)});

  // A lista de histórico continua exibindo o mesmo conteúdo. Ao abrir um
  // pedido, porém, ela usa a tela resumida; orçamentos seguem no formulário.
  document.addEventListener('click', event => {
    const row = event.target.closest('.history-item');
    if (!row || event.target.closest('.hist-del') || window.publigrafDocumentType !== 'Pedido') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.openOrderDetail(row.dataset.num);
  }, true);
})();

