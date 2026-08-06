/* Indicador específico para os pedidos que aguardam tratamento INOVA. */
(function(){
  function addCard(){
    const grid=document.querySelector('#dashContent .dash-grid');
    const data=window.publigrafDashboardData;
    if(!grid||!data||grid.querySelector('.inova-card'))return;
    const card=document.createElement('div');card.className='dash-card inova-card';card.innerHTML=`<b>Pedidos INOVA</b><strong>${Number(data.pedidos_inova||0)}</strong>`;
    const sales=[...grid.children].find(item=>item.querySelector('b')?.textContent==='Vendas');
    grid.insertBefore(card,sales||null);
  }
  document.addEventListener('publigraf:dashboard-data',()=>setTimeout(addCard,0));
  new MutationObserver(addCard).observe(document.documentElement,{childList:true,subtree:true});
})();
