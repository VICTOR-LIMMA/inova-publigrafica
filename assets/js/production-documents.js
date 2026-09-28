/* Produção dos pedidos criados na tela Orçamento / Pedido. */
(function(){
  const flow=['Arte-Final','Enviar para produção','Aguardando Liberação de Produção','Produção','Parcialmente Entregue','Disponível para Retirada','Entregue'];
  // Mantém no painel todas as etapas do pedido, inclusive os materiais retirados.
  const visible=new Set(flow);
  const text=value=>String(value||'');
  function addFilterOptions(){
    const select=document.getElementById('productionStatus');if(!select)return;
    flow.forEach(status=>{if(![...select.options].some(option=>option.value===status)){const option=new Option(status,status);select.add(option)}});
  }
  function showToast(message){const toast=document.getElementById('toast');document.getElementById('toastMsg').textContent=message;toast.classList.add('show');setTimeout(()=>toast.classList.remove('show'),2200)}
  function row(documento){
    const row=document.createElement('div');row.className='catalog-item production-document';
    const info=document.createElement('div');const title=document.createElement('strong');title.textContent='Pedido Nº '+text(documento.number).padStart(6,'0')+' · '+text(documento.status);const detail=document.createElement('small');detail.textContent=(documento.cliente?.nome||'Consumidor final')+' · '+(documento.items||[]).map(item=>item.desc).filter(Boolean).join(', ');info.append(title,detail);
    const actions=document.createElement('div');actions.className='catalog-actions';const view=document.createElement('button');view.className='mini-btn';view.type='button';view.textContent='Abrir pedido';view.dataset.openOrderDetail=documento.number;const select=document.createElement('select');select.className='mini-btn';select.dataset.productionStatus=documento.id;flow.forEach(status=>select.add(new Option(status,status,status===documento.status,status===documento.status)));const button=document.createElement('button');button.className='mini-btn';button.type='button';button.textContent='Atualizar';button.dataset.mainProductionId=documento.id;actions.append(view,select,button);row.append(info,actions);return row;
  }
  async function render(){
    const list=document.getElementById('productionList'),filter=document.getElementById('productionStatus');if(!list||!filter||list.querySelector('#mainProductionOrders'))return;addFilterOptions();
    const box=document.createElement('div');box.id='mainProductionOrders';box.className='main-production-orders';box.textContent='Carregando pedidos de produção...';list.append(box);
    try{const response=await fetch('/api/documentos');if(!response.ok)throw Error();const selected=filter.value;const docs=(await response.json()).filter(doc=>doc.tipo==='Pedido'&&visible.has(doc.status)&&(!selected||doc.status===selected)).sort((a,b)=>a.status==='Arte-Final'?-1:1);box.innerHTML='';const divider=document.createElement('div');divider.className='production-divider';divider.textContent='Pedidos de Orçamento / Pedido';box.append(divider);if(docs.length)docs.forEach(doc=>box.append(row(doc)));else{const empty=document.createElement('div');empty.className='history-empty';empty.textContent='Nenhum pedido para produção.';box.append(empty)}}catch(_){box.textContent='Não foi possível carregar os pedidos de produção.'}}
  async function update(button){
    const id=button.dataset.mainProductionId;const select=[...document.querySelectorAll('[data-production-status]')].find(input=>input.dataset.productionStatus===id);if(!select)return;button.disabled=true;
    try{const response=await fetch('/api/documentos');if(!response.ok)throw Error();const doc=(await response.json()).find(item=>item.id===id);if(!doc)throw Error();doc.status=select.value;const saved=await fetch('/api/documentos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(doc)});if(!saved.ok){let message='Não foi possível atualizar o status.';try{message=(await saved.json())?.error?.message||message}catch{}throw Error(message)}showToast('Status do pedido atualizado.');document.getElementById('mainProductionOrders')?.remove();render()}catch(error){button.disabled=false;showToast(error.message||'Não foi possível atualizar o status.')}
  }
  document.addEventListener('click',event=>{const detail=event.target.closest('[data-open-order-detail]');if(detail){event.preventDefault();event.stopImmediatePropagation();window.openOrderDetail?.(detail.dataset.openOrderDetail);return;}const button=event.target.closest('[data-main-production-id]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();update(button)},true);
  document.addEventListener('change',event=>{if(event.target.id==='productionStatus')setTimeout(()=>{document.getElementById('mainProductionOrders')?.remove();render()},180)});
  document.addEventListener('publigraf:documents-changed',()=>{document.getElementById('mainProductionOrders')?.remove();setTimeout(render,80)});
  new MutationObserver(()=>setTimeout(render,0)).observe(document.documentElement,{childList:true,subtree:true});
})();
