/* Complementa o dashboard com os lançamentos reais de vendas rápidas. */
(function(){
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const escape=value=>{const node=document.createElement('div');node.textContent=value||'';return node.innerHTML};
  function render(){
    const data=window.publigrafDashboardData,content=document.getElementById('dashContent');
    if(!data||!content||content.querySelector('#dashboardQuickSales'))return;
    const grid=content.querySelector('.dash-grid');
    if(grid){const card=document.createElement('div');card.className='dash-card quick-sales-card';card.innerHTML=`<b>Vendas rápidas</b><strong>${money(data.vendas_rapidas_total||0)}</strong>`;grid.append(card)}
    const sales=data.vendas_rapidas||[];
    const section=document.createElement('section');section.className='dash-side dashboard-order-history';section.id='dashboardQuickSales';section.innerHTML=`<h3>Vendas rápidas</h3><p class="dashboard-history-description">Lançamentos de balcão sem pedido completo.</p>${sales.length?`<div class="dashboard-history-table"><div class="dashboard-history-head"><span>Data</span><span>Descrição</span><span>Vendedor</span><span>Vendido</span><span>Recebimento</span></div>${sales.map(sale=>`<div class="dashboard-history-row"><span>${escape(String(sale.data_venda||'').split('-').reverse().join('/'))}</span><strong>${escape(sale.descricao)}</strong><span>${escape(sale.vendedor)}</span><strong>${money(sale.valor_vendido)}</strong><span>${money(sale.valor_pago)}${Number(sale.valor_vendido)>Number(sale.valor_pago)?` · Saldo ${money(Number(sale.valor_vendido)-Number(sale.valor_pago))}`:''}</span></div>`).join('')}</div>`:'<div class="dash-empty">Nenhuma venda rápida no período selecionado.</div>'}`;
    content.append(section);
  }
  document.addEventListener('publigraf:dashboard-data',()=>setTimeout(render,0));
  new MutationObserver(()=>setTimeout(render,0)).observe(document.documentElement,{childList:true,subtree:true});
})();
