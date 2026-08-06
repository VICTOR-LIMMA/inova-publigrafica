/* Identificação rápida de origem, usuário criador e vendedor nos pedidos. */
(function(){
  let documentsByNumber=new Map(),loaded=false;
  const clean=value=>String(value||'').replace(/^0+/,'')||'0';
  async function load(){
    try{const me=await fetch('/api/auth/me');if(me.ok){const user=await me.json();window.publigrafCurrentUser={id:user.id,nome:user.nome,login:user.login}}const response=await fetch('/api/documentos');if(!response.ok)return;documentsByNumber=new Map((await response.json()).map(doc=>[clean(doc.number),doc]));loaded=true;decorate()}catch(_){}
  }
  function numberFrom(node){const value=node.dataset.num||node.textContent||'';const match=value.match(/#?0*(\d+)/);return match?clean(match[1]):''}
  function label(doc){const parts=[];if(doc.criadoPor?.nome)parts.push('Usuário: '+doc.criadoPor.nome);if(doc.cliente?.vendedor)parts.push('Vendedor: '+doc.cliente.vendedor);return parts.join(' · ')}
  function decorate(){
    if(!loaded)return;
    document.querySelectorAll('.history-item,.production-document,.dashboard-history-row').forEach(row=>{if(row.querySelector('.order-control-info'))return;const doc=documentsByNumber.get(numberFrom(row));if(!doc||doc.tipo!=='Pedido')return;const value=label(doc);if(!value)return;const info=document.createElement('small');info.className='order-control-info';info.textContent=value;const target=row.querySelector('.hist-main')||row.querySelector('div')||row;target.append(info)})
  }
  new MutationObserver(decorate).observe(document.documentElement,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',()=>{load();setInterval(load,30000)});
})();
