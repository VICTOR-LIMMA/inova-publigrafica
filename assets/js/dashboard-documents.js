/* Lista os pedidos do formulário e permite acompanhar o status no dashboard. */
(function () {
  const esc = value => {
    const node = document.createElement('div');
    node.textContent = value || '';
    return node.innerHTML;
  };
  const money = value => Number(value || 0).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
  const statusClass = status => String(status || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-');
  const paymentBadges = doc => {
    const recorded = Array.isArray(doc.pagamentos) ? doc.pagamentos.filter(payment => Number(payment.valor) > 0) : [];
    const payments = recorded.length ? recorded : Number(doc.valorPago) > 0
      ? [{valor: doc.valorPago, forma: doc.formaPagamento}] : [];
    const badges = payments.map(payment => {
      const method = String(payment.forma || doc.formaPagamento || '').trim() || 'Forma não informada';
      return `<small class="dashboard-history-payment-method">${esc(method)} · ${money(payment.valor)}</small>`;
    });
    const remaining = Math.max(0, Number(doc.valorRestante ?? (Number(doc.total || 0) - Number(doc.valorPago || 0))) || 0);
    if (remaining > 0.005) badges.push(`<small class="dashboard-history-payment-method pending-payment-method">Pendente · ${money(remaining)}</small>`);
    return badges.join('');
  };

  async function render() {
    const content = document.getElementById('dashContent');
    if (!content || content.querySelector('#dashboardMainDocuments')) return;
    const section = document.createElement('section');
    section.className = 'dash-side dashboard-order-history';
    section.id = 'dashboardMainDocuments';
    section.innerHTML = '<h3>Pedidos de Orçamento / Pedido</h3><p class="dashboard-history-description">Selecione uma etapa e salve o status sem abrir o pedido completo.</p><div class="loading-state">Carregando pedidos...</div>';
    content.append(section);
    try {
      const response = await fetch('/api/documentos');
      if (!response.ok) throw new Error();
      const selected = document.getElementById('dashStatusFilter')?.value || '';
      const {inicio = '', fim = ''} = window.publigrafDashboardPeriod || {};
      const docs = (await response.json()).filter(doc => {
        const data = String(doc.data || '');
        return doc.tipo === 'Pedido' && (!selected || doc.status === selected) &&
          (!inicio || data >= inicio) && (!fim || data <= fim);
      }).sort((a, b) => (b.number || 0) - (a.number || 0));
      if (!section.isConnected) return;
      const rows = docs.map(doc => {
        const control = window.dashboardStatusControl?.({
          id: doc.id, origem: 'documento', numero: doc.number, status: doc.status,
          saldo: doc.valorRestante ?? Math.max(0, Number(doc.total || 0) - Number(doc.valorPago || 0)),
        }) || '';
        return `<div class="dashboard-history-row"><strong>#${esc(String(doc.number || '').padStart(6, '0'))}</strong><span>${esc(doc.cliente?.nome || 'Consumidor final')}</span><span><span class="status-badge status-${statusClass(doc.status)}">${esc(doc.status)}</span></span><div class="dashboard-history-summary">${paymentBadges(doc)}<strong>${money(doc.total)}</strong></div><div class="dashboard-row-actions"><button class="mini-btn" type="button" data-edit-document="${esc(doc.number)}">Abrir pedido</button>${control}</div></div>`;
      }).join('');
      section.innerHTML = `<h3>Pedidos de Orçamento / Pedido</h3><p class="dashboard-history-description">Pedidos do período selecionado acima.</p><div class="dashboard-history-table"><div class="dashboard-history-head"><span>Número</span><span>Cliente</span><span>Status</span><span>Pagamento / Total</span><span>Ação</span></div>${docs.length ? rows : '<div class="dash-empty">Nenhum pedido com este status no período.</div>'}</div>`;
      section.querySelectorAll('[data-edit-document]').forEach(button => {
        button.onclick = () => window.openOrderDetail?.(button.dataset.editDocument);
      });
    } catch (_) {
      if (section.isConnected) section.innerHTML = '<h3>Pedidos de Orçamento / Pedido</h3><div class="dash-empty">Não foi possível carregar os pedidos.</div>';
    }
  }

  document.addEventListener('change', event => {
    if (event.target.id === 'dashStatusFilter') {
      document.getElementById('dashboardMainDocuments')?.remove();
      setTimeout(render, 120);
    }
  });
  document.addEventListener('publigraf:documents-changed', () => {
    document.getElementById('dashboardMainDocuments')?.remove();
    setTimeout(render, 80);
  });
  new MutationObserver(() => setTimeout(render, 0)).observe(document.documentElement, {childList: true, subtree: true});
})();
