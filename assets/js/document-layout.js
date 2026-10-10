/* Reposiciona os mesmos campos, mantendo referências, valores e eventos.
   O modelo independente de impressão/PDF permanece integralmente intacto. */
(function () {
  'use strict';
  function setup() {
    const view = document.getElementById('documentView');
    const sidebar = view?.querySelector(':scope > .sidebar');
    const metadata = document.querySelector('.doc-meta');
    const header = document.querySelector('.app-header');
    if (!view || !sidebar || !metadata) return;
    const mobile = matchMedia('(max-width: 900px)');
    function place() {
      const target = mobile.matches ? view : sidebar;
      if (metadata.parentElement !== target) target.prepend(metadata);
    }
    function measureHeader() {
      const height = Math.ceil(header?.getBoundingClientRect().height || 88) + 'px';
      if (view.style.getPropertyValue('--document-header-height') !== height) {
        view.style.setProperty('--document-header-height', height);
      }
    }
    place(); measureHeader();
    mobile.addEventListener('change', place);
    if (header && window.ResizeObserver) new ResizeObserver(measureHeader).observe(header);
    window.addEventListener('resize', measureHeader);
    document.body.classList.add('document-layout-ready');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();
