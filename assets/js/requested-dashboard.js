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
  window.showRequestedDashboard = async function () {
    const catalogView = document.getElementById('catalogView');
    catalogView.innerHTML = `<div class="catalog-card full"><div class="catalog-head"><h2>Dashboard</h2><div><button class="mini-btn" data-period="1">Hoje</button><button class="mini-btn" data-period="7">7 dias</button><button class="mini-btn" data-period="30">30 dias</button><input type="date" id="dashStart"><input type="date" id="dashEnd"><button class="mini-btn" id="dashApply">Aplicar</button></div></div><div id="dashContent" class="dash-empty">Carregando dados do dashboard...</div></div>`;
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
        const statusCards = [
          root.valor_orcamentos_total === undefined
            ? card('Orçamentos', budgetCount, 'todas as datas')
            : card('Orçamentos', money(root.valor_orcamentos_total), `${budgetCount} ${budgetCount === 1 ? 'orçamento' : 'orçamentos'} · todas as datas`),
          card('Pedidos', Number(root.pedidos_total) || 0),
          card('Enviar para Produção', Number(root.enviar_producao) || 0, 'todas as datas'),
          ...['Arte-Final', 'Produção', 'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue'].map(status =>
            Object.hasOwn(persistentCounts, status)
              ? card(status, Number(persistentCounts[status]) || 0, 'todas as datas')
              : card(status, statusCounts[status] || 0)),
        ];
        const financialCards = [
          ['Pedidos', root.valor_pedidos_total],
          ['Vendas Rápidas', root.vendas_rapidas_total],
          ['Total Vendido', root.total_vendido],
          ['Pago', root.pago_total],
          ['Valores a Receber', root.valores_a_receber, 'todas as datas'],
        ].filter(([, value]) => value !== undefined).map(([label, value, detail]) => card(label, money(value), detail));
        const sales = root.vendas_por_dia || [], dailyGoal = Number(root.meta_diaria) || 1000;
        window.publigrafDailyGoal = dailyGoal;
        if (window.Chart?.defaults?.scales?.linear) window.Chart.defaults.scales.linear.suggestedMax = dailyGoal;
        const dailySales = Number((sales.find(item => item.data === localISO(new Date())) || {}).total) || 0;
        const max = Math.max(dailyGoal, ...sales.map(item => Number(item.total) || 0));
        content.className = '';
        content.innerHTML = `<div class="dashboard-metrics"><div class="dash-grid dashboard-status-grid">${statusCards.join('')}</div>${financialCards.length ? `<div class="dash-grid dashboard-finance-grid">${financialCards.join('')}</div>` : ''}</div>
        <div class="dashboard-charts"><div class="dash-chart"><div class="dash-chart-head"><h2>Valor pago por data do pedido</h2><span class="daily-goal-value">${money(dailySales)} de ${money(dailyGoal)}</span></div><div class="daily-goal"><div class="daily-goal-info"><strong>Meta diária</strong><span>Progresso dos valores pagos nos lançamentos de hoje</span>${root.pode_editar_meta_diaria ? '<button type="button" class="mini-btn daily-goal-edit">Alterar meta</button>' : ''}</div><div class="daily-goal-track" role="progressbar" aria-label="Meta diária de valores pagos" aria-valuemin="0" aria-valuemax="${dailyGoal}" aria-valuenow="${dailySales}"><span style="width:${Math.min(100,dailySales/dailyGoal*100)}%"></span></div><b>${Math.min(100,Math.round(dailySales/dailyGoal*100))}%</b></div>${sales.length ? `<div class="dash-bars">${sales.map(item => `<div class="dash-bar" style="height:${Math.max(4,(Number(item.total)||0)/max*100)}%" title="${escape(item.data)}: ${money(item.total)}"><span>${escape(String(item.data).slice(8))}</span></div>`).join('')}</div>` : '<div class="dash-empty">Ainda não há lançamentos no período selecionado.</div>'}</div>
        <section class="dash-chart seller-chart" aria-labelledby="sellerChartTitle"><div class="dash-chart-head"><h2 id="sellerChartTitle">Vendas por atendimento</h2><span class="daily-goal-value">Total: ${money(root.total_vendido)}</span></div><p class="seller-chart-description">Valores pagos em pedidos e vendas rápidas no período selecionado.</p>${sellerPie(root.vendas_por_vendedor || [])}</section></div>
        <div class="catalog-view"><div class="catalog-card"><h2>Pedidos por status</h2><div class="catalog-list">${(root.por_status || []).map(item => `<div class="catalog-item"><strong>${escape(item.status)}</strong><span>${item.total}</span></div>`).join('') || '<div class="dash-empty">Sem pedidos no período.</div>'}</div></div><div class="catalog-card"><h2>Produtos mais vendidos</h2><div class="catalog-list">${(root.produtos_mais_vendidos || []).map(item => `<div class="catalog-item"><strong>${escape(item.descricao)}</strong><span>${item.quantidade}</span></div>`).join('') || '<div class="dash-empty">Sem produtos vendidos no período.</div>'}</div></div></div>`;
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
