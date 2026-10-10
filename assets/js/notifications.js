/* Avisos de alterações observadas no banco; leitura individual neste navegador.
   Não é um histórico de auditoria: compara a situação atual à última consulta. */
(function () {
  'use strict';
  let user, key, state, bell, panel, timer, busy = false, error = '', previousFocus;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const empty = () => ({version: 1, initialized: false, snapshot: {}, notices: []});
  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      if (value?.version === 1 && value.snapshot && Array.isArray(value.notices)) return value;
    } catch (_) {}
    return state || empty();
  }
  function save() { try { localStorage.setItem(key, JSON.stringify(state)); } catch (_) {} }
  function render() {
    if (!bell || !state) return;
    const unread = state.notices.filter(n => !n.read).length;
    bell.setAttribute('aria-label', 'Notificações' + (unread ? ', ' + unread + ' não lidas' : ', nenhuma não lida'));
    let badge = bell.querySelector('.notification-count');
    if (!badge) { badge = document.createElement('span'); badge.className = 'notification-count'; badge.setAttribute('aria-hidden', 'true'); bell.append(badge); }
    badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : unread;
    panel.querySelector('.notification-feedback').textContent = error || 'Atualização a cada 30 segundos · avisos neste navegador';
    panel.querySelector('.notification-read-all').disabled = !unread;
    panel.querySelector('.notification-list').innerHTML = state.notices.length ? state.notices.map(n =>
      '<li><button type="button" data-notice="' + escape(n.event) + '" class="notification-item ' + (n.read ? '' : 'is-unread') + '">' +
      '<strong>' + (n.kind === 'new' ? 'Novo pedido' : 'Status atualizado') + ' · Nº ' + escape(String(n.number || '').padStart(6, '0')) + '</strong>' +
      '<span>' + escape(n.client || 'Consumidor final') + '</span><span>' + escape(n.kind === 'new' ? n.status : n.previous + ' → ' + n.status) + '</span>' +
      '<small>' + escape(new Date(n.detected).toLocaleString('pt-BR')) + (n.read ? '' : ' · Não lida') + '</small></button></li>').join('') :
      '<li class="notification-empty">Nenhuma novidade desde a primeira consulta.</li>';
  }
  async function refresh() {
    if (!user || busy || document.hidden) return;
    busy = true;
    try {
      const response = await fetch('/api/notificacoes', {cache: 'no-store'});
      if (response.status === 401) { stop(); return; }
      if (!response.ok) throw new Error('Não foi possível atualizar os avisos. Tentaremos novamente.');
      const data = await response.json();
      if (!Array.isArray(data.dados)) throw new Error('Não foi possível atualizar os avisos.');
      state = read();
      const snapshot = Object.create(null), additions = [];
      for (const order of data.dados) {
        const old = state.snapshot[order.key];
        snapshot[order.key] = {status: order.status};
        if (state.initialized && (!old || old.status !== order.status)) {
          additions.push({...order, previous: old?.status, kind: old ? 'status' : 'new',
            detected: Date.now(), event: order.key + ':' + order.updated + ':' + order.status, read: false});
        }
      }
      const existing = new Set(state.notices.map(n => n.event));
      state.notices = [...additions.filter(n => !existing.has(n.event)).reverse(), ...state.notices]
        .filter(n => Object.hasOwn(snapshot, n.key)).slice(0, 100);
      state.snapshot = snapshot; state.initialized = true;
      error = ''; save(); render();
    } catch (e) { error = e.message; render(); } finally { busy = false; }
  }
  function close() { if (!panel) return; panel.hidden = true; bell.setAttribute('aria-expanded', 'false'); }
  async function openNotice(eventId) {
    state = read();
    const notice = state.notices.find(n => n.event === eventId);
    if (!notice) return;
    notice.read = true; save(); render(); close();
    // Finaliza o clique do popover antes de disparar a navegação existente.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (notice.source === 'documento') {
      window.publigrafRouter.navigate('pedido');
      await window.openOrderDetail?.(notice.number);
    } else {
      window.publigrafRouter.navigate('producao');
      // Reutiliza exatamente o diálogo de detalhes do Kanban.
      await window.openProductionOrder?.(notice.id);
    }
  }
  function bind() {
    if (bell || !user) return;
    bell = document.querySelector('.header-bell'); if (!bell) return;
    bell.type = 'button'; bell.setAttribute('aria-expanded', 'false'); bell.setAttribute('aria-controls', 'notificationPanel');
    panel = document.createElement('section'); panel.id = 'notificationPanel'; panel.className = 'notification-panel'; panel.hidden = true;
    panel.setAttribute('aria-label', 'Notificações dos pedidos');
    panel.innerHTML = '<div class="notification-heading"><h2>Notificações</h2><button type="button" class="notification-close" aria-label="Fechar notificações">×</button></div>' +
      '<div class="notification-actions"><button type="button" class="notification-read-all">Marcar todas como lidas</button></div>' +
      '<p class="notification-feedback" role="status"></p><ul class="notification-list"></ul>';
    document.body.append(panel);
    bell.addEventListener('click', () => { const opening = panel.hidden; panel.hidden = !opening; bell.setAttribute('aria-expanded', String(opening)); if (opening) { previousFocus = bell; refresh(); panel.querySelector('.notification-close').focus(); } });
    panel.querySelector('.notification-close').onclick = () => { close(); previousFocus?.focus(); };
    panel.querySelector('.notification-read-all').onclick = () => { state = read(); state.notices.forEach(n => n.read = true); save(); render(); };
    panel.addEventListener('click', e => { const button = e.target.closest('[data-notice]'); if (button) openNotice(button.dataset.notice); });
    render(); refresh(); timer = setInterval(refresh, 30000);
  }
  function stop() { clearInterval(timer); user = null; close(); state = empty(); if (panel) render(); }
  function start(current) {
    if (!current?.id || user?.id === current.id) return;
    clearInterval(timer); user = current; key = 'inova.notifications.v1.' + current.id; state = null; state = read();
    if (bell) { render(); refresh(); timer = setInterval(refresh, 30000); } else bind();
  }
  document.addEventListener('publigraf:authenticated', e => start(e.detail));
  document.addEventListener('publigraf:documents-changed', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  document.addEventListener('click', e => { if (panel && !panel.contains(e.target) && !bell.contains(e.target)) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel && !panel.hidden) { close(); previousFocus?.focus(); } });
  window.addEventListener('storage', e => { if (e.key === key && user) { state = null; state = read(); render(); } });
  // A estrutura do cabeçalho é criada pelo app.js; não duplicar o botão.
  const observer = new MutationObserver(() => { if (!bell && user) bind(); if (bell) observer.disconnect(); });
  observer.observe(document.documentElement, {childList: true, subtree: true});
  if (window.publigrafCurrentUser) start(window.publigrafCurrentUser);
})();
