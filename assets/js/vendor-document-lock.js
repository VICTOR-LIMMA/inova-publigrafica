/* Mantém o tipo do documento salvo fixo, permitindo editar seus dados e itens. */
(function(){
  let vendor=false;
  function setLocked(){
    const view=document.getElementById('documentView');if(!view||!vendor)return;
    const locked=view.dataset.editing==='true';view.classList.toggle('vendor-locked',locked);
    const type=document.getElementById('fTipo');if(type)type.disabled=locked;
    document.getElementById('vendorEditNotice')?.remove();
  }
  async function initialize(){try{const response=await fetch('/api/auth/me');if(!response.ok)return;vendor=(await response.json()).perfil==='vendedor';setLocked()}catch(_){}}
  document.addEventListener('DOMContentLoaded',initialize);new MutationObserver(setLocked).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['data-editing']});
})();
