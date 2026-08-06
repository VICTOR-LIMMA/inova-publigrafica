/* Mantém somente a última seção visual escolhida após atualizar a página. */
(function(){
  const key='publigraf_pagina_ativa';
  const allowed=new Set(['dashboard','orcamento','pedido','vendas-rapidas','producao','agenda','clientes','produtos','categorias','documentos-antigos']);
  let restored=false;
  document.addEventListener('click',event=>{const tab=event.target.closest('.tab[data-tab],.sidebar-nav [data-tab]');if(tab&&allowed.has(tab.dataset.tab))localStorage.setItem(key,tab.dataset.tab)},true);
  function restore(){
    if(restored||document.body.classList.contains('auth-pending'))return;
    restored=true;const page=localStorage.getItem(key);
    if(page&&page!=='orcamento'&&allowed.has(page))(document.querySelector(`.sidebar-nav [data-tab="${page}"]`)||document.querySelector(`.tab[data-tab="${page}"]`))?.click();
  }
  new MutationObserver(restore).observe(document.body,{attributes:true,attributeFilter:['class']});
  document.addEventListener('DOMContentLoaded',()=>{restore();setTimeout(restore,500);setTimeout(restore,1200)});
})();
