/* Troca o status do pedido diretamente nas listas do dashboard. */
(function () {
  const statuses = [
    'Arte-Final', 'Enviar para produção', 'Aguardando Liberação de Produção',
    'Produção', 'Parcialmente Entregue', 'Disponível para Retirada', 'Entregue',
  ];
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => (
    {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]
  ));

  window.dashboardStatusControl = function (order) {
    if (!['documento', 'pedido_estruturado'].includes(order.origem)) return '';
    const current = String(order.status || '');
    const options = statuses.includes(current) ? statuses : [current, ...statuses];
    const number = String(order.numero || '');
    return `<div class="dashboard-status-control" data-dashboard-status-id="${escapeHtml(order.id)}" data-origin="${escapeHtml(order.origem)}" data-original-status="${escapeHtml(current)}">
      <label><span class="sr-only">Alterar status do pedido ${escapeHtml(number)}</span><select aria-label="Status do pedido ${escapeHtml(number)}" data-dashboard-status-select>${options.map(status => `<option value="${escapeHtml(status)}"${status === current ? ' selected' : ''}${status === 'Entregue' && Number(order.saldo) > 0.005 && status !== current ? ' disabled' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label>
      <button class="mini-btn" type="button" data-dashboard-status-save disabled>Salvar status</button>
      <small class="dashboard-status-feedback" role="alert" hidden></small>
    </div>`;
  };

  function toast(message) {
    const box = document.getElementById('toast');
    const label = document.getElementById('toastMsg');
    if (!box || !label) return;
    label.textContent = message;
    box.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => box.classList.remove('show'), 2600);
  }

  document.addEventListener('change', event => {
    const select = event.target.closest('[data-dashboard-status-select]');
    if (!select) return;
    const control = select.closest('[data-dashboard-status-id]');
    const button = control.querySelector('[data-dashboard-status-save]');
    button.disabled = select.value === control.dataset.originalStatus;
    control.querySelector('.dashboard-status-feedback').hidden = true;
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-dashboard-status-save]');
    if (!button || button.disabled) return;
    const control = button.closest('[data-dashboard-status-id]');
    const select = control.querySelector('[data-dashboard-status-select]');
    const feedback = control.querySelector('.dashboard-status-feedback');
    const path = control.dataset.origin === 'documento' ? 'documentos' : 'pedidos';
    button.disabled = true;
    select.disabled = true;
    try {
      const response = await fetch(`/api/${path}/${encodeURIComponent(control.dataset.dashboardStatusId)}/status`, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({status: select.value}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Não foi possível salvar o status.');
      const details = document.getElementById('dashboardMetricDetails');
      const metric = details && {type: details.dataset.metricType, title: details.dataset.metricTitle};
      await window.refreshRequestedDashboard?.();
      if (metric?.type) await window.showDashboardMetricDetails?.(metric.type, metric.title);
      toast('Status do pedido atualizado.');
    } catch (error) {
      if (control.isConnected) {
        feedback.textContent = error.message || 'Não foi possível salvar o status.';
        feedback.hidden = false;
        select.disabled = false;
        button.disabled = false;
      }
      toast(error.message || 'Não foi possível salvar o status.');
    }
  });
})();
