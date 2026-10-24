/* Central única de mensagens. Somente consultas; o envio acontece no WhatsApp. */
(function(root){
 'use strict';
 const clean=v=>v==null?'':String(v).trim();
 const esc=v=>clean(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const decimal=v=>Number(v||0).toLocaleString('pt-BR',{maximumFractionDigits:6});
 const ready=d=>d?.tipo!=='Orçamento'&&['Disponível para retirada','Disponível para Retirada'].includes(d?.status);
 const owner=d=>clean(d?.cliente?.id||d?.cliente_id);
 const number=d=>{const n=clean(d?.number??d?.numero);return /^\d+$/.test(n)?n.padStart(6,'0'):n;};
 function phone(value){
  const raw=clean(value);let n=raw.replace(/\D/g,'');
  if(!n)return {error:'Este cliente não possui um WhatsApp cadastrado.'};
  const international=raw.startsWith('+')||raw.startsWith('00');
  if(raw.startsWith('00'))n=n.slice(2);
  if(!international&&(n.length===10||n.length===11))n='55'+n;
  const brazil=n.startsWith('55');
  if(n.length<10||n.length>15||n[0]==='0'||/^(\d)\1+$/.test(n)||
    (brazil&&(!/^55[1-9][0-9][2-9][0-9]{7,8}$/.test(n))))
   return {error:'O número de WhatsApp deste cliente parece inválido. Verifique o cadastro.'};
  return {number:n};
 }
 // Mesma regra de valor da cópia existente: medidas usam o subtotal salvo.
 function lineTotal(i){
  if(i.valor_total!=null)return Number(i.valor_total)||0;
  return ['metro_quadrado','metro_linear'].includes(i.unidade)&&i.valorTotal!=null&&Number.isFinite(Number(i.valorTotal))
   ?Number(i.valorTotal):(Number(i.qtd??i.quantidade)||0)*(Number(i.valor??i.valor_unitario)||0);
 }
 function itemLines(d,prices=false,omitZero=prices){
  return (d?.items||d?.itens||[]).filter(i=>!omitZero||Math.round(lineTotal(i)*100)>0).map(i=>{
   const description=clean(i.desc||i.descricao||i.nome)||'Item sem descrição';
   const w=i.unidade==='metro_linear'?i.largura_faixa_cm:i.largura_cm;
   const h=i.unidade==='metro_linear'?i.comprimento_cm:i.altura_cm;
   const measures=Number(w)>0&&Number(h)>0?`${decimal(w)} × ${decimal(h)} cm`:'';
   return `• ${decimal(i.qtd??i.quantidade)}x ${description}${measures?' — '+measures:''}${prices&&Math.round(lineTotal(i)*100)>0?' — '+money(lineTotal(i)):''}`;
  }).join('\n');
 }
 const models={budget:'Enviar orçamento',followup:'Cobrar retorno',progress:'Atualizar andamento',ready:'Pedido pronto',free:'Mensagem livre'};
 const compatible=(model,d)=>model==='free'||(d&&((['budget','followup'].includes(model)&&d.tipo==='Orçamento')||(['progress','ready'].includes(model)&&d.tipo!=='Orçamento'&&(model!=='ready'||ready(d)))));
 function message(model,d,client,company=''){
  if(!compatible(model,d))throw Error(model==='ready'?'Selecione um pedido disponível para retirada.':'Selecione o orçamento ou pedido.');
  const first=clean(client?.nome).split(/\s+/)[0];const greeting=`Olá${first?', '+first:''}! Tudo bem?`;
  if(model==='free')return greeting;
  const items=itemLines(d,model==='budget')||'Nenhum item informado.';let body;
  if(model==='budget')body=`Segue o orçamento nº ${number(d)}:\n\n${items}\n\nTotal: ${money(d.total)}\n\nCaso tenha alguma dúvida, estamos à disposição.`;
  if(model==='followup')body=`Estou entrando em contato para saber se conseguiu analisar o orçamento nº ${number(d)}, referente a:\n\n${items}\n\nFicou alguma dúvida ou podemos ajudar em alguma informação?`;
  if(model==='progress')body=`Passando para atualizar o andamento do seu pedido nº ${number(d)}, referente a:\n\n${items}\n\nStatus atual: ${clean(d.status)||'Não informado'}\n\nAssim que houver uma nova atualização, avisaremos por aqui.`;
  if(model==='ready')body=`Seu pedido nº ${number(d)}, referente a:\n\n${items}\n\nestá disponível para retirada.\n\nQualquer dúvida, estamos à disposição.`;
  return greeting+'\n\n'+body+(clean(company)?'\n\n'+clean(company):'');
 }
 const icon='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.1-4.3A8.5 8.5 0 1 1 20 11.5Z"/><path d="m8 7 2 3-1 1c1 2 2 3 4 4l1-1 3 1c-1 3-4 2-6 1s-6-6-3-9Z"/></svg>';
 function button(source,id,status='',kind='Pedido'){
  const label=source==='cliente'?'Abrir opções do WhatsApp':ready({tipo:kind,status})?'Avisar cliente':'Enviar pelo WhatsApp';
  return `<button type="button" draggable="false" class="mini-btn wa-trigger no-print ${label==='Avisar cliente'?'wa-ready':''}" data-wa-source="${esc(source)}" data-wa-id="${esc(id)}" title="${label}" aria-label="${label}">${icon}<span>${label==='Enviar pelo WhatsApp'?'WhatsApp':label}</span></button>`;
 }
 const api=async url=>{const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('Não foi possível consultar os dados. Tente novamente.');return r.json();};
 async function record(source,id){
  const d=source==='pedido'?await api('/api/pedidos/'+encodeURIComponent(id)):(await api('/api/documentos')).find(d=>String(d.id)===String(id));
  if(!d)throw Error('Registro não encontrado ou indisponível.');return {...d,_source:source};
 }
 async function records(clientId){
  if(!clientId)return [];
  const docs=await api('/api/documentos');const result=docs.filter(d=>owner(d)===clientId).map(d=>({...d,_source:'documento'}));
  let page=1,pages=1;
  do{const data=await api('/api/pedidos?por_pagina=100&pagina='+page);pages=data.total_paginas;result.push(...data.dados.filter(d=>owner(d)===clientId).map(d=>({...d,_source:'pedido'})));page++;}while(page<=pages);
  return result;
 }
 let dialog,sequence=0,returnFocus;
 function shell(){
  if(dialog)return;dialog=document.createElement('dialog');dialog.id='whatsappCenter';dialog.setAttribute('aria-labelledby','waTitle');document.body.append(dialog);
  dialog.addEventListener('close',()=>{if(dialog.open)return;sequence++;returnFocus?.isConnected&&returnFocus.focus();});
 }
 async function open(source,id){
  shell();if(dialog.open)return;returnFocus=document.activeElement;const token=++sequence;
  dialog.innerHTML=`<header><h2 id="waTitle">${icon}Enviar pelo WhatsApp</h2><button type="button" data-close aria-label="Fechar">×</button></header><p role="status">Carregando dados…</p>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.showModal();
  try{
   let selected=source==='cliente'?null:await record(source,id);
   const clientId=source==='cliente'?clean(id):owner(selected);
   const client=clientId?await api('/api/clientes/'+encodeURIComponent(clientId)):(selected.cliente||{nome:selected.cliente_nome});
   if(token!==sequence)return;
   // Esta versão não possui cadastro de empresa. Um provedor pode ser conectado sem duplicar modelos.
   const company=typeof root.publigrafWhatsAppCompany==='function'?clean(await root.publigrafWhatsAppCompany()):'';
   if(token!==sequence)return;
   let model=source==='cliente'?'free':selected.tipo==='Orçamento'?'budget':ready(selected)?'ready':'progress';
   let candidates=null,change=0;const contact=clean(client.whatsapp||client.telefone);const normalized=phone(contact);
   dialog.innerHTML=`<header><div><h2 id="waTitle">${icon}Enviar pelo WhatsApp</h2><p>${esc(client.nome||'Cliente sem nome')}<br>${esc(contact||'Telefone não informado')}</p></div><button type="button" data-close aria-label="Fechar">×</button></header><div class="wa-body"><label for="waModel">Modelo de mensagem</label><select id="waModel">${Object.entries(models).map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select><div id="waRecordField" hidden><label for="waRecord">Selecione o orçamento ou pedido</label><select id="waRecord"><option value="">Selecione…</option></select></div><p id="waError" role="alert"></p><label for="waMessage">Mensagem</label><textarea id="waMessage" rows="10"></textarea><small>${company?'Revise a mensagem antes de abrir o WhatsApp.':'Nome da empresa não configurado nesta versão. Você pode acrescentá-lo à mensagem.'}</small><p class="wa-phone-error" role="alert">${esc(normalized.error||'')}</p></div><footer><button type="button" data-close>Cancelar</button><button type="button" id="waOpen" class="wa-ready">${icon}Abrir WhatsApp</button></footer>`;
   const $=s=>dialog.querySelector(s),select=$('#waModel'),field=$('#waRecordField'),picker=$('#waRecord'),text=$('#waMessage'),send=$('#waOpen'),error=$('#waError');
   dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>dialog.close());select.value=model;
   const enable=()=>{send.disabled=!!normalized.error||!text.value.trim()||!compatible(model,selected)||!!error.textContent;};
   const generate=()=>{text.value=compatible(model,selected)?message(model,selected,client,company):'';enable();};
   const update=async()=>{
    const generation=++change;model=select.value;error.textContent='';field.hidden=true;
    if(compatible(model,selected)){generate();return;}
    selected=null;text.value='';send.disabled=true;field.hidden=false;picker.disabled=true;picker.replaceChildren(new Option('Carregando…',''));
    try{
     if(!clientId)throw Error('Vincule este registro ao cadastro do cliente para selecionar outro orçamento ou pedido.');
     if(!candidates)candidates=await records(clientId);
     if(generation!==change||token!==sequence)return;
     picker.replaceChildren(new Option('Selecione…',''));
     candidates.filter(d=>compatible(model,d)).forEach(d=>{
      const date=clean(d.data||d.data_pedido).slice(0,10).split('-').reverse().join('/');
      const summary=itemLines(d).replace(/\n/g,' · ').slice(0,100);
      picker.add(new Option([`${d.tipo||'Pedido'} nº ${number(d)}`,date,d.status,d.tipo==='Orçamento'?money(d.total):'',summary].filter(Boolean).join(' · '),d._source+':'+d.id));
     });
     picker.disabled=false;if(picker.options.length===1)error.textContent='Nenhum registro compatível vinculado a este cliente.';
    }catch(e){if(generation===change&&token===sequence)error.textContent=e.message;}
   };
   picker.onchange=async()=>{
    const generation=++change;selected=null;text.value='';error.textContent='';send.disabled=true;
    if(!picker.value)return;const [src,...parts]=picker.value.split(':');
    try{const fresh=await record(src,parts.join(':'));if(generation!==change||token!==sequence)return;
     if(owner(fresh)!==clientId)throw Error('Este registro não pertence ao cliente selecionado.');
     if(!compatible(model,fresh))throw Error('O status do registro mudou. Escolha outro registro ou modelo.');
     selected=fresh;generate();
    }catch(e){if(generation===change&&token===sequence)error.textContent=e.message;}
   };
   select.onchange=update;text.oninput=enable;
   send.onclick=()=>{enable();if(send.disabled)return;const result=phone(contact);if(result.error)return;root.open('https://wa.me/'+result.number+'?text='+encodeURIComponent(text.value),'_blank','noopener,noreferrer');};
   generate();select.focus();
  }catch(e){if(token===sequence){dialog.querySelector('[role=status]').textContent=e.message;}}
 }
 const exported={phone,lineTotal,itemLines,message,ready,compatible,button,open,icon};
 root.WhatsAppCenter=exported;if(typeof module!=='undefined')module.exports=exported;
 if(typeof document!=='undefined'){
  document.addEventListener('click',e=>{const b=e.target.closest('[data-wa-source]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();if(!b.disabled)open(b.dataset.waSource,b.dataset.waId);},true);
  let buttonPointer=false;
  document.addEventListener('pointerup',()=>{buttonPointer=false;},true);
  document.addEventListener('pointercancel',()=>{buttonPointer=false;},true);
  document.addEventListener('dragstart',e=>{if(buttonPointer){e.preventDefault();e.stopImmediatePropagation();}},true);
  for(const type of ['pointerdown','mousedown','touchstart','keydown','dragstart'])document.addEventListener(type,e=>{
   if(!e.target.closest('[data-wa-source]'))return;if(type==='pointerdown')buttonPointer=true;e.stopPropagation();if(type==='dragstart')e.preventDefault();
  },true);
 }
})(typeof window==='undefined'?globalThis:window);
