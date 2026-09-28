/* Mantém os status operacionais adicionais disponíveis no filtro de produção. */
(function(){
  function addOperationalStatuses(){
    const select=document.getElementById('productionStatus');
    if(!select)return;
    ['Arte-Final','Enviar para produção','Aguardando Liberação de Produção','Parcialmente Entregue'].forEach(status=>{
      if(select.querySelector(`option[value="${status}"]`))return;
      const option=document.createElement('option');option.value=status;option.textContent=status;
      select.insertBefore(option,select.options[1]||null);
    });
  }
  new MutationObserver(addOperationalStatuses).observe(document.documentElement,{childList:true,subtree:true});
  document.addEventListener('DOMContentLoaded',()=>setInterval(addOperationalStatuses,400));
})();
