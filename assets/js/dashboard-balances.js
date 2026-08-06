/* Mostra no dashboard o valor total vendido e tudo que ainda está pendente. */
(function(){
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  function render(){
    const data=window.publigrafDashboardData,grid=document.querySelector('#dashContent .dash-grid');
    if(!data||!grid||grid.dataset.balanceCards==='ready')return;
    const pending=[...grid.querySelectorAll('.dash-card')].find(card=>card.querySelector('b')?.textContent.trim()==='Saldo');
    if(pending){
      pending.querySelector('b').textContent='Valores a receber';
      pending.querySelector('strong').textContent=money(data.valores_a_receber||0);
    }
    const total=document.createElement('div');total.className='dash-card';total.innerHTML='<b>Saldo total</b><strong>'+money(data.saldo_total||0)+'</strong>';
    grid.append(total);
    grid.dataset.balanceCards='ready';
  }
  document.addEventListener('publigraf:dashboard-data',()=>setTimeout(render,0));
  new MutationObserver(()=>setTimeout(render,0)).observe(document.documentElement,{childList:true,subtree:true});
})();
