/* Separa visualmente orçamentos e pedidos, preservando o formulário e as rotas existentes. */
(function () {
  const pages = {
    Orçamento: ['orcamento', 'Orçamentos', 'Crie orçamentos para seus clientes', 'Histórico de orçamentos'],
    Pedido: ['pedido', 'Pedidos', 'Registre e acompanhe os pedidos dos clientes', 'Histórico de pedidos'],
  };

  function updateDeliveryField(type) {
    const field = document.querySelector('[data-pedido-field]');
    const input = document.getElementById('fPrazoEntrega');
    const isOrder = type === 'Pedido';
    if (field) field.hidden = !isOrder;
    if (input) {
      input.disabled = !isOrder;
      input.required = isOrder;
    }
  }

  function setPageVisual(type) {
    const [tab, title, subtitle, historyTitle] = pages[type];
    const previousType = window.publigrafDocumentType;
    window.publigrafDocumentType = type;
    if (previousType !== type) window.publigrafHistorySearch?.reset();
    document.getElementById('pageTitle').textContent = title;
    document.getElementById('pageSubtitle').textContent = subtitle;
    document.querySelectorAll('.sidebar-nav [data-tab]').forEach(button => {
      const active = button.dataset.tab === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    const heading = document.querySelector('#documentView .history-list')?.closest('.card')?.querySelector('.card-title');
    if (heading) heading.innerHTML = `<span class="num">03</span> ${historyTitle}`;
    const typeSelect = document.getElementById('fTipo');
    if (typeSelect) typeSelect.disabled = true;
    updateDeliveryField(type);
  }

  function normalizeSidebar() {
    const navigation = document.querySelector('.sidebar-nav');
    if (!navigation) return;
    const budget = navigation.querySelector('[data-tab="orcamento"]');
    if (!budget) return;
    if (navigation.dataset.documentsSeparated === 'true' && navigation.querySelectorAll('[data-tab="pedido"]').length === 1 && !navigation.querySelector('[data-tab="pedidos"]')) return;
    navigation.dataset.documentsSeparated = 'true';
    budget.innerHTML = '<i data-lucide="file-text"></i><span>Orçamentos</span>';
    navigation.querySelectorAll('[data-tab="pedidos"]').forEach(button => button.remove());
    const existingOrders = [...navigation.querySelectorAll('[data-tab="pedido"]')];
    let orders = existingOrders.shift();
    existingOrders.forEach(button => button.remove());
    if (!orders) {
      orders = document.createElement('a');
      orders.href = '/pedidos';
      orders.dataset.tab = 'pedido';
      budget.insertAdjacentElement('afterend', orders);
    }
    orders.innerHTML = '<i data-lucide="shopping-bag"></i><span>Pedidos</span>';
    window.lucide?.createIcons();
  }

  window.openDocumentPage = function (type) {
    if (!pages[type]) return;
    if (window.publigrafRouter && !window.publigrafRouter.rendering) {
      return window.publigrafRouter.navigate(pages[type][0]);
    }
    document.querySelector('.tab[data-tab="orcamento"]')?.click();
    window.startNewDocument?.(type);
    const select = document.getElementById('fTipo');
    if (select) {
      select.disabled = false;
      select.value = type;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setPageVisual(type);
    // A lista é filtrada por tipo. Sem esta atualização, ao alternar entre
    // Orçamentos e Pedidos ela podia continuar exibindo o histórico anterior.
    window.refreshDocumentHistory?.();
    localStorage.setItem('publigraf_pagina_ativa', pages[type][0]);
  };

  document.addEventListener('click', event => {
    const button = event.target.closest('.sidebar-nav [data-tab="orcamento"],.sidebar-nav [data-tab="pedido"]');
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.openDocumentPage(button.dataset.tab === 'pedido' ? 'Pedido' : 'Orçamento');
    document.body.classList.remove('sidebar-open');
    document.getElementById('mobileMenu')?.setAttribute('aria-expanded', 'false');
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    normalizeSidebar();
  });
  new MutationObserver(normalizeSidebar).observe(document.documentElement, { childList: true, subtree: true });
})();

