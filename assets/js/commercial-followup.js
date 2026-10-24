/* Acompanhamento compartilhado: nenhuma confirmação de entrega de mensagens. */
(function(){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const date=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'—';
 const num=v=>/^\d+$/.test(String(v))?String(v).padStart(6,'0'):String(v||'');
 const days=[1,3,5];
 const results=['Sem retorno','Cliente está analisando','Cliente pediu mais prazo','Dúvida respondida','Cliente aprovou','Cliente desistiu','Outro'];
 async function api(path,data){
  const r=await fetch('/api/comercial'+path,{cache:'no-store',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  const d=await r.json();if(!r.ok)throw Error(d.error?.message||'Não foi possível consultar o acompanhamento.');return d;
 }
 const get=id=>api('/'+encodeURIComponent(id));
 const action=async(id,data)=>{const d=await api('/'+encodeURIComponent(id),{...data,chave:data.chave||crypto.randomUUID()});document.dispatchEvent(new Event('publigraf:commercial-changed'));return d;};
 const stage=t=>t.etapa>=3?'3 tentativas realizadas':`${days[t.etapa]} ${t.etapa?'dias úteis':'dia útil'}`;
 function progress(t){return `<div class="crm-progress" aria-label="${esc(stage(t))}">${days.map((v,i)=>`<span class="${i<t.etapa?'done':i===t.etapa&&t.estado==='ativo'?'current':''}" title="${v} dia(s): ${i<t.etapa?'concluído':i===t.etapa&&t.estado==='ativo'?'atual':'futuro'}">${v}</span>`).join('')}</div>`;}
 function buttons(d,detail=false){
  const t=d.acompanhamento,attr=`data-crm-id="${esc(d.id)}"`;
  if(!t)return d.permitido?`<button type="button" class="mini-btn" ${attr} data-crm-action="iniciar">Iniciar acompanhamento</button>`:'';
  if(t.estado!=='ativo')return `<button type="button" class="mini-btn" ${attr} data-crm-action="historico">Histórico</button>${detail&&d.permitido?`<button type="button" class="mini-btn" ${attr} data-crm-action="reabrir">Reabrir acompanhamento</button>`:''}`;
  return `${t.disponivel?`<button type="button" class="mini-btn wa-ready" ${attr} data-crm-action="whatsapp">WhatsApp</button><button type="button" class="mini-btn" ${attr} data-crm-action="resultado">Registrar resultado</button>`:'<span class="crm-muted">Aguardar</span>'}<button type="button" class="mini-btn" ${attr} data-crm-action="reagendar">Reagendar</button><button type="button" class="mini-btn" ${attr} data-crm-action="abrir">Abrir orçamento</button>${detail?`<button type="button" class="mini-btn" ${attr} data-crm-action="encerrar">Encerrar acompanhamento</button>`:''}`;
 }
 function history(d){
  return `<details class="crm-history"><summary>Histórico completo (${d.historico.length})</summary>${d.historico.map(e=>`<article><strong>${esc(e.acao)}${e.etapa!=null&&e.acao!=='Encerramento'?' · '+days[Math.min(2,e.etapa)]+' dia(s)':''}</strong><small>${esc(date(e.criado_em))} · ${esc(e.usuario_nome)}</small>${e.dados.resultado?`<p>Resultado: ${esc(e.dados.resultado)}</p>`:''}${e.dados.observacao?`<p>Observação: ${esc(e.dados.observacao)}</p>`:''}${e.dados.motivo?`<p>${esc(e.dados.motivo)}</p>`:''}${e.dados.anterior?`<p>De ${esc(date(e.dados.anterior))} para ${esc(date(e.dados.nova))}</p>`:''}</article>`).join('')||'<p>Nenhuma ação registrada.</p>'}</details>`;
 }
 function renderDetail(host,d,reload){
  if(!host)return;const t=d.acompanhamento,last=[...d.historico].reverse().find(e=>e.dados.observacao),latest=d.historico.at(-1);
  host.classList.add('crm-detail');host.innerHTML=`<h3>Acompanhamento comercial</h3>${t?`<p><strong>${t.estado==='ativo'?esc(stage(t)):'Acompanhamento concluído — '+esc(t.motivo)}</strong> · ${esc(t.situacao)}</p>${progress(t)}<p>Início: ${esc(date(t.inicio))}<br>Próximo retorno: ${esc(date(t.previsto))}<br>Responsável: ${esc(t.responsavel_nome)}<br>Último atendimento: ${latest?esc(date(latest.criado_em))+' · '+esc(latest.usuario_nome):'Não registrado'}</p>${last?`<p>Observação mais recente: ${esc(last.dados.observacao)}</p>`:''}`:`<p>${d.novo?'O acompanhamento começa ao abrir o WhatsApp com Enviar orçamento.':'Orçamento anterior à implantação. Inicie o acompanhamento explicitamente para agendar novos retornos.'}</p>`}<div class="crm-actions">${buttons(d,true)}</div>${history(d)}`;
  if(host.id==='waCommercial')host.querySelector('[data-crm-action=whatsapp]')?.remove();
  host._crmReload=reload;
 }
 let formDialog,saving=false;
 function formShell(title){
  if(!formDialog){formDialog=document.createElement('dialog');formDialog.id='crmForm';formDialog.className='crm-dialog';document.body.append(formDialog);formDialog.addEventListener('cancel',e=>{if(saving)e.preventDefault()});}
  const trigger=document.activeElement;formDialog.onclose=()=>{if(trigger?.isConnected)trigger.focus()};
  formDialog.innerHTML=`<header><h2>${esc(title)}</h2><button type="button" data-close aria-label="Fechar">×</button></header><form><div class="crm-form-body"></div><p role="alert"></p><footer><button type="button" data-close>Cancelar</button><button type="submit">Salvar</button></footer></form>`;
  formDialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!saving)formDialog.close()});
  return formDialog;
 }
 async function edit(d,mode,reload){
  if(saving)return;const t=d.acompanhamento;
  const titles={resultado:'Registrar resultado',reagendar:'Reagendar retorno',encerrar:'Encerrar acompanhamento',iniciar:'Iniciar acompanhamento',reabrir:'Reabrir acompanhamento'};
  const dialog=formShell(titles[mode]),form=dialog.querySelector('form'),body=dialog.querySelector('.crm-form-body');
  form.noValidate=true;
  if(mode==='resultado')body.innerHTML=`<label>Resultado do contato<select name="resultado"><option value="">Selecione…</option>${results.map(r=>`<option>${r}</option>`).join('')}</select></label><label>Observação<textarea name="observacao" maxlength="4000" placeholder="Ex.: Cliente visualizou, mas ainda não respondeu."></textarea></label><label class="crm-confirm" hidden><input type="checkbox" name="confirmar">Confirmo o encerramento por desistência. O status do orçamento será preservado.</label>`;
  else if(mode==='reagendar')body.innerHTML='<label>Nova data<input type="date" name="data"></label><label>Novo horário<input type="time" name="hora"></label><label>Motivo ou observação<textarea name="observacao" maxlength="4000" placeholder="Ex.: Cliente pediu para receber um novo contato na terça-feira."></textarea></label><p>Somente a etapa atual será reagendada. As outras datas serão preservadas.</p>';
  else if(mode==='encerrar')body.innerHTML='<label>Motivo do encerramento<textarea name="observacao" maxlength="4000"></textarea></label>';
  else body.innerHTML='<p>Os retornos serão contados a partir de agora: 1, 3 e 5 dias úteis, incluindo sábado e excluindo domingo. O histórico anterior será preservado.</p>';
  if(mode==='resultado')form.elements.resultado.onchange=()=>{form.querySelector('.crm-confirm').hidden=form.elements.resultado.value!=='Cliente desistiu';};
  let key=crypto.randomUUID();form.oninput=()=>{key=crypto.randomUUID()};
  form.onsubmit=async e=>{
   e.preventDefault();if(saving)return;const note=form.elements.observacao?.value.trim()||'',result=form.elements.resultado?.value,alert=form.querySelector('[role=alert]');
   alert.textContent=mode==='resultado'&&!result?'Selecione o resultado do contato.':mode==='resultado'&&!note?'Informe uma observação sobre o contato.':mode==='reagendar'&&!note?'Informe o motivo ou uma observação para reagendar o retorno.':mode==='encerrar'&&!note?'Informe o motivo do encerramento.':'';
   if(alert.textContent)return;
   if(mode==='reagendar'&&(!form.elements.data.value||!form.elements.hora.value)){alert.textContent='Informe nova data e novo horário.';return;}
   if(result==='Cliente desistiu'&&!form.elements.confirmar.checked){alert.textContent='Confirme o encerramento do acompanhamento por desistência.';return;}
   saving=true;dialog.querySelectorAll('button,input,textarea,select').forEach(n=>n.disabled=true);
   try{await action(d.id,{acao:mode,chave:key,etapa:t?.etapa,versao:t?.versao,observacao:note,resultado:result,confirmar_encerramento:!!form.elements.confirmar?.checked,data:form.elements.data?.value,hora:form.elements.hora?.value});dialog.close();await reload?.();}
   catch(e){alert.textContent=e.message;}
   finally{saving=false;dialog.querySelectorAll('button,input,textarea,select').forEach(n=>n.disabled=false);}
  };
  dialog.showModal();(form.querySelector('select,textarea,input')||form.querySelector('[type=submit]')).focus();
 }
 async function openBudget(id){
  const r=await fetch('/api/documentos',{cache:'no-store'});if(!r.ok)throw Error('Não foi possível abrir o orçamento.');
  const doc=(await r.json()).find(d=>d.id===id);if(!doc)throw Error('Registro não encontrado.');
  if(doc.tipo==='Pedido'){window.openOrderDetail(doc.number);return;}
  window.publigrafRouter.navigate('orcamento');window.openDocumentEditor(doc);
 }
 document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-crm-action]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();if(b.disabled)return;
  const host=b.closest('.crm-detail'),reload=host?._crmReload; b.disabled=true;
  try{
   const d=await get(b.dataset.crmId),mode=b.dataset.crmAction;
   if(mode==='whatsapp')await WhatsAppCenter.open('documento',d.id,'followup'+days[d.acompanhamento.etapa]);
   else if(mode==='abrir'){b.closest('dialog')?.close();await openBudget(d.id);}
   else if(mode==='historico'){
    const dialog=formShell('Histórico do acompanhamento');dialog.querySelector('form').innerHTML=history(d);dialog.querySelector('details').open=true;dialog.showModal();
   }else await edit(d,mode,reload);
  }catch(error){const note=document.createElement('p');note.setAttribute('role','alert');note.textContent=error.message;b.parentElement.append(note);}
  finally{b.disabled=false;}
 },true);
 for(const type of ['pointerdown','mousedown','touchstart','dragstart'])document.addEventListener(type,e=>{if(e.target.closest('[data-crm-action]')){e.stopPropagation();if(type==='dragstart')e.preventDefault();}},true);
 let dashboardVersion=0,editorId=null,editorVersion=0;
 async function refreshDashboard(){
  const host=document.querySelector('#commercialDashboard');if(!host||host.closest('#catalogView')?.hidden||document.hidden)return;
  const version=++dashboardVersion;
  try{
   const data=await api('');if(!host.isConnected||version!==dashboardVersion)return;
   host.innerHTML=`<div class="crm-heading"><h2>Retornos comerciais</h2><button type="button" class="mini-btn" data-crm-refresh>Atualizar</button></div><div class="crm-stats">${[['Para hoje','hoje'],['Atrasados','atrasados'],['Concluídos','concluidos']].map(([label,key])=>`<div class="${key}"><span>${label}</span><strong>${data.resumo[key]}</strong></div>`).join('')}</div><small>Concluídos: resultados registrados. Agenda independente dos filtros financeiros.</small><h3>Agenda de cobranças</h3><div class="crm-table-wrap"><table><thead><tr>${['Cliente/orçamento','Etapa atual','Data prevista','Responsável','Situação','Ações'].map(x=>'<th>'+x+'</th>').join('')}</tr></thead><tbody>${data.dados.map(d=>{const t=d.acompanhamento;return `<tr><td data-label="Cliente/orçamento"><strong>${esc(d.cliente||'Cliente sem nome')}</strong><small>Orçamento nº ${esc(num(d.numero))} · ${money(d.total)}</small></td><td data-label="Etapa atual">${t.estado==='ativo'?esc(stage(t)):esc(t.motivo)}${progress(t)}</td><td data-label="Data prevista">${esc(date(t.previsto))}<small>Iniciado em ${esc(date(t.inicio))}</small></td><td data-label="Responsável">${esc(t.responsavel_nome)}</td><td data-label="Situação"><span class="crm-badge ${t.situacao==='Atrasado'?'late':t.situacao==='Hoje'?'today':t.situacao==='Concluído'?'done':''}">${t.situacao}</span></td><td data-label="Ações"><div class="crm-actions">${buttons(d)}</div></td></tr>`;}).join('')||'<tr><td colspan="6">Nenhum acompanhamento iniciado.</td></tr>'}</tbody></table></div>`;
   host.querySelector('[data-crm-refresh]').onclick=refreshDashboard;
  }catch(e){if(version===dashboardVersion&&host.isConnected){host.innerHTML='<h2>Retornos comerciais</h2><p role="alert">'+esc(e.message)+'</p><button type="button">Tentar novamente</button>';host.querySelector('button').onclick=refreshDashboard;}}
 }
 async function mountEditor(doc){
  editorId=doc?.tipo==='Orçamento'?doc.id:null;const version=++editorVersion;
  let host=document.getElementById('commercialEditor');
  if(!host){host=document.createElement('section');host.id='commercialEditor';document.getElementById('btnCopiarWhatsApp').closest('.card')?.append(host);}
  host.hidden=!editorId;if(!editorId)return;const id=editorId;host.innerHTML='<p>Carregando acompanhamento…</p>';
  try{const d=await get(id);if(version!==editorVersion)return;renderDetail(host,d,()=>mountEditor(doc));}
  catch(e){if(version===editorVersion){host.textContent=e.message;const retry=document.createElement('button');retry.type='button';retry.textContent='Tentar novamente';retry.onclick=()=>mountEditor(doc);host.append(retry);}}
 }
 async function decorateBoard(board){
  if(!board?.classList.contains('budget-board'))return;
  try{const data=await api('');if(!board.isConnected)return;const byId=new Map(data.dados.map(d=>[d.id,d]));
   board.querySelectorAll('.production-card').forEach(card=>{card.querySelector('.crm-card-note')?.remove();const d=byId.get(card.dataset.key.replace('documento:',''));if(!d)return;const t=d.acompanhamento,n=document.createElement('small');n.className='crm-card-note';n.textContent=t.estado==='ativo'?`${stage(t)} · ${t.situacao} · ${date(t.previsto)}`:'Acompanhamento concluído';card.append(n);});
  }catch(e){let n=board.querySelector('.crm-board-error');if(!n){n=document.createElement('p');n.className='crm-board-error';board.append(n);}n.textContent='Retornos comerciais indisponíveis. Atualize o quadro.';}
 }
 function refresh(){refreshDashboard();if(editorId&&!document.getElementById('documentView')?.hidden)mountEditor({id:editorId,tipo:'Orçamento'});const board=document.querySelector('.budget-board');if(board&&!board.closest('#catalogView')?.hidden)decorateBoard(board);}
 window.CommercialFollowup={get,action,renderDetail,mountEditor,decorateBoard,mountDashboard:refreshDashboard};
 document.addEventListener('publigraf:commercial-changed',refresh);document.addEventListener('publigraf:documents-changed',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});window.addEventListener('focus',refresh);setInterval(()=>{if(!document.hidden)refresh()},60000);
})();
