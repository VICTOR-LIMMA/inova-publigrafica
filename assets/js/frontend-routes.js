/* A URL escolhe a seção; os controles existentes continuam abrindo as telas. */
(function () {
  const routes = Object.freeze({
    dashboard: '/dashboard',
    financeiro: '/financeiro',
    orcamento: '/orcamentos',
    pedido: '/pedidos',
    'vendas-rapidas': '/venda-rapida',
    producao: '/kanban',
    'kanban-orcamentos': '/kanban-orcamentos',
    agenda: '/agenda-pedidos',
    clientes: '/clientes',
    produtos: '/produtos',
    categorias: '/categorias',
    'documentos-antigos': '/documentos-antigos',
    usuarios: '/usuarios',
  });
  const pages = Object.fromEntries(Object.entries(routes).map(([page, path]) => [path, page]));
  pages['/producao'] = 'producao';
  let rendering = false;
  let ready = false;
  let restored = false;
  // Outros complementos usam esse global para dados de atendimento e removem
  // o perfil. Guarde a identidade recebida pelo login para decidir a navegação.
  let authenticatedUser = window.publigrafCurrentUser;
  document.addEventListener('publigraf:authenticated', event => {
    authenticatedUser = event.detail;
  });

  function currentPage() {
    return pages[location.pathname.replace(/\/+$/, '') || '/'] || null;
  }

  function record(page, replace = false) {
    if (rendering || !routes[page]) return;
    if (location.pathname !== routes[page]) {
      history[replace ? 'replaceState' : 'pushState'](null, '', routes[page] + location.search + location.hash);
    }
  }

  function controlFor(page) {
    return document.querySelector(`.sidebar-nav [data-tab="${page}"]`) ||
      document.querySelector(`.tab[data-tab="${page}"]`);
  }

  function navigate(page, options = {}) {
    if (!routes[page] || document.body.classList.contains('auth-pending')) return false;
    if ((page === 'financeiro' || page === 'usuarios') && authenticatedUser?.perfil !== 'administrador') {
      // Reaproveita o dashboard; as APIs mantêm suas próprias regras de acesso.
      return navigate('dashboard', { replace: true });
    }
    const control = controlFor(page);
    if (!control) return false;
    if (!options.fromHistory) record(page, options.replace);
    rendering = true;
    try {
      control.click();
    } finally {
      rendering = false;
    }
    document.querySelectorAll('.sidebar-nav [data-tab]').forEach(link => {
      const active = link.dataset.tab === page;
      link.classList.toggle('active', active);
      link.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.body.classList.remove('sidebar-open');
    document.getElementById('mobileMenu')?.setAttribute('aria-expanded', 'false');
    return true;
  }

  function plainClick(event) {
    return !event.defaultPrevented && event.button === 0 &&
      !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  }

  document.addEventListener('click', event => {
    if (rendering) {
      // O clique interno executa o handler legado, sem seguir o href novamente.
      if (event.target.closest('.sidebar-nav a[data-tab]')) event.preventDefault();
      return;
    }
    const control = event.target.closest('.sidebar-nav [data-tab],.tab[data-tab]');
    if (!control || !routes[control.dataset.tab]) return;
    if (!plainClick(event) || control.hasAttribute('download') ||
        (control.target && control.target !== '_self')) {
      // Não deixa os handlers legados interceptarem Ctrl/Shift/clique modificado.
      event.stopImmediatePropagation();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    navigate(control.dataset.tab);
  }, true);

  function restore() {
    if (!ready || restored || document.body.classList.contains('auth-pending')) return;
    const page = currentPage() || 'orcamento';
    // Financeiro e Usuários são adicionados pelos módulos após validar a sessão.
    if (navigate(page, { replace: true })) restored = true;
  }

  window.publigrafRouter = {
    routes, currentPage, navigate, record,
    get rendering() { return rendering; },
  };
  window.addEventListener('popstate', () => {
    navigate(currentPage() || 'orcamento', { fromHistory: true });
  });
  new MutationObserver(restore).observe(document.body, {
    attributes: true, attributeFilter: ['class'], childList: true, subtree: true,
  });
  document.addEventListener('DOMContentLoaded', () => {
    ready = true;
    restore();
  });
})();
