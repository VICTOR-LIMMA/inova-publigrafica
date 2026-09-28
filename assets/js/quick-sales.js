/* Vendas rápidas: lançamento de balcão sem criar pedido completo. */
(function(){
  const methods=['PIX','Dinheiro','Cartão de débito','Cartão de crédito','Transferência','Boleto','Outro'];
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const escape=value=>{const node=document.createElement('div');node.textContent=value||'';return node.innerHTML};
  const today=()=>{const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`};
  let currentUser=null;
  async function request(url, options={}){
    const response=await fetch(url,{headers:{'Content-Type':'application/json'},...options});
    if(!response.ok){let message='Não foi possível concluir a operação.';try{message=(await response.json())?.error?.message||message}catch{}throw Error(message)}
    return response.json();
  }
  function toast(message){
    if(window.showToast)return window.showToast(message);
    const target=document.getElementById('toastMsg');if(target){target.textContent=message;target.parentElement.classList.add('show')}
  }
  const methodsOptions=()=>methods.map(method=>`<option value="${method}">${method}</option>`).join('');
  async function renderList(host){
    host.innerHTML='<div class="loading-state">Carregando vendas rápidas...</div>';
    try{
      const sales=await request('/api/vendas-rapidas');
      host.innerHTML=sales.length?`<div class="quick-sales-list">${sales.map(sale=>`<article class="quick-sale-row${sale.cancelado_em?' quick-sale-cancelled':''}"><div class="quick-sale-main"><strong>${escape(sale.descricao)}</strong><small>${escape(String(sale.data_venda||'').split('-').reverse().join('/'))} · ${escape(sale.cliente_nome||'Cliente Balcão')} · ${escape(sale.vendedor)}${sale.cancelado_em?' · VENDA CANCELADA':''}</small></div><div class="quick-sale-values"><span>Valor pago <b>${money(sale.valor_pago)}</b></span>${!sale.cancelado_em&&Number(sale.saldo)>0?`<span>Restante antigo <b>${money(sale.saldo)}</b></span>`:''}</div><div class="quick-sale-actions">${!sale.cancelado_em&&Number(sale.saldo)>0?`<button class="mini-btn" data-receive-quick="${escape(sale.id)}">Receber</button>`:''}${!sale.cancelado_em?`<button class="mini-btn danger" data-cancel-quick="${escape(sale.id)}">Cancelar venda</button>`:''}</div></article>`).join('')}</div>`:'<div class="empty-state">Nenhuma venda rápida registrada.</div>';
    }catch(error){host.innerHTML=`<div class="empty-state">${escape(error.message)}</div>`}
  }
  function actionPanel(host, content){
    let panel=document.getElementById('quickSaleAction');
    if(!panel){panel=document.createElement('section');panel.id='quickSaleAction';panel.className='catalog-card';host.after(panel)}
    panel.innerHTML=content;
    return panel;
  }
  function showCancel(saleId, host){
    const panel=actionPanel(host,`<div class="catalog-head"><div><h2>Cancelar venda rápida</h2><p>O cancelamento mantém o histórico e exige autorização pontual de administrador.</p></div></div><form class="catalog-form" id="quickCancelForm"><div class="field"><label for="quickCancelLogin">Login do administrador</label><input id="quickCancelLogin" name="login" autocomplete="username" required></div><div class="field"><label for="quickCancelPassword">Senha do administrador</label><input id="quickCancelPassword" name="senha" type="password" autocomplete="current-password" required></div><div class="field full"><label for="quickCancelReason">Motivo do cancelamento</label><textarea id="quickCancelReason" name="motivo" required></textarea></div><div class="field full"><button class="btn btn-danger" type="submit">Confirmar cancelamento da venda</button></div></form>`);
    panel.querySelector('form').onsubmit=async event=>{event.preventDefault();const button=event.currentTarget.querySelector('button');button.disabled=true;try{await request(`/api/vendas-rapidas/${encodeURIComponent(saleId)}/cancelar`,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))});toast('Venda rápida cancelada.');panel.remove();await renderList(host)}catch(error){toast(error.message)}finally{button.disabled=false}};
  }
  async function showReceive(saleId, host){
    const sales=await request('/api/vendas-rapidas');const sale=sales.find(item=>item.id===saleId);if(!sale)return;
    const panel=actionPanel(host,`<div class="catalog-head"><div><h2>Receber valor restante</h2><p>Saldo atual: <strong>${money(sale.saldo)}</strong></p></div></div><form class="catalog-form" id="quickReceiveForm"><div class="field"><label for="quickReceiveValue">Valor recebido</label><input id="quickReceiveValue" name="valor" type="number" min="0.01" max="${sale.saldo}" step="0.01" value="${sale.saldo}" required></div><div class="field"><label for="quickReceiveMethod">Forma de pagamento</label><select id="quickReceiveMethod" name="forma_pagamento" required>${methodsOptions()}</select></div><div class="field full"><button class="btn btn-primary" type="submit">Registrar pagamento</button></div></form>`);
    panel.querySelector('form').onsubmit=async event=>{event.preventDefault();try{await request(`/api/vendas-rapidas/${encodeURIComponent(saleId)}/pagamentos`,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.target)))});toast('Pagamento registrado.');panel.remove();await renderList(host)}catch(error){toast(error.message)}};
  }
  function chooseClient(){
    let dialog=document.getElementById('quickClientDialog');
    if(!dialog){
      dialog=document.createElement('dialog');
      dialog.id='quickClientDialog';
      dialog.className='quick-client-dialog';
      dialog.innerHTML='<h2>Cliente da venda</h2><p>Escolha como identificar esta venda rápida.</p><form><div class="quick-client-options"><label><input type="radio" name="client_choice" value="balcao" checked> Cliente Balcão</label><label><input type="radio" name="client_choice" value="nome"> Informar nome do cliente</label></div><label class="quick-client-name" hidden>Nome do cliente<input name="cliente_nome" maxlength="120" autocomplete="name"></label><div class="quick-client-actions"><button type="button" class="btn" data-cancel>Cancelar</button><button type="submit" class="btn btn-primary">Confirmar venda</button></div></form>';
      document.body.append(dialog);
    }
    const form=dialog.querySelector('form');
    const nameField=form.querySelector('.quick-client-name');
    const nameInput=form.elements.namedItem('cliente_nome');
    form.reset();nameField.hidden=true;nameInput.required=false;
    return new Promise(resolve=>{
      let settled=false;
      const finish=value=>{if(settled)return;settled=true;dialog.close();resolve(value)};
      form.onchange=()=>{
        const named=form.elements.namedItem('client_choice').value==='nome';
        nameField.hidden=!named;nameInput.required=named;
        if(named)nameInput.focus();
      };
      form.onsubmit=event=>{
        event.preventDefault();
        const name=form.elements.namedItem('client_choice').value==='nome' ? nameInput.value.trim() : 'Cliente Balcão';
        if(!name){nameInput.focus();return;}
        finish(name);
      };
      form.querySelector('[data-cancel]').onclick=()=>finish(null);
      dialog.oncancel=event=>{event.preventDefault();finish(null)};
      dialog.onclose=()=>{if(!settled){settled=true;resolve(null)}};
      dialog.showModal();
    });
  }
  window.showQuickSales=async function(){
    const documentView=document.getElementById('documentView'),catalogView=document.getElementById('catalogView');
    documentView.hidden=true;catalogView.hidden=false;document.querySelector('.topbar').hidden=true;
    let attendants=[];
    try{[currentUser,attendants]=await Promise.all([request('/api/auth/me'),request('/api/atendentes')])}
    catch(error){catalogView.innerHTML=`<section class="catalog-card">${escape(error.message)}</section>`;return}
    const sellerOptions=attendants.map(person=>`<option value="${escape(person.id)}">${escape(person.nome)}</option>`).join('');
    catalogView.innerHTML=`<section class="catalog-card"><div class="catalog-head"><div><h2>Nova venda rápida</h2><p>Registre uma venda já paga, sem criar pedido ou documento para o cliente.</p></div></div><form class="catalog-form" id="quickSaleForm"><div class="field full"><label for="quickDescription">Produto ou descrição</label><input class="form-control" id="quickDescription" name="descricao" required placeholder="Ex.: 10 cópias coloridas"></div><input type="hidden" name="loja" value="Loja G1"><div class="field"><label for="quickSeller">Vendedor</label><select class="form-control" id="quickSeller" name="vendedor_id" required>${sellerOptions}</select></div><div class="field"><label for="quickPaid">Valor pago</label><input class="form-control" id="quickPaid" name="valor_pago" type="number" min="0.01" step="0.01" required></div><div class="field"><label for="quickMethod">Forma de pagamento</label><select class="form-control" id="quickMethod" name="forma_pagamento" required>${methodsOptions()}</select></div><div class="field"><label for="quickDate">Data da venda</label><input class="form-control" id="quickDate" name="data_venda" type="date" value="${today()}" required></div><div class="field full"><button class="btn btn-primary" type="submit">Registrar venda rápida</button></div></form></section><section class="catalog-card"><div class="catalog-head"><div><h2>Vendas rápidas registradas</h2><p>Esses lançamentos também aparecem separados no dashboard.</p></div></div><div id="quickSalesList"></div></section>`;
    const form=document.getElementById('quickSaleForm'),list=document.getElementById('quickSalesList');
    const firstDescription=document.getElementById('quickDescription');
    const descriptionField=firstDescription.closest('.field');
    const addItemButton=document.createElement('button');
    addItemButton.type='button';addItemButton.className='mini-btn quick-sale-add-item';addItemButton.textContent='+ Adicionar outro item';
    descriptionField.append(addItemButton);
    function addExtraItem(){
      const field=document.createElement('div');field.className='field full quick-sale-extra-item';
      const label=document.createElement('label');label.textContent='Item adicional';
      const input=document.createElement('input');input.type='text';input.className='form-control';input.dataset.quickSaleExtra='true';input.placeholder='Ex.: Plastificação A4';
      const remove=document.createElement('button');remove.type='button';remove.className='mini-btn danger quick-sale-remove-item';remove.textContent='Remover item';remove.onclick=()=>field.remove();
      field.append(label,input,remove);
      descriptionField.parentElement.insertBefore(field,descriptionField.nextElementSibling);
      input.focus();
    }
    addItemButton.onclick=addExtraItem;
    const sellerField=form.elements.namedItem('vendedor_id');
    if(attendants.some(person=>person.id===currentUser.id))sellerField.value=currentUser.id;
    if(currentUser.perfil==='vendedor')sellerField.disabled=true;
    if(!attendants.length)form.querySelector('button[type="submit"]').disabled=true;
    form.onsubmit=async event=>{
      event.preventDefault();
      const button=form.querySelector('button[type="submit"]');button.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(form));
        data.vendedor_id=sellerField.value;
        if(!data.vendedor_id)throw Error('Cadastre um usuário de Atendimento antes de registrar a venda.');
        const descriptions=[...form.querySelectorAll('#quickDescription,[data-quick-sale-extra]')].map(input=>input.value.trim()).filter(Boolean);
        if(!descriptions.length)throw Error('Informe ao menos um item.');
        const client=await chooseClient();
        if(client===null)return;
        data.cliente_nome=client;
        data.descricao=descriptions.join(' • ');
        data.valor_vendido=data.valor_pago;
        await request('/api/vendas-rapidas',{method:'POST',body:JSON.stringify(data)});
        toast('Venda rápida registrada.');form.reset();
        form.querySelectorAll('.quick-sale-extra-item').forEach(field=>field.remove());
        form.elements.namedItem('data_venda').value=today();
        if(attendants.some(person=>person.id===currentUser.id))sellerField.value=currentUser.id;
        await renderList(list);
      }catch(error){toast(error.message)}finally{button.disabled=!attendants.length}
    };
    list.onclick=event=>{const receive=event.target.closest('[data-receive-quick]'),cancel=event.target.closest('[data-cancel-quick]');if(receive)showReceive(receive.dataset.receiveQuick,list);if(cancel)showCancel(cancel.dataset.cancelQuick,list)};
    await renderList(list);
  };
})();
