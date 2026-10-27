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
 // Único ponto de criação do link: recebe o texto atual do modal sem reconstruí-lo.
 function abrirWhatsApp(telefone,mensagem){
  const normalized=phone(telefone);
  if(!normalized.number)throw Error(normalized.error||'Telefone inválido');
  const mensagemOriginal=String(mensagem);
  // Evita o redirecionamento de wa.me que pode substituir emojis por U+FFFD.
  const nav=root.navigator;
  const mobile=/Android|iPhone|iPad|iPod/i.test(nav?.userAgent||'')||
   (nav?.platform==='MacIntel'&&nav?.maxTouchPoints>1);
  const url=new URL(mobile?'https://api.whatsapp.com/send':'https://web.whatsapp.com/send');
  url.searchParams.set('phone',normalized.number);
  url.searchParams.set('text',mensagemOriginal);
  const mensagemRecuperada=url.searchParams.get('text');
  if(mensagemRecuperada!==mensagemOriginal||/%EF%BF%BD/i.test(url.toString())){
   console.error('A mensagem foi corrompida durante a criação da URL',{mensagemOriginal,mensagemRecuperada,url:url.toString()});
   throw Error('Não foi possível preparar a mensagem do WhatsApp.');
  }
  root.open(url.toString(),'_blank','noopener,noreferrer');
 }
 // Mesma regra de valor da cópia existente: medidas usam o subtotal salvo.
 function lineTotal(i){
  if(i.valor_total!=null)return Number(i.valor_total)||0;
  return ['metro_quadrado','metro_quadrado_unitario','metro_linear'].includes(i.unidade)&&i.valorTotal!=null&&Number.isFinite(Number(i.valorTotal))
   ?Number(i.valorTotal):(Number(i.qtd??i.quantidade)||0)*(Number(i.valor??i.valor_unitario)||0);
 }
 function itemLines(d,prices=false,omitZero=prices){
  return (d?.items||d?.itens||[]).filter(i=>!omitZero||Math.round(lineTotal(i)*100)>0).map(i=>{
   const description=clean(i.desc||i.descricao||i.nome)||'Item sem descrição';
   const structured=i.unidade==='metro_quadrado_unitario'&&i.largura_cm==null&&i.largura!=null;
   const w=structured?Number(i.largura)*100:i.unidade==='metro_linear'?i.largura_faixa_cm:i.largura_cm;
   const h=structured?Number(i.altura)*100:i.unidade==='metro_linear'?i.comprimento_cm:i.altura_cm;
   const measures=Number(w)>0&&Number(h)>0?`${decimal(w)} × ${decimal(h)} cm`:'';
   return `• ${decimal(i.qtd??i.quantidade)}x ${description}${i.unidade==='metro_quadrado_unitario'?' — Metro quadrado por unidade':''}${measures?' — '+measures:''}${prices&&Math.round(lineTotal(i)*100)>0?' — '+money(lineTotal(i)):''}`;
  }).join('\n');
 }
 const models={budget:'Enviar orçamento',followup1:'Cobrar retorno — 1 dia útil',followup3:'Cobrar retorno — 3 dias úteis',followup5:'Cobrar retorno — 5 dias úteis',info:'Informações do pedido',ready:'Pedido pronto',quick:'Mensagem rápida'};
 const contexts=Object.freeze({budget:Object.freeze(['budget','followup1','followup3','followup5']),order:Object.freeze(['info','ready']),client:Object.freeze(['quick'])});
 const context=d=>!d?'client':d.tipo==='Orçamento'?'budget':'order';
 const compatible=(model,d)=>contexts[context(d)].includes(model)&&(model!=='ready'||ready(d));
 const returns={
 followup1:'Olá, bom dia 😃\nTudo bem?\n\nPercebi que no nosso último contato não tivemos retorno do orçamento enviado. ⏳\n\nPodemos dar andamento na abertura do pedido ou ficou alguma dúvida sobre o orçamento? 🤔\n\nNo que precisar estamos à disposição! ☺️',
 followup3:'Olá, bom dia 😊\nTudo bem?\n\nNão conseguimos retorno da última mensagem que enviamos. ⏳\n\nSe preferir, podemos entrar em contato através de ligação. É só nos confirmar se podemos entrar em contato pelo mesmo número do WhatsApp. 📱\n\nFicamos no aguardo! ☺️',
 followup5:'Oi, bom dia 😊\nTudo bem?\n\nNão tivemos retorno do orçamento enviado. ⏳\nE com isso, gostaríamos de saber se podemos ajudar em algo para dar andamento na abertura do pedido? 🙂\n\nEm caso de desistência do pedido/orçamento, favor informar para seguirmos com o arquivamento da solicitação. ☺️\n\nObrigado pela atenção e, no que precisar, estamos à disposição! 🤝'
 };
 const paymentOptions=['Cartão de Débito','Cartão de Crédito','Pix','Dinheiro','Transferência','Boleto','Link de pagamento','Outro'];
 function publicItems(d,prices,measures=false,omitZero=false){
  return (d?.items||d?.itens||[]).filter(i=>i&&clean(i.desc||i.descricao||i.nome)&&(!omitZero||Math.round(lineTotal(i)*100)>0)).map(i=>{
   const structured=i.unidade==='metro_quadrado_unitario'&&i.largura_cm==null&&i.largura!=null;
   const w=structured?Number(i.largura)*100:i.unidade==='metro_linear'?i.largura_faixa_cm:i.largura_cm;
   const h=structured?Number(i.altura)*100:i.unidade==='metro_linear'?i.comprimento_cm:i.altura_cm;
   const size=measures&&Number(w)>0&&Number(h)>0?` (${decimal(w)} × ${decimal(h)} cm)`:'';
   return `📌 ${decimal(i.qtd??i.quantidade)}x ${clean(i.desc||i.descricao||i.nome)}${i.unidade==='metro_quadrado_unitario'?' — Metro quadrado por unidade':''}${size}${prices?' — '+money(lineTotal(i)):''}`;
  }).join('\n');
 }
 function greeting(client,emoji){
  const name=clean(client?.nome),generic=!name||/^(cliente balc[aã]o|consumidor final|cliente sem nome|n[aã]o informado)$/i.test(name);
  return generic?`Olá, tudo bem? ${emoji}`:`Olá, ${name.split(/\s+/)[0]}! Tudo bem? ${emoji}`;
 }
 function message(model,d,client,payments=[]){
  if(!compatible(model,d))throw Error(model==='ready'?'Este pedido ainda não está disponível para retirada.':'Modelo não permitido neste módulo.');
  if(returns[model])return returns[model];
  if(model==='quick')return greeting(client,'😊');
  if(model==='budget'){
   const lines=publicItems(d,true,true,true),methods=Array.isArray(payments)?paymentOptions.filter(x=>payments.includes(x)):[];
   return [clean(client?.nome)?`*Cliente:* ${clean(client.nome)}`:'','📄 Segue abaixo orçamento solicitado:',lines,`*Total do Orçamento - ${money(d.total)}*`,methods.length?'*Formas de Pagamento:*💰\n'+methods.map(m=>'📌 '+m).join('\n'):''].filter(Boolean).join('\n\n');
  }
  if(model==='info'){
   const paid=Number(d.valorPago??d.valor_pago)||0,total=Number(d.total)||0;
   const pending=Math.max(0,Number(d.valorRestante??d.saldo??(total-paid-(Number(d.creditoUtilizado??d.credito_utilizado)||0)))||0);
   const items=publicItems(d,true);
   return [`*Nome:* ${clean(client?.nome)||'Cliente Balcão'}\n*Nº do Pedido:* ${number(d)}`,items?'🛎 *Pedido:*\n'+items:'',`*Valor Total - ${money(total)}*`,`✅ *Pago - ${money(paid)}*\n❌ *Pendente - ${money(pending)}*`].filter(Boolean).join('\n\n');
  }
  const items=publicItems(d,false);
  return ['*Pedido Pronto*',greeting(client,'😁'),`✅ O pedido nº *${number(d)}* está disponível para retirada!`,items?'🛎 *Itens:*\n'+items:'','🕗 Nosso horário de funcionamento é de Segunda a Sábado, das 9h às 18h.'].filter(Boolean).join('\n\n');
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
 let dialog,sequence=0,returnFocus;
 function shell(){
  if(dialog)return;dialog=document.createElement('dialog');dialog.id='whatsappCenter';dialog.setAttribute('aria-labelledby','waTitle');document.body.append(dialog);
  dialog.addEventListener('close',()=>{if(dialog.open)return;sequence++;returnFocus?.isConnected&&returnFocus.focus();});
 }
 async function open(source,id,preferred){
  shell();if(dialog.open)return;returnFocus=document.activeElement;const token=++sequence;
  dialog.innerHTML=`<header><h2 id="waTitle">${icon}Enviar pelo WhatsApp</h2><button type="button" data-close aria-label="Fechar">×</button></header><p role="status">Carregando dados…</p>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.showModal();
  try{
   let selected=source==='cliente'?null:await record(source,id);
   const clientId=source==='cliente'?clean(id):owner(selected);
   const client=clientId?await api('/api/clientes/'+encodeURIComponent(clientId)):(selected.cliente||{nome:selected.cliente_nome});
   if(token!==sequence)return;
   const ctx=context(selected);
   let tracking=ctx==='budget'?await root.CommercialFollowup.get(id):null;
   if(token!==sequence)return;
   const current=tracking?.acompanhamento;
   let model=ctx==='client'?'quick':ctx==='budget'?(current?.disponivel?'followup'+[1,3,5][current.etapa]:'budget'):ready(selected)?'ready':'info';
   if(contexts[ctx].includes(preferred))model=preferred;
   const contact=clean(client.whatsapp||client.telefone),normalized=phone(contact);
   let busy=false,key=null;
   const payments=Array.isArray(selected?.formasPagamento)?selected.formasPagamento:paymentOptions.slice(0,3);
   dialog.innerHTML=`<header><div><h2 id="waTitle">${icon}Enviar pelo WhatsApp</h2><p>${esc(client.nome||'Cliente sem nome')}<br>${esc(contact||'Telefone não informado')}</p></div><button type="button" data-close aria-label="Fechar">×</button></header><div class="wa-body"><label for="waModel">Modelo de mensagem</label><select id="waModel">${contexts[ctx].map(v=>`<option value="${v}">${models[v]}</option>`).join('')}</select><fieldset id="waPayments" hidden><legend>Formas de pagamento na mensagem</legend>${paymentOptions.map(m=>`<label><input type="checkbox" value="${esc(m)}" ${payments.includes(m)?'checked':''}>${esc(m)}</label>`).join('')}</fieldset><p id="waError" role="alert"></p><label for="waMessage">Mensagem</label><textarea id="waMessage" rows="10"></textarea><small>Revise a mensagem. O envio é confirmado por você no WhatsApp.</small><p class="wa-phone-error" role="alert">${esc(normalized.error||'')}</p></div><footer><button type="button" data-close>Cancelar</button><button type="button" id="waOpen" class="wa-ready">${icon}Abrir WhatsApp</button></footer>`;
   const $=s=>dialog.querySelector(s),select=$('#waModel'),text=$('#waMessage'),send=$('#waOpen'),error=$('#waError');
   dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!busy)dialog.close();});select.value=model;
   const allowed=()=>{
    if(!compatible(model,selected))return false;
    if(!returns[model])return true;
    const t=tracking?.acompanhamento;return !!(t?.disponivel&&'followup'+[1,3,5][t.etapa]===model);
   };
   const enable=()=>{send.disabled=busy||!!normalized.error||!text.value.trim()||!allowed();};
   const generate=()=>{
    error.textContent=!allowed()?(returns[model]?'Este retorno não está disponível. Inicie o acompanhamento ou aguarde a etapa atual e sua data prevista.':'Este pedido ainda não está disponível para retirada.'):'';
    $('#waPayments').hidden=model!=='budget';
    text.value=compatible(model,selected)?message(model,selected,client,[...dialog.querySelectorAll('#waPayments input:checked')].map(n=>n.value)):'';
    enable();
   };
   select.onchange=()=>{model=select.value;key=null;generate();};text.oninput=enable;
   $('#waPayments').onchange=generate;
   send.onclick=async()=>{
    enable();if(send.disabled)return;
    try{abrirWhatsApp(contact,text.value);}catch(e){error.textContent=e.message;return;}
    if(ctx!=='budget')return;
    busy=true;enable();key=key||crypto.randomUUID();
    try{
     tracking=await root.CommercialFollowup.action(id,{acao:'abrir',modelo:model,chave:key,etapa:tracking?.acompanhamento?.etapa,versao:tracking?.acompanhamento?.versao});
     key=null;error.textContent='WhatsApp aberto para envio. Isso não confirma envio ou entrega.';
    }catch(e){error.textContent='WhatsApp aberto, mas o registro do acompanhamento falhou: '+e.message;}
    finally{busy=false;enable();}
   };
   generate();select.focus();
  }catch(e){if(token===sequence){const note=dialog.querySelector('[role=status]')||dialog.querySelector('#waError');if(note)note.textContent=e.message;}}
 }
 const exported={abrirWhatsApp,phone,lineTotal,itemLines,message,ready,compatible,button,open,icon,contexts,models,publicItems,number};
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
