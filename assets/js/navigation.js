/* Ajustes de navegação sem remover dados, rotas ou funções legadas. */
(function(){
  const escapeHtml=value=>{const node=document.createElement('div');node.textContent=value||'';return node.innerHTML};
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  function originalTab(resource){return document.querySelector(`.tab[data-tab="${resource}"]`)}
  function simplifyNavigation(){
    document.querySelectorAll('.sidebar-nav [data-tab="os"],.sidebar-nav [data-tab="categorias"],.sidebar-nav [data-tab="documentos-antigos"]').forEach(button=>button.remove());
  }
  function addProductSections(){
    const view=document.getElementById('catalogView');
    if(!view||view.hidden||view.querySelector('.product-sections')||!document.getElementById('catalogForm'))return;
    const heading=view.querySelector('.catalog-head h2');
    const text=heading?.textContent.toLowerCase()||'';
    const products=text.includes('produto');
    const categories=text.includes('categoria');
    if(!products&&!categories)return;
    const bar=document.createElement('div');bar.className='product-sections no-print';bar.innerHTML=`<button type="button" class="mini-btn ${products?'active':''}" data-section="produtos">Produtos e serviços</button><button type="button" class="mini-btn ${categories?'active':''}" data-section="categorias">Categorias</button>`;
    view.prepend(bar);
    bar.addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;if(button.dataset.section==='categorias'){originalTab('categorias')?.click()}else{originalTab('produtos')?.click()}});
  }
  async function renderOrderHistory(page=1){
    const host=document.getElementById('dashboardOrderHistory');if(!host)return;
    host.innerHTML='<div class="loading-state">Carregando pedidos registrados...</div>';
    try{
      const response=await fetch(`/api/pedidos?pagina=${page}&por_pagina=10`);
      if(!response.ok)throw new Error('Não foi possível carregar pedidos.');
      const data=await response.json();
      host.innerHTML=`<div class="dashboard-history-table"><div class="dashboard-history-head"><span>Número</span><span>Cliente</span><span>Status</span><span>Total</span><span>Ação</span></div>${data.dados.length?data.dados.map(order=>`<div class="dashboard-history-row"><strong>#${escapeHtml(order.numero)}</strong><span>${escapeHtml(order.cliente_nome||'Consumidor final')}</span><span><span class="status-badge status-${String(order.status||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,'-')}">${escapeHtml(order.status)}</span></span><strong>${money(order.total)}</strong><button class="mini-btn" type="button" data-print-order="${escapeHtml(order.id)}" aria-label="Imprimir pedido ${escapeHtml(order.numero)}">Imprimir</button></div>`).join(''):'<div class="dash-empty">Nenhum pedido vendido foi registrado.</div>'}<div class="catalog-pagination"><button class="mini-btn" type="button" data-page="${Math.max(1,data.pagina-1)}" ${data.pagina<=1?'disabled':''}>Anterior</button><span>Página ${data.pagina} de ${data.total_paginas}</span><button class="mini-btn" type="button" data-page="${Math.min(data.total_paginas,data.pagina+1)}" ${data.pagina>=data.total_paginas?'disabled':''}>Próxima</button></div></div>`;
      host.querySelectorAll('[data-page]').forEach(button=>button.onclick=()=>renderOrderHistory(Number(button.dataset.page)));
      host.querySelectorAll('[data-print-order]').forEach(button=>button.onclick=()=>printOrder(button.dataset.printOrder));
    }catch(_){host.innerHTML='<div class="dash-empty">Não foi possível carregar os pedidos. Verifique o login e o servidor.</div>'}
  }
  async function printOrder(id){
    try{const response=await fetch(`/api/pedidos/${encodeURIComponent(id)}`);if(!response.ok)throw new Error();const order=await response.json();const popup=window.open('','_blank');if(!popup)return;popup.document.write(`<!doctype html><html lang="pt-BR"><head><title>Pedido ${escapeHtml(order.numero)}</title><style>body{font-family:Arial,sans-serif;padding:28px;color:#172033}table{border-collapse:collapse;width:100%;margin-top:18px}th,td{padding:9px;border-bottom:1px solid #ddd;text-align:left}h1{color:#5231CC}</style></head><body><h1>Pedido Nº ${escapeHtml(order.numero)}</h1><p><strong>Cliente:</strong> ${escapeHtml(order.cliente_nome||'Consumidor final')}</p><p><strong>Status:</strong> ${escapeHtml(order.status)}</p><table><thead><tr><th>Descrição</th><th>Qtd.</th><th>Total</th></tr></thead><tbody>${(order.itens||[]).map(item=>`<tr><td>${escapeHtml(item.descricao)}${item.unidade==='metro_linear'?`<small>${escapeHtml(window.linearMeterMeasures(item))}</small>`:item.unidade==='metro_quadrado_unitario'?`<small>${escapeHtml(window.squareUnitMeasures(item))}</small>`:''}</td><td>${escapeHtml(item.quantidade)}</td><td>${money(item.valor_total)}</td></tr>`).join('')}</tbody></table><h2>Total: ${money(order.total)}</h2><p>Saldo: ${money(order.saldo)}</p></body></html>`);popup.document.close();popup.focus();popup.print()}catch(_){document.getElementById('toastMsg')&&(document.getElementById('toastMsg').textContent='Não foi possível abrir o pedido para impressão.')}
  }
  function addDashboardHistory(){
    const content=document.getElementById('dashContent');if(!content||content.dataset.ordersHistory)return;
    content.dataset.ordersHistory='true';const section=document.createElement('section');section.className='dash-side dashboard-order-history';section.innerHTML='<h3>Pedidos registrados</h3><p class="dashboard-history-description">Consulte, localize e imprima pedidos já vendidos.</p><div id="dashboardOrderHistory"></div>';content.appendChild(section);renderOrderHistory();
  }
  const observer=new MutationObserver(()=>{simplifyNavigation();addProductSections();addDashboardHistory()});observer.observe(document.documentElement,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',()=>{simplifyNavigation();setInterval(()=>{addProductSections();addDashboardHistory()},450)});setTimeout(simplifyNavigation,0);
})();

