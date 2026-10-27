/* Vendas rápidas: lançamento de balcão sem criar pedido completo. */
(function(){
  const methods=['PIX','Dinheiro','Cartão de débito','Cartão de crédito','Transferência','Boleto','Link de pagamento','Outro'];
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const escape=value=>{const node=document.createElement('div');node.textContent=value||'';return node.innerHTML};
  const today=()=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const part=key=>parts.find(item=>item.type===key).value;return `${part('year')}-${part('month')}-${part('day')}`};
  let currentUser=null;
  let cachedProducts=null,productsLoading=null,quickController=null;
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/2[ªº]/g,'segunda').replace(/\b2(?:a|o)?\b/g,'segunda')
    .replace(/\bseg\b/g,'segunda').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
  const usable=product=>!!product?.ativo&&String(product.nome||'').trim()&&product.unidade_venda==='unidade';
  const cents=value=>Math.round(Number(value)*100);
  function distance(a,b){
    if(Math.abs(a.length-b.length)>2)return 3;
    let previous=Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));previous=row}
    return previous[b.length];
  }
  function score(query,product){
    const tokens=normalize(query).split(' ').filter(Boolean),name=normalize(product.nome),other=normalize([product.descricao,product.categoria_nome].join(' '));
    if(!tokens.length)return 1;
    const nameWords=name.split(' '),otherWords=other.split(' ');
    let score=0;
    for(const term of tokens){
      const exact=nameWords.includes(term),prefix=nameWords.some(word=>word.startsWith(term)),partial=name.includes(term);
      const close=nameWords.some(word=>term.length>=4&&distance(term,word)<=(term.length>=5?2:1));
      if(exact)score+=12;else if(prefix)score+=9;else if(partial)score+=7;else if(close)score+=5;
      else if(otherWords.includes(term))score+=4;else if(otherWords.some(word=>word.startsWith(term)))score+=3;
      else return 0;
    }
    return score+(name===normalize(query)?20:0);
  }
  function searchProducts(products,query){return products.filter(usable).map(product=>({product,rank:score(query,product)}))
    .filter(item=>item.rank>0).sort((a,b)=>b.rank-a.rank||a.product.nome.localeCompare(b.product.nome,'pt-BR')).map(item=>item.product)}
  async function loadProducts(force=false){
    if(force)cachedProducts=null;
    if(cachedProducts)return cachedProducts;
    if(productsLoading)return productsLoading;
    productsLoading=(async()=>{let products=[],page=1,pages=1;do{const result=await request(`/api/produtos?pagina=${page}&por_pagina=100`);products.push(...result.dados);pages=Number(result.total_paginas)||1;page++}while(page<=pages);cachedProducts=products.filter(usable);return cachedProducts})();
    try{return await productsLoading}finally{productsLoading=null}
  }
  document.addEventListener('publigraf:products-changed',()=>{cachedProducts=null;if(document.getElementById('quickSaleForm'))document.dispatchEvent(new Event('quick-pos-reload'))});
  window.quickSaleCatalog={normalize,searchProducts,usable,cents};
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
      const sales=await request('/api/vendas-rapidas');
      host.innerHTML=sales.length?`<div class="quick-sales-list">${sales.map(sale=>`<article class="quick-sale-row${sale.cancelado_em?' quick-sale-cancelled':''}"><div class="quick-sale-main"><strong>${escape(sale.descricao)}</strong><small>${escape(String(sale.data_venda||'').split('-').reverse().join('/'))} · ${escape(sale.cliente_nome||'Cliente Balcão')} · ${escape(sale.vendedor)}${sale.cancelado_em?' · VENDA CANCELADA':''}</small></div><div class="quick-sale-values"><span>Valor da venda <b>${money(sale.valor_vendido)}</b></span>${Number(sale.saldo)>0?`<span>Pago <b>${money(sale.valor_pago)}</b></span><span>Pendente <b>${money(sale.saldo)}</b></span>`:''}</div><div class="quick-sale-actions">${sale.cancelado_em?'':`<button class="mini-btn" data-payments-quick="${escape(sale.id)}">Pagamentos</button>`}${!sale.cancelado_em&&Number(sale.saldo)>0?`<button class="mini-btn" data-receive-quick="${escape(sale.id)}">Receber</button>`:''}${!sale.cancelado_em?`<button class="mini-btn danger" data-cancel-quick="${escape(sale.id)}">Cancelar venda</button>`:''}</div></article>`).join('')}</div>`:'<div class="empty-state">Nenhuma venda rápida registrada.</div>';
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
    const dialog=document.getElementById('quickHistoryDialog'),host=document.getElementById('quickSalesList');
    if(dialog&&!dialog.open)dialog.showModal();
    if(host)await showPayments(saleId,host);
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
    quickController?.abort();quickController=new AbortController();
    const documentView=document.getElementById('documentView'),catalogView=document.getElementById('catalogView');
    documentView.hidden=true;catalogView.hidden=false;document.querySelector('.topbar').hidden=true;
    try{currentUser=await request('/api/auth/me')}
    catch(error){catalogView.innerHTML=`<section class="catalog-card">${escape(error.message)}</section>`;return}
    catalogView.innerHTML=`<div class="quick-pos">
      <header class="quick-pos-head"><div><h2>Venda rápida</h2><p>Produtos de balcão, pagos no ato.</p></div><button type="button" class="mini-btn" id="quickHistoryTrigger">Histórico</button></header>
      <form id="quickSaleForm">
        <div class="quick-pos-meta">
          <div class="field"><label for="quickClientTrigger">Cliente</label><button class="quick-sale-selector" type="button" id="quickClientTrigger" aria-haspopup="dialog">Cliente Balcão</button></div>
          <div class="field"><label for="quickSeller">Atendimento</label><input class="form-control" id="quickSeller" readonly></div>
          <div class="field"><label for="quickDate">Data</label><input class="form-control" id="quickDate" name="data_venda" type="date" value="${today()}" required></div>
        </div>
        <div class="quick-pos-layout">
          <section class="catalog-card quick-pos-cart"><h3>Produtos</h3>
            <div class="quick-search-box"><label for="quickSearch">Pesquisar produto cadastrado</label><input class="form-control" id="quickSearch" type="search" placeholder="Digite o nome do produto" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="quickSuggestions" aria-expanded="false">
              <div id="quickSuggestions" role="listbox" hidden></div></div>
            <p id="quickCatalogHint" role="status">Carregando produtos...</p>
            <div class="quick-cart-head" aria-hidden="true"><span>Produto</span><span>Quantidade</span><span>Valor unitário</span><span>Subtotal</span><span></span></div>
            <div id="quickCart" aria-live="polite"><p class="quick-cart-empty">Pesquise e selecione um produto para começar.</p></div>
          </section>
          <section class="catalog-card quick-pos-checkout"><h3>Resumo da venda</h3><p id="quickItemsCount">Nenhum produto selecionado</p>
            <div class="quick-pos-total"><span>Total da venda</span><strong id="quickTotal">R$ 0,00</strong></div>
            <label for="quickMethod">Forma de pagamento</label><select class="form-control" id="quickMethod" name="forma_pagamento" required>${methodsOptions()}</select>
            <input type="hidden" name="loja" value="Loja G1">
            <button class="btn btn-primary" type="submit" id="quickFinish">Finalizar venda</button>
            <p id="quickSaleFeedback" role="alert" hidden></p>
          </section>
        </div>
      </form>
    </div>`;
    let history=document.getElementById('quickHistoryDialog');
    if(!history){history=document.createElement('dialog');history.id='quickHistoryDialog';history.className='quick-history-dialog';document.body.append(history)}
    history.innerHTML=`<div class="quick-history-head"><h2>Histórico de vendas rápidas</h2><button type="button" class="mini-btn" data-quick-close aria-label="Fechar histórico">Fechar</button></div><div id="quickSalesList"></div>`;
    const form=document.getElementById('quickSaleForm'),list=history.querySelector('#quickSalesList');
    document.getElementById('quickSeller').value=currentUser.nome;
    history.querySelector('[data-quick-close]').onclick=()=>history.close();
    document.getElementById('quickHistoryTrigger').onclick=async()=>{await renderList(list);history.showModal()};
    const search=document.getElementById('quickSearch'),suggestions=document.getElementById('quickSuggestions'),hint=document.getElementById('quickCatalogHint'),cartHost=document.getElementById('quickCart');
    const cart=new Map();let catalog=[],matches=[],selected=-1,busy=false;
    function totalCents(){return [...cart.values()].reduce((sum,item)=>sum+item.quantity*cents(item.product.preco_padrao),0)}
    function renderCart(){
      cartHost.innerHTML=cart.size?[...cart.values()].map(({product,quantity})=>`<div class="quick-cart-row" data-product-id="${escape(product.id)}"><div data-label="Produto"><strong>${escape(product.nome)}</strong><small>${escape(product.categoria_nome||'')}</small></div><div data-label="Quantidade" class="quick-quantity"><button type="button" data-qty="-1" aria-label="Diminuir quantidade de ${escape(product.nome)}">−</button><input type="number" min="1" step="1" value="${quantity}" aria-label="Quantidade de ${escape(product.nome)}"><button type="button" data-qty="1" aria-label="Aumentar quantidade de ${escape(product.nome)}">+</button></div><span data-label="Valor unitário">${money(product.preco_padrao)}</span><strong data-label="Subtotal">${money(quantity*cents(product.preco_padrao)/100)}</strong><button type="button" class="mini-btn danger" data-remove aria-label="Remover ${escape(product.nome)}">Remover</button></div>`).join(''):'<p class="quick-cart-empty">Pesquise e selecione um produto para começar.</p>';
      document.getElementById('quickTotal').textContent=money(totalCents()/100);
      document.getElementById('quickItemsCount').textContent=cart.size?`${[...cart.values()].reduce((sum,item)=>sum+item.quantity,0)} item(ns) em ${cart.size} produto(s)`:'Nenhum produto selecionado';
    }
    function closeSuggestions(){suggestions.hidden=true;search.setAttribute('aria-expanded','false');selected=-1}
    function renderSuggestions(){
      matches=searchProducts(catalog,search.value).slice(0,12);selected=-1;
      suggestions.innerHTML=matches.length?matches.map((p,i)=>`<button type="button" role="option" id="quickOption${i}" aria-selected="false" data-suggestion="${i}" ${cents(p.preco_padrao)>0?'':'disabled'}><span><strong>${escape(p.nome)}</strong><small>${escape(p.categoria_nome||'')}</small></span><b>${cents(p.preco_padrao)>0?money(p.preco_padrao):'Preço não cadastrado'}</b></button>`).join(''):'<p>Nenhum produto por unidade encontrado. Verifique o cadastro em Produtos e serviços.</p>';
      suggestions.hidden=false;search.setAttribute('aria-expanded','true');
      hint.textContent=matches.length?'Selecione o produto cadastrado. Produtos sem preço devem ser corrigidos em Produtos e serviços.':'Nenhum produto por unidade encontrado. Verifique o cadastro em Produtos e serviços.';
    }
    function selectProduct(product){
      if(!product||cents(product.preco_padrao)<=0)return;
      const existing=cart.get(product.id);cart.set(product.id,{product,quantity:(existing?.quantity||0)+1});
      renderCart();search.value='';closeSuggestions();hint.textContent='Produto adicionado à venda.';search.focus();
    }
    search.oninput=renderSuggestions;
    search.onfocus=()=>{if(catalog.length&&search.value.trim())renderSuggestions()};
    search.onkeydown=event=>{
      if(event.key==='Escape'){closeSuggestions();return}
      if(!['ArrowDown','ArrowUp','Enter'].includes(event.key))return;
      if(event.key==='Enter'&&!suggestions.hidden){event.preventDefault();const exact=matches.filter(p=>normalize(p.nome)===normalize(search.value));selectProduct(matches[selected]|| (exact.length===1?exact[0]:null));return}
      if(event.key!=='Enter'){event.preventDefault();const enabled=[...suggestions.querySelectorAll('[data-suggestion]:not(:disabled)')];if(!enabled.length)return;let index=enabled.findIndex(n=>Number(n.dataset.suggestion)===selected);index=(index+(event.key==='ArrowDown'?1:enabled.length-1))%enabled.length;selected=Number(enabled[index].dataset.suggestion);enabled.forEach(n=>n.setAttribute('aria-selected',String(Number(n.dataset.suggestion)===selected)));search.setAttribute('aria-activedescendant',enabled[index].id)}
    };
    suggestions.onclick=event=>{const option=event.target.closest('[data-suggestion]');if(option&&!option.disabled)selectProduct(matches[Number(option.dataset.suggestion)])};
    document.addEventListener('click',event=>{if(!search.closest('.quick-search-box')?.contains(event.target))closeSuggestions()},{signal:quickController.signal});
    document.addEventListener('quick-pos-reload',async()=>{try{catalog=await loadProducts(true);hint.textContent='Catálogo atualizado.';if(search.value.trim())renderSuggestions()}catch(error){hint.textContent=error.message}},{signal:quickController.signal});
    cartHost.onclick=event=>{const row=event.target.closest('[data-product-id]');if(!row)return;const id=row.dataset.productId,item=cart.get(id);if(!item)return;if(event.target.closest('[data-remove]'))cart.delete(id);else if(event.target.closest('[data-qty]'))item.quantity=Math.max(1,item.quantity+Number(event.target.closest('[data-qty]').dataset.qty));else return;renderCart()};
    cartHost.onchange=event=>{if(event.target.matches('.quick-quantity input')){const item=cart.get(event.target.closest('[data-product-id]').dataset.productId),n=Number(event.target.value);item.quantity=Number.isSafeInteger(n)&&n>0?n:1;renderCart()}};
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
      if(busy)return;const button=document.getElementById('quickFinish'),feedback=document.getElementById('quickSaleFeedback');
      try{
        if(!cart.size)throw Error('Selecione ao menos um produto cadastrado.');
        if(totalCents()<=0)throw Error('Selecione um produto com preço cadastrado.');
        const data=Object.fromEntries(new FormData(form));
        if(!data.forma_pagamento){document.getElementById('quickMethod').reportValidity();return}
        busy=true;button.disabled=true;feedback.hidden=true;
        data.cliente_id=selectedClient.id;
        data.cliente_nome=selectedClient.nome;
        data.valor_vendido=(totalCents()/100).toFixed(2);
        data.descricao=[...cart.values()].map(({product,quantity})=>`${product.nome} (Quantidade: ${quantity})`).join(' • ');
        await request('/api/vendas-rapidas',{method:'POST',body:JSON.stringify(data)});
        toast('Venda rápida registrada.');feedback.textContent='Venda rápida registrada.';feedback.hidden=false;form.reset();cart.clear();renderCart();
        form.elements.namedItem('data_venda').value=today();
        selectedClient={id:null,nome:'Cliente Balcão'};
        showSelections();
        search.value='';closeSuggestions();search.focus();
        document.dispatchEvent(new Event('publigraf:quick-sales-changed'));await renderList(list);
      }catch(error){feedback.textContent=error.message;feedback.hidden=false;toast(error.message)}finally{busy=false;button.disabled=false}
    };
    list.onclick=event=>{const receive=event.target.closest('[data-receive-quick]'),cancel=event.target.closest('[data-cancel-quick]'),payments=event.target.closest('[data-payments-quick]');if(receive)showReceive(receive.dataset.receiveQuick,list);if(cancel)showCancel(cancel.dataset.cancelQuick).then(done=>{if(done)renderList(list)});if(payments)showPayments(payments.dataset.paymentsQuick,list)};
    try{catalog=await loadProducts();hint.textContent=catalog.length?`${catalog.filter(p=>cents(p.preco_padrao)>0).length} produtos por unidade disponíveis.`:'Nenhum produto por unidade encontrado. Verifique o cadastro em Produtos e serviços.'}
    catch(error){hint.textContent='Não foi possível carregar os produtos. Tente entrar novamente nesta tela. '+error.message}
  };
})();

