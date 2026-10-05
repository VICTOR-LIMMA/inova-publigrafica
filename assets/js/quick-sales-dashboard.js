/* Complementa o dashboard com os lançamentos reais de vendas rápidas. */
(function(){
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const escape=value=>{const node=document.createElement('div');node.textContent=value||'';return node.innerHTML};
  const paymentBadges=sale=>{
    const recorded=Array.isArray(sale.pagamentos)?sale.pagamentos.filter(payment=>Number(payment.valor)>0):[];
    const payments=recorded.length?recorded:Number(sale.valor_pago)>0?[{valor:sale.valor_pago}]:[];
    return payments.map(payment=>`<small class="dashboard-quick-payment-method">${escape(String(payment.forma||'').trim()||'Forma não informada')} · ${money(payment.valor)}</small>`).join('');
  };
  function render(){
    const data=window.publigrafDashboardData,content=document.getElementById('dashContent');
    if(!data||!content||content.querySelector('#dashboardQuickSales'))return;
    const sales=data.vendas_rapidas||[];
    const section=document.createElement('section');section.className='dash-side dashboard-order-history';section.id='dashboardQuickSales';section.innerHTML=`<h3>Vendas rápidas</h3><p class="dashboard-history-description">Lançamentos de balcão sem pedido completo.</p>${sales.length?`<div class="dashboard-history-table"><div class="dashboard-history-head"><span>Data</span><span>Descrição</span><span>Cliente / Atendimento</span><span>Vendido</span><span>Recebimento</span></div>${sales.map(sale=>`<div class="dashboard-history-row"><span>${escape(String(sale.data_venda||'').split('-').reverse().join('/'))}</span><strong>${escape(sale.descricao)}</strong><span>${escape(sale.cliente_nome||'Cliente Balcão')} · ${escape(sale.vendedor)}</span><strong>${money(sale.valor_vendido)}</strong><div class="dashboard-quick-payment-summary">${paymentBadges(sale)}</div></div>`).join('')}</div>`:'<div class="dash-empty">Nenhuma venda rápida no período selecionado.</div>'}`;
    content.append(section);
  }
  document.addEventListener('publigraf:dashboard-data',()=>setTimeout(render,0));
  new MutationObserver(()=>setTimeout(render,0)).observe(document.documentElement,{childList:true,subtree:true});
})();
