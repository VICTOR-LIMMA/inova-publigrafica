/* Limita a edição de pedidos já lançados para usuários vendedores. */
(function(){
  let vendor=false;
  const selectors=['#fTipo','#fData','#fLoja','#cNome','#cTelefone','#cVendedor','#cDoc','#descReais','#descPerc','#fValidade','#fFormaPagamento','#itemsBody input','#addItemBtn','.row-del'];
  function setLocked(){
    const view=document.getElementById('documentView');if(!view||!vendor)return;
    const locked=view.dataset.editing==='true';view.classList.toggle('vendor-locked',locked);
    document.querySelectorAll(selectors.join(',')).forEach(element=>{if(element.matches('input,textarea'))element.readOnly=locked;else element.disabled=locked});
    document.getElementById('vendorEditNotice')?.remove();
  }
  async function initialize(){try{const response=await fetch('/api/auth/me');if(!response.ok)return;vendor=(await response.json()).perfil==='vendedor';setLocked()}catch(_){}}
  document.addEventListener('DOMContentLoaded',initialize);new MutationObserver(setLocked).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['data-editing']});
})();
