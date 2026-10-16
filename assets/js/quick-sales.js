/* Vendas rápidas: lançamento de balcão sem criar pedido completo. */
(function(){
  const methods=['PIX','Dinheiro','Cartão de débito','Cartão de crédito','Transferência','Boleto','Link de pagamento','Outro'];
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
  const methodsOptions=()=>`<option value="">Selecione a forma de pagamento</option>`+methods.map(method=>`<option value="${method}">${method}</option>`).join('');
  async function renderList(host){
    host.innerHTML='<div class="loading-state">Carregando vendas rápidas...</div>';
    try{
      const sales=(await request('/api/vendas-rapidas')).filter(sale=>!sale.cancelado_em);
      host.innerHTML=sales.length?`<div class="quick-sales-list">${sales.map(sale=>`<article class="quick-sale-row${sale.cancelado_em?' quick-sale-cancelled':''}"><div class="quick-sale-main"><strong>${escape(sale.descricao)}</strong><small>${escape(String(sale.data_venda||'').split('-').reverse().join('/'))} · ${escape(sale.cliente_nome||'Cliente Balcão')} · ${escape(sale.vendedor)}${sale.cancelado_em?' · VENDA CANCELADA':''}</small></div><div class="quick-sale-values"><span>Valor da venda <b>${money(sale.valor_vendido)}</b></span>${Number(sale.saldo)>0?`<span>Pago <b>${money(sale.valor_pago)}</b></span><span>Pendente <b>${money(sale.saldo)}</b></span>`:''}</div><div class="quick-sale-actions"><button class="mini-btn" data-payments-quick="${escape(sale.id)}">Pagamentos</button>${!sale.cancelado_em&&Number(sale.saldo)>0?`<button class="mini-btn" data-receive-quick="${escape(sale.id)}">Receber</button>`:''}${!sale.cancelado_em?`<button class="mini-btn danger" data-cancel-quick="${escape(sale.id)}">Cancelar venda</button>`:''}</div></article>`).join('')}</div>`:'<div class="empty-state">Nenhuma venda rápida registrada.</div>';
    }catch(error){host.innerHTML=`<div class="empty-state">${escape(error.message)}</div>`}
  }
  function actionPanel(host, content){
    let panel=document.getElementById('quickSaleAction');
    if(!panel){panel=document.createElement('section');panel.id='quickSaleAction';panel.className='catalog-card';host.after(panel)}
    panel.innerHTML=content;
    return panel;
  }
  async function showPayments(saleId, host){
    try{
      const payments=await request(`/api/vendas-rapidas/${encodeURIComponent(saleId)}/pagamentos`);
      const rows=payments.length?payments.map(payment=>{
        const day=String(payment.data_pagamento||'').split('-').reverse().join('/');
        return `<div class="payment-item"><span>${escape(payment.forma_pagamento)} · ${escape(day)}${payment.cancelado_em?' · cancelado':''}</span><strong>${money(payment.valor)}</strong></div>`;
      }).join(''):'<p>Nenhum pagamento registrado.</p>';
      actionPanel(host,`<h2>Pagamentos da venda rápida</h2><div class="payment-list">${rows}</div>`).scrollIntoView({block:'nearest'});
    }catch(error){toast(error.message)}
  }
  function showCancel(saleId){
    let dialog=document.getElementById('quickCancelDialog');
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='quickCancelDialog';dialog.className='quick-client-dialog';
      dialog.innerHTML=`<h2>Cancelar venda rápida</h2><p>Esta venda sairá dos totais e do financeiro. Informe as credenciais de um administrador para confirmar.</p><form class="catalog-form" id="quickCancelForm"><div class="field full"><label for="quickCancelLogin">Login do administrador</label><input class="form-control" id="quickCancelLogin" name="login" autocomplete="username" required></div><div class="field full"><label for="quickCancelPassword">Senha do administrador</label><input class="form-control" id="quickCancelPassword" name="senha" type="password" autocomplete="current-password" required></div><div class="field full"><label for="quickCancelReason">Motivo do cancelamento</label><textarea class="form-control" id="quickCancelReason" name="motivo" required></textarea></div><p class="quick-client-error field full" role="alert" hidden></p><div class="field full quick-client-actions"><button type="button" class="btn" data-dismiss>Voltar</button><button class="btn btn-danger" type="submit">Confirmar cancelamento</button></div></form>`;
      document.body.append(dialog);
    }
    const form=dialog.querySelector('form'),feedback=dialog.querySelector('.quick-client-error');
    form.reset();feedback.hidden=true;form.querySelector('[type="submit"]').disabled=false;
    return new Promise(resolve=>{
      let finished=false;
      const finish=cancelled=>{if(finished)return;finished=true;dialog.close();resolve(cancelled)};
      form.querySelector('[data-dismiss]').onclick=()=>finish(false);
      dialog.oncancel=event=>{event.preventDefault();finish(false)};
      dialog.onclose=()=>{if(!finished){finished=true;resolve(false)}};
      form.onsubmit=async event=>{
        event.preventDefault();const button=form.querySelector('[type="submit"]');button.disabled=true;
        try{
          await request(`/api/vendas-rapidas/${encodeURIComponent(saleId)}/cancelar`,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
          toast('Venda rápida cancelada.');finish(true);
        }catch(error){feedback.textContent=error.message;feedback.hidden=false}
        finally{button.disabled=false}
      };
      dialog.showModal();form.querySelector('[name="login"]').focus();
    });
  }
  window.confirmQuickSaleCancellation=showCancel;
  window.openQuickSalePayments=async function(saleId){
    window.publigrafRouter?.record('vendas-rapidas');
    await window.showQuickSales();
    const host=document.getElementById('quickSalesList');
    if(host) await showPayments(saleId,host);
  };
  async function showReceive(saleId, host){
    const sales=await request('/api/vendas-rapidas');const sale=sales.find(item=>item.id===saleId);if(!sale)return;
    const panel=actionPanel(host,`<div class="catalog-head"><div><h2>Receber valor restante</h2><p>Saldo atual: <strong>${money(sale.saldo)}</strong></p></div></div><form class="catalog-form" id="quickReceiveForm"><div class="field"><label for="quickReceiveValue">Valor recebido</label><input id="quickReceiveValue" name="valor" type="number" min="0.01" max="${sale.saldo}" step="0.01" value="${sale.saldo}" required></div><div class="field"><label for="quickReceiveMethod">Forma de pagamento</label><select id="quickReceiveMethod" name="forma_pagamento" required>${methodsOptions()}</select></div><div class="field full"><button class="btn btn-primary" type="submit">Registrar pagamento</button></div></form>`);
    panel.querySelector('form').onsubmit=async event=>{event.preventDefault();try{await request(`/api/vendas-rapidas/${encodeURIComponent(saleId)}/pagamentos`,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.target)))});toast('Pagamento registrado.');panel.remove();await renderList(host)}catch(error){toast(error.message)}};
  }
  function chooseClient(previous){
    let dialog=document.getElementById('quickClientDialog');
    if(!dialog){
      dialog=document.createElement('dialog');
      dialog.id='quickClientDialog';
      dialog.className='quick-client-dialog';
      dialog.innerHTML=`<h2>Cliente da venda</h2><p>Cliente Balcão fica selecionado por padrão.</p>
        <form><div class="quick-client-options">
          <label><input type="radio" name="client_choice" value="balcao" checked> Cliente Balcão</label>
          <label><input type="radio" name="client_choice" value="cadastrado"> Escolher cliente cadastrado</label>
          <label><input type="radio" name="client_choice" value="novo"> Cadastrar novo cliente</label>
        </div>
        <div class="quick-client-panel" data-client-registered hidden>
          <label class="quick-client-name" for="quickClientSearch">Buscar cliente</label>
          <input id="quickClientSearch" type="search" placeholder="Digite o nome ou telefone" autocomplete="off">
          <label class="quick-client-name" for="quickClientResults">Clientes encontrados</label>
          <select id="quickClientResults" size="6" aria-label="Clientes cadastrados"></select>
          <small id="quickClientSearchHint" aria-live="polite"></small>
        </div>
        <div class="quick-client-panel" data-client-new hidden>
          <label class="quick-client-name">Nome do cliente<input name="nome" maxlength="120" autocomplete="name"></label>
          <label class="quick-client-name">Tipo<select name="tipo"><option value="fisica">Pessoa física</option><option value="juridica">Pessoa jurídica</option></select></label>
          <label class="quick-client-name">Telefone (opcional)<input name="telefone" type="tel" autocomplete="tel"></label>
        </div>
        <p class="quick-client-error" role="alert" hidden></p>
        <div class="quick-client-actions"><button type="button" class="btn" data-cancel>Cancelar</button><button type="submit" class="btn btn-primary">Selecionar cliente</button></div></form>`;
      document.body.append(dialog);
    }
    const form=dialog.querySelector('form');
    const search=dialog.querySelector('#quickClientSearch');
    const results=dialog.querySelector('#quickClientResults');
    const hint=dialog.querySelector('#quickClientSearchHint');
    const errorBox=dialog.querySelector('.quick-client-error');
    const confirm=form.querySelector('[type="submit"]');
    let clients=[],requestId=0,timer;
    form.reset();errorBox.hidden=true;confirm.disabled=false;
    search.value=previous?.id ? previous.nome : '';
    form.querySelector(`input[value="${previous?.id?'cadastrado':'balcao'}"]`).checked=true;
    const error=message=>{errorBox.textContent=message;errorBox.hidden=false};
    const searchClients=async()=>{
      const id=++requestId;
      hint.textContent='Buscando clientes...';
      try{
        const page=await request('/api/clientes?por_pagina=100&somente_ativos=1&busca='+encodeURIComponent(search.value.trim()));
        if(id!==requestId||!dialog.open)return;
        clients=page.dados.filter(client=>client.ativo);
        results.innerHTML=clients.map(client=>`<option value="${escape(client.id)}">${escape(client.nome)}${client.telefone?' · '+escape(client.telefone):''}</option>`).join('');
        results.value=clients.some(client=>client.id===previous?.id)?previous.id:'';
        if(!results.value)results.selectedIndex=-1;
        hint.textContent=clients.length ? page.total>100?'Digite o nome para localizar mais clientes.':'Selecione um cliente da lista.' : 'Nenhum cliente ativo encontrado.';
      }catch(err){if(id===requestId&&dialog.open){clients=[];results.replaceChildren();hint.textContent=err.message}}
    };
    const showMode=()=>{
      const mode=form.elements.namedItem('client_choice').value;
      dialog.querySelector('[data-client-registered]').hidden=mode!=='cadastrado';
      dialog.querySelector('[data-client-new]').hidden=mode!=='novo';
      form.elements.namedItem('nome').required=mode==='novo';
      errorBox.hidden=true;
      if(mode==='cadastrado')searchClients();else requestId++;
    };
    return new Promise(resolve=>{
      let settled=false;
      const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);requestId++;dialog.close();resolve(value)};
      form.onchange=event=>{if(event.target.name==='client_choice')showMode()};
      search.oninput=()=>{clearTimeout(timer);timer=setTimeout(searchClients,250)};
      form.onsubmit=async event=>{
        event.preventDefault();
        const mode=form.elements.namedItem('client_choice').value;
        if(mode==='balcao'){finish({id:null,nome:'Cliente Balcão'});return}
        if(mode==='cadastrado'){
          const found=clients.find(client=>client.id===results.value);
          if(!found){error('Selecione um cliente cadastrado da lista.');return}
          finish({id:found.id,nome:found.nome});return;
        }
        const name=form.elements.namedItem('nome').value.trim();
        if(!name){error('Informe o nome do novo cliente.');return}
        confirm.disabled=true;
        try{
          const created=await request('/api/clientes',{method:'POST',body:JSON.stringify({
            nome:name,tipo:form.elements.namedItem('tipo').value,
            telefone:form.elements.namedItem('telefone').value.trim(),
          })});
          finish({id:created.id,nome:created.nome});
        }catch(err){if(!settled)error(err.message)}
        finally{confirm.disabled=false}
      };
      form.querySelector('[data-cancel]').onclick=()=>finish(null);
      dialog.oncancel=event=>{event.preventDefault();finish(null)};
      dialog.onclose=()=>{if(!settled){settled=true;clearTimeout(timer);requestId++;resolve(null)}};
      dialog.showModal();
      showMode();
    });
  }
  window.showQuickSales=async function(){
    const documentView=document.getElementById('documentView'),catalogView=document.getElementById('catalogView');
    documentView.hidden=true;catalogView.hidden=false;document.querySelector('.topbar').hidden=true;
    try{currentUser=await request('/api/auth/me')}
    catch(error){catalogView.innerHTML=`<section class="catalog-card">${escape(error.message)}</section>`;return}
    catalogView.innerHTML=`<section class="catalog-card">
      <div class="catalog-head"><div><h2>Nova venda rápida</h2><p>Registre o valor pago integralmente na venda.</p></div></div>
      <form class="catalog-form" id="quickSaleForm">
        <div class="field full"><label for="quickDescription">Produto ou descrição</label><input class="form-control" id="quickDescription" name="descricao" required placeholder="Ex.: 10 cópias coloridas"></div>
        <input type="hidden" name="loja" value="Loja G1">
        <div class="field"><label for="quickSeller">Atendimento</label><input class="form-control" id="quickSeller" readonly></div>
        <div class="field"><label for="quickClientTrigger">Cliente</label><button class="quick-sale-selector" type="button" id="quickClientTrigger" aria-haspopup="dialog">Cliente Balcão</button></div>
        <div class="field"><label for="quickTotal">Valor da venda</label><input class="form-control" id="quickTotal" name="valor_vendido" type="number" min="0.01" step="0.01" required></div>
        <div class="field"><label for="quickMethod">Forma de pagamento</label><select class="form-control" id="quickMethod" name="forma_pagamento" required>${methodsOptions()}</select><small>Selecione como o cliente pagou a venda.</small></div>
        <div class="field"><label for="quickDate">Data da venda</label><input class="form-control" id="quickDate" name="data_venda" type="date" value="${today()}" required></div>
        <div class="field full"><button class="btn btn-primary" type="submit">Registrar venda rápida</button></div>
      </form>
    </section><section class="catalog-card"><div class="catalog-head"><div><h2>Vendas rápidas registradas</h2><p>Esses lançamentos também aparecem separados no dashboard.</p></div></div><div id="quickSalesList"></div></section>`;
    const form=document.getElementById('quickSaleForm'),list=document.getElementById('quickSalesList');
    document.getElementById('quickSeller').value=currentUser.nome;
    const methodInput=form.elements.namedItem('forma_pagamento');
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
    const clientTrigger=document.getElementById('quickClientTrigger');
    let selectedClient={id:null,nome:'Cliente Balcão'};
    const showSelections=()=>{
      clientTrigger.textContent=selectedClient.nome;
    };
    showSelections();
    clientTrigger.onclick=async()=>{
      const choice=await chooseClient(selectedClient);
      if(choice){selectedClient=choice;showSelections()}
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      const button=form.querySelector('button[type="submit"]');button.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(form));
        const descriptions=[...form.querySelectorAll('#quickDescription,[data-quick-sale-extra]')].map(input=>input.value.trim()).filter(Boolean);
        if(!descriptions.length)throw Error('Informe ao menos um item.');
        if(!Number.isFinite(Number(data.valor_vendido))||Number(data.valor_vendido)<=0)throw Error('Informe um valor maior que zero.');
        if(!data.forma_pagamento){methodInput.reportValidity();return}
        data.cliente_id=selectedClient.id;
        data.cliente_nome=selectedClient.nome;
        data.descricao=descriptions.join(' • ');
        await request('/api/vendas-rapidas',{method:'POST',body:JSON.stringify(data)});
        toast('Venda rápida registrada.');form.reset();
        form.querySelectorAll('.quick-sale-extra-item').forEach(field=>field.remove());
        form.elements.namedItem('data_venda').value=today();
        selectedClient={id:null,nome:'Cliente Balcão'};
        showSelections();
        await renderList(list);
      }catch(error){toast(error.message)}finally{button.disabled=false}
    };
    list.onclick=event=>{const receive=event.target.closest('[data-receive-quick]'),cancel=event.target.closest('[data-cancel-quick]'),payments=event.target.closest('[data-payments-quick]');if(receive)showReceive(receive.dataset.receiveQuick,list);if(cancel)showCancel(cancel.dataset.cancelQuick).then(done=>{if(done)renderList(list)});if(payments)showPayments(payments.dataset.paymentsQuick,list)};
    await renderList(list);
  };
})();

