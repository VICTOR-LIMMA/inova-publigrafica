/* A página é restaurada pelo roteador a partir da URL, nunca do localStorage. */
(function () {
  document.addEventListener('click', event => {
    const tab = event.target.closest('.tab[data-tab],.sidebar-nav [data-tab]');
    if (!tab || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    try { localStorage.setItem('publigraf_pagina_ativa', tab.dataset.tab); } catch (_) {}
  }, true);
})();
