/* Consulta de Clientes. Saldos e totais são fornecidos pelo serviço existente. */
(function(){
 'use strict';
 const defaults=()=>({busca:'',situacao:'todos',cadastro:'todos',ordenar:'nome_asc',valor_por:'pendencias',minimo:'',maximo:'',pagina:1,por_pagina:25});
 let state=defaults(),root,services,controller,timer,dialog,saving=false,editing=null,returnFocus;
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const icon=(name)=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">${{
  user:'<circle cx="10" cy="7" r="3"/><path d="M3 21v-3a7 7 0 0 1 14 0v3H3M19 8v8m-4-4h8"/>',
  identity:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 13h4m-4 3h3m5-3h3m-3 3h3"/>',
  phone:'<path d="m7 3 3 5-3 2c2 4 3 5 7 7l2-3 5 3c-1 5-4 5-7 3C7 17 3 13 2 7c0-3 2-4 5-4Z"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  people:'<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v3"/>',
  debt:'<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7m-7 4h7"/>',
  credit:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>'}[name]}</svg>`;
 const active=()=>root?.isConnected&&root.dataset.resource==='clientes'&&!!root.querySelector('#clientDirectory');
 window.showClientDirectory=async(container,deps,record)=>{
  controller?.abort();clearTimeout(timer);root=container;services=deps;
  root.innerHTML=`<div class="catalog-card full client-directory" id="clientDirectory">
   <header class="client-directory-head"><h2>Lista de clientes</h2><button type="button" class="btn btn-primary client-create" id="clientNew">+ Cadastrar novo cliente</button></header>
   <p class="client-summary-label">Resumo dos resultados</p><div class="client-directory-summary" aria-live="polite">
    ${[['people','Clientes encontrados','clientes'],['debt','Total de pendências','pendencias'],['credit','Créditos disponíveis','credito_disponivel']].map(([i,label,key])=>`<div class="client-stat ${i}"><span class="client-stat-icon">${icon(i)}</span><div>${label}<strong data-summary="${key}">—</strong></div></div>`).join('')}
   </div>
   <label class="client-search">${icon('search')}<input id="clientSearch" type="search" aria-label="Buscar clientes" placeholder="Buscar por nome, telefone ou CPF/CNPJ" value="${esc(state.busca)}"></label>
   <div class="client-filter-row"><div class="client-chips" role="group" aria-label="Situação financeira">
    ${[['todos','Todos'],['pendencias','Com pendências'],['credito','Com crédito'],['zerado','Saldo zerado']].map(([key,label])=>`<button type="button" data-situation="${key}" aria-pressed="${key===state.situacao}">${label}</button>`).join('')}</div>
    <label>Cadastro: <select id="clientStatus"><option value="todos">Todos</option><option value="ativos">Ativos</option><option value="inativos">Inativos</option></select></label>
    <label>Ordenar: <select id="clientSort"><option value="nome_asc">Nome A–Z</option><option value="nome_desc">Nome Z–A</option><option value="pendencia_desc">Maior pendência</option><option value="pendencia_asc">Menor pendência</option><option value="credito_desc">Maior crédito</option></select></label>
    <button type="button" id="clientMore" aria-expanded="false" aria-controls="clientValueFilters">☷ Mais filtros</button><button type="button" id="clientClear" class="client-link">Limpar filtros</button>
   </div>
   <form id="clientValueFilters" class="client-value-filters" hidden><label>Filtrar valores por<select name="valor_por"><option value="pendencias">Pendência</option><option value="credito_disponivel">Crédito</option><option value="saldo">Saldo</option></select></label><label>Valor mínimo (R$)<input name="minimo" type="number" step="0.01" inputmode="decimal"></label><label>Valor máximo (R$)<input name="maximo" type="number" step="0.01" inputmode="decimal"></label><button type="submit">Aplicar</button><p class="client-filter-error" role="alert"></p></form>
   <p id="clientQueryStatus" role="status"></p><p id="clientActionError" role="alert"></p>
   <div class="client-table-wrap" tabindex="0" role="region" aria-label="Lista de clientes"><table class="client-table"><thead><tr><th scope="col">Cliente</th><th scope="col">Contato</th><th scope="col" class="client-number">Pendência</th><th scope="col" class="client-number">Crédito</th><th scope="col" class="client-number">Saldo</th><th scope="col">Ações</th></tr></thead><tbody id="clientRows"></tbody></table></div>
   <footer class="client-directory-footer"><span id="clientRange"></span><div><label>Por página: <select id="clientSize"><option>10</option><option>25</option><option>50</option></select></label><button type="button" id="clientPrevious">‹ Anterior</button><span id="clientPage" aria-live="polite"></span><button type="button" id="clientNext">Próxima ›</button></div></footer>
  </div>`;
  const $=s=>root.querySelector(s);
  $('#clientStatus').value=state.cadastro;$('#clientSort').value=state.ordenar;$('#clientSize').value=state.por_pagina;
  const filters=$('#clientValueFilters');for(const k of ['valor_por','minimo','maximo'])filters.elements[k].value=state[k];
  const limits=()=>{for(const k of ['minimo','maximo']){filters.elements[k].min=filters.elements.valor_por.value==='saldo'?'':'0';filters.elements[k].setCustomValidity('');}filters.querySelector('[role=alert]').textContent='';};limits();
  filters.elements.valor_por.onchange=limits;
  $('#clientMore').onclick=()=>{filters.hidden=!filters.hidden;$('#clientMore').setAttribute('aria-expanded',String(!filters.hidden));};
  filters.onsubmit=e=>{e.preventDefault();const a=filters.elements.minimo,b=filters.elements.maximo;a.setCustomValidity('');if(a.value!==''&&b.value!==''&&Number(a.value)>Number(b.value)){filters.querySelector('[role=alert]').textContent='O valor mínimo não pode ser maior que o máximo.';a.focus();return;}for(const k of ['valor_por','minimo','maximo'])state[k]=filters.elements[k].value;state.pagina=1;load();};
  $('#clientSearch').oninput=e=>{state.busca=e.target.value;state.pagina=1;controller?.abort();clearTimeout(timer);timer=setTimeout(load,300);};
  root.querySelectorAll('[data-situation]').forEach(b=>b.onclick=()=>{state.situacao=b.dataset.situation;state.pagina=1;root.querySelectorAll('[data-situation]').forEach(n=>n.setAttribute('aria-pressed',String(n===b)));load();});
  for(const [id,key] of [['clientStatus','cadastro'],['clientSort','ordenar'],['clientSize','por_pagina']])$('#'+id).onchange=e=>{state[key]=e.target.value;state.pagina=1;load();};
  $('#clientClear').onclick=()=>{state=defaults();window.showClientDirectory(root,services);};
  $('#clientPrevious').onclick=()=>{state.pagina--;load();};$('#clientNext').onclick=()=>{state.pagina++;load();};
  $('#clientNew').onclick=e=>openForm(null,e.currentTarget);
  $('#clientRows').addEventListener('toggle',e=>{if(e.target.matches('details')&&e.target.open){root.querySelectorAll('details[open]').forEach(n=>{if(n!==e.target)n.open=false;});const menu=e.target.querySelector('div'),rect=e.target.getBoundingClientRect();menu.style.right=Math.max(8,innerWidth-rect.right)+'px';menu.style.top=(rect.bottom+menu.offsetHeight+8<innerHeight?rect.bottom+4:Math.max(8,rect.top-menu.offsetHeight-4))+'px';}},true);
  $('.client-table-wrap').addEventListener('scroll',()=>root.querySelectorAll('details[open]').forEach(d=>d.open=false));
  $('#clientRows').onclick=async e=>{
   const button=e.target.closest('[data-client-action]');if(!button||button.disabled)return;
   const row=button.closest('[data-id]');button.disabled=true;$('#clientActionError').textContent='';
   try{
    const record=await services.api('/api/clientes/'+encodeURIComponent(row.dataset.id),{cache:'no-store'});
    if(button.dataset.clientAction==='edit'){row.querySelector('details').open=false;openForm(record,row.querySelector('summary'));}
    else if(confirm(`Inativar ${record.nome}?`)){await services.api('/api/clientes/'+encodeURIComponent(record.id),{method:'PUT',body:JSON.stringify({...record,ativo:false})});document.dispatchEvent(new Event('publigraf:clients-changed'));services.toast('Cadastro inativado');await load();}
   }catch(error){if(active())$('#clientActionError').textContent=error.message;}finally{button.disabled=false;}
  };
  await load();if(record)openForm(record,$('#clientNew'));
 };
 async function load(){
  if(!active())return;clearTimeout(timer);controller?.abort();const request=new AbortController();controller=request;
  const $=s=>root.querySelector(s);$('#clientDirectory').setAttribute('aria-busy','true');$('#clientQueryStatus').textContent='Carregando clientes…';
  $('#clientRows').innerHTML='';$('#clientRange').textContent='';$('#clientPage').textContent='';$('#clientPrevious').disabled=true;$('#clientNext').disabled=true;
  root.querySelectorAll('[data-summary]').forEach(n=>n.textContent='—');
  try{
   const data=await services.api('/api/clientes?'+new URLSearchParams({painel:'1',...state}),{cache:'no-store',signal:request.signal});
   if(request!==controller||!active())return;
   state.pagina=data.pagina;
   root.querySelectorAll('[data-summary]').forEach(n=>n.textContent=n.dataset.summary==='clientes'?data.total.toLocaleString('pt-BR'):money(data.resumo[n.dataset.summary]));
   $('#clientQueryStatus').textContent=data.total?'':'Nenhum cliente encontrado para estes filtros.';
   $('#clientRows').innerHTML=data.dados.map(rowHtml).join('');
   $('#clientRange').textContent=`Exibindo ${data.total?(data.pagina-1)*data.por_pagina+1:0}–${Math.min(data.pagina*data.por_pagina,data.total)} de ${data.total} clientes`;
   $('#clientPage').textContent=`${data.pagina} de ${data.total_paginas}`;
   $('#clientPrevious').disabled=data.pagina<=1;$('#clientNext').disabled=data.pagina>=data.total_paginas;
  }catch(e){if(e.name==='AbortError'||request!==controller||!active())return;$('#clientQueryStatus').innerHTML=`${esc(e.message)} <button type="button" id="clientRetry">Tentar novamente</button>`;$('#clientRetry').onclick=load;}
  finally{if(request===controller&&active())$('#clientDirectory').setAttribute('aria-busy','false');}
 }
 function rowHtml(c){
  const b=c.saldo_cliente,initials=c.nome.trim().split(/\s+/).filter(Boolean).slice(0,2).map(n=>n[0]).join('').toUpperCase();
  const secondary=[c.nome_fantasia&&c.nome_fantasia!==c.nome?c.nome_fantasia:'',c.tipo==='juridica'?'Pessoa jurídica':'Pessoa física'].filter(Boolean).join(' · ');
  const contact=c.whatsapp||c.telefone||c.email||'Não informado';const kind=c.whatsapp?'WhatsApp':c.telefone?'Telefone':c.email?'E-mail':'';
  const signed=(b.saldo>0?'+':b.saldo<0?'−':'')+money(Math.abs(b.saldo));
  return `<tr data-id="${esc(c.id)}"><td data-label="Cliente"><div class="client-identity"><span class="client-avatar" aria-hidden="true">${esc(initials)}</span><div><strong>${esc(c.nome)}</strong><small>${esc(secondary)}</small>${c.ativo?'':'<small class="client-inactive">Cadastro inativo</small>'}</div></div></td><td data-label="Contato"><span>${esc(contact)}</span>${kind?`<small>${kind}</small>`:''}</td>
   <td data-label="Pendência" class="client-number ${b.pendencias>0?'client-debt':''}">${money(b.pendencias)}</td><td data-label="Crédito" class="client-number ${b.credito_disponivel>0?'client-credit':''}">${money(b.credito_disponivel)}</td><td data-label="Saldo" class="client-number ${b.saldo<0?'client-debt':b.saldo>0?'client-credit':''}">${signed}<span class="client-sr-only"> ${b.saldo<0?'pendência':b.saldo>0?'crédito':'saldo zerado'}</span></td>
   <td data-label="Ações"><div class="client-row-actions">${WhatsAppCenter.button('cliente',c.id)}<button type="button" data-client-balance="${esc(c.id)}">Saldo / extrato</button><details class="client-actions-menu"><summary aria-label="Ações de ${esc(c.nome)}">⋮</summary><div><button type="button" data-client-action="edit">Editar</button>${c.ativo?'<button type="button" data-client-action="inactive">Inativar</button>':''}</div></details></div></td></tr>`;
 }
 function openForm(record,trigger){
  if(saving)return;editing=record;returnFocus=trigger;
  if(!dialog){dialog=document.createElement('dialog');dialog.id='clientEditor';dialog.className='client-editor';dialog.setAttribute('aria-labelledby','clientEditorTitle');document.body.append(dialog);dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});dialog.addEventListener('close',()=>{if(returnFocus?.isConnected)returnFocus.focus();else root?.querySelector('#clientNew')?.focus();});}
  dialog.innerHTML=`<header class="client-editor-head"><span class="client-editor-icon">${icon('user')}</span><div><h2 id="clientEditorTitle">${record?'Editar cliente':'Cadastrar cliente'}</h2><p>${record?'Atualize os dados do cliente.':'Preencha os dados para adicionar um novo cliente.'}</p></div><button type="button" data-dismiss aria-label="Fechar cadastro">×</button></header><form id="clientEditorForm" class="catalog-form"><div class="client-editor-body">${services.formHtml}</div><footer class="client-editor-footer"><p class="client-form-error" role="alert"></p><label class="client-active-switch"><input name="ativo" type="checkbox" role="switch" checked><span aria-hidden="true"></span>Cadastro ativo</label><div class="client-editor-buttons"><button type="button" data-dismiss>Cancelar</button><button type="submit" class="btn btn-primary client-create">${icon('check')}${record?'Salvar alterações':'Salvar cliente'}</button></div></footer></form>`;
  if(record)dialog.querySelector('.client-editor-buttons').insertAdjacentHTML('afterbegin',WhatsAppCenter.button('cliente',record.id));
  const form=dialog.querySelector('form'),body=dialog.querySelector('.client-editor-body');
  // Reorganiza os mesmos campos; nomes, valores ocultos e eventos continuam intactos.
  for(const [title,symbol,names] of [['Identificação','identity',['nome','nome_fantasia','tipo','documento']],['Contato','phone',['telefone','whatsapp','email']],['Observações','debt',['observacoes']]]){
   const section=document.createElement('section');section.className='client-editor-section';
   section.innerHTML=`<h3>${icon(symbol)}${title}</h3><div class="client-editor-grid"></div>`;
   for(const name of names){const field=form.elements[name].closest('.field');field.dataset.clientField=name;section.lastElementChild.append(field);}
   body.append(section);
  }
  form.elements.tipo.closest('.field').querySelector('label').textContent='Tipo de pessoa';
  form.elements.observacoes.closest('.field').querySelector('label').classList.add('client-sr-only');
  if(record)Object.entries(record).forEach(([key,value])=>{const input=form.elements.namedItem(key);if(input){if(input.type==='checkbox')input.checked=Boolean(value);else input.value=value??'';}});
  form.elements.nome.required=true;
  form.querySelectorAll('.field').forEach(field=>{const label=field.querySelector('label'),input=field.querySelector('input:not([type=hidden]),select,textarea');if(label&&input){input.id='clientEdit-'+input.name;label.htmlFor=input.id;}});
  dialog.querySelectorAll('[data-dismiss]').forEach(b=>b.onclick=()=>{if(!saving)dialog.close();});
  form.onsubmit=async e=>{
   e.preventDefault();if(saving)return;
   const data={...(editing||{}),...Object.fromEntries(new FormData(form)),ativo:form.elements.ativo.checked};
   saving=true;dialog.querySelectorAll('button').forEach(b=>b.disabled=true);form.querySelector('[role=alert]').textContent='';
   try{await services.api('/api/clientes'+(editing?'/'+encodeURIComponent(editing.id):''),{method:editing?'PUT':'POST',body:JSON.stringify(data)});dialog.close();document.dispatchEvent(new Event('publigraf:clients-changed'));services.toast('Cadastro salvo com sucesso');await load();if(!document.activeElement||document.activeElement===document.body){const target=editing?root?.querySelector(`[data-id="${CSS.escape(editing.id)}"] summary`):null;(target||root?.querySelector('#clientNew'))?.focus();}}
   catch(error){form.querySelector('[role=alert]').textContent=error.message;}
   finally{saving=false;dialog.querySelectorAll('button').forEach(b=>b.disabled=false);}
  };
  dialog.showModal();form.elements.nome.focus();
 }
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&active())root.querySelectorAll('details[open]').forEach(d=>{d.open=false;d.querySelector('summary').focus();});});
 document.addEventListener('click',e=>{if(active())root.querySelectorAll('.client-actions-menu[open]').forEach(d=>{if(!d.contains(e.target))d.open=false;});});
 window.refreshClientDirectory=load;
})();
