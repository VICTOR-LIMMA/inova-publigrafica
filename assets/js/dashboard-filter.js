/* Filtro de status do dashboard para pedidos salvos na tela Orçamento / Pedido. */
(function(){
  const statuses=['','Enviar para produção','Aguardando Liberação de Produção','Produção','Parcialmente Entregue','Disponível para Retirada','Entregue','Arte-Final'];
  let selected='';
  const previousFetch=window.fetch;
  window.fetch=function(url,options){
    const dashboard=new URL(String(url),window.location.origin).pathname==='/api/dashboard';
    if(selected&&dashboard){const target=new URL(String(url),window.location.origin);target.searchParams.set('status',selected);url=target.pathname+target.search}
    const request=previousFetch.call(this,url,options);
    if(dashboard)request.then(response=>response.ok&&response.clone().json().then(data=>{window.publigrafDashboardData=data;document.dispatchEvent(new CustomEvent('publigraf:dashboard-data'))})).catch(()=>{});
    return request;
  };
  function mount(){
    const head=document.querySelector('#catalogView .catalog-head');
    if(!head||head.querySelector('#dashStatusFilter'))return;
    const title=head.querySelector('h2');if(!title||title.textContent.trim()!=='Dashboard')return;
    const select=document.createElement('select');select.id='dashStatusFilter';select.className='mini-btn';select.setAttribute('aria-label','Filtrar pedidos por status');select.innerHTML=statuses.map(status=>`<option value="${status}">${status||'Todos os status'}</option>`).join('');
    head.querySelector('div')?.prepend(select);
    select.onchange=()=>{selected=select.value;const active=head.querySelector('[data-period="7"]')||head.querySelector('[data-period="30"]');active?.click()};
  }
  new MutationObserver(mount).observe(document.documentElement,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',()=>setInterval(mount,400));
})();
