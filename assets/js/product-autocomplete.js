/* Sugestões do catálogo para itens livres de orçamento e pedido.
   O item continua sendo livre: apenas nomes selecionados no catálogo recebem o preço padrão. */
(function () {
  let productsByName = new Map();

  function normalized(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLocaleLowerCase('pt-BR');
  }

  function ensureList() {
    let list = document.getElementById('productSuggestions');
    if (!list) {
      list = document.createElement('datalist');
      list.id = 'productSuggestions';
      document.body.appendChild(list);
    }
    return list;
  }

  async function loadProducts() {
    try {
      const all = [];
      let page = 1;
      let pages = 1;
      do {
        const response = await fetch(`/api/produtos?pagina=${page}&por_pagina=100`);
        if (!response.ok) return;
        const payload = await response.json();
        all.push(...(Array.isArray(payload.dados) ? payload.dados : []));
        pages = Number(payload.total_paginas) || 1;
        page += 1;
      } while (page <= pages);

      productsByName = new Map();
      const list = ensureList();
      list.replaceChildren();
      all.filter(product => product.ativo).forEach(product => {
        const name = String(product.nome || '').trim();
        if (!name) return;
        productsByName.set(normalized(name), product);
        const option = document.createElement('option');
        option.value = name;
        option.label = product.categoria_nome ? `${product.categoria_nome} · ${name}` : name;
        list.appendChild(option);
      });
    } catch (_) {
      // O catálogo é uma ajuda visual; o preenchimento livre continua funcionando sem ele.
    }
  }

  document.addEventListener('input', event => {
    const description = event.target;
    if (!description.matches('#itemsBody .desc')) return;

    const product = productsByName.get(normalized(description.value));
    description.dispatchEvent(new CustomEvent('publigraf:product-selected', { bubbles: true, detail: product || null }));
    if (!product || ['metro_quadrado','metro_quadrado_unitario','metro_linear'].includes(product.unidade_venda)) return;

    const price = description.closest('tr')?.querySelector('.valor');
    const standardPrice = Number(product.preco_padrao);
    if (!price || !Number.isFinite(standardPrice) || Number(price.value || 0) !== 0) return;

    price.value = String(standardPrice);
    price.dispatchEvent(new Event('input', { bubbles: true }));
  });

  document.addEventListener('DOMContentLoaded', loadProducts);
  document.addEventListener('publigraf:products-changed', loadProducts);
})();

