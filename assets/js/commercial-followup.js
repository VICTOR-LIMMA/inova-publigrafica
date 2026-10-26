/* Acompanhamento compartilhado: nenhuma confirmação de entrega de mensagens. */
(function(){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const date=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'—';
 const num=v=>/^\d+$/.test(String(v))?String(v).padStart(6,'0'):String(v||'');
 const days=[1,3,5];
 const results=['Cliente pediu prazo para analisar','Cliente demonstrou interesse','Cliente ficou com dúvida','Cliente solicitou alteração','Cliente não respondeu','Cliente recusou','Cliente aprovou','Outro'];
 const closeReasons=['Orçamento aprovado','Cliente desistiu','Sem interesse','Sem retorno após as tentativas','Orçamento recusado','Orçamento expirado','Outro'];
 async function api(path,data){
  const r=await fetch('/api/comercial'+path,{cache:'no-store',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  const d=await r.json();if(!r.ok)throw Error(d.error?.message||'Não foi possível consultar o acompanhamento.');return d;
 }
 const get=id=>api('/'+encodeURIComponent(id));
 const action=async(id,data)=>{const d=await api('/'+encodeURIComponent(id),{...data,chave:data.chave||crypto.randomUUID()});document.dispatchEvent(new Event('publigraf:commercial-changed'));return d;};
 const stage=t=>t.etapa>=3?'Última tentativa realizada':`${days[t.etapa]} ${t.etapa?'dias úteis':'dia útil'}`;
 function progress(t){return `<div class="crm-progress" aria-label="${esc(stage(t))}">${days.map((v,i)=>`<span class="${i<t.etapa?'done':i===t.etapa&&t.estado==='ativo'?'current':''}" title="${v} dia(s): ${i<t.etapa?'concluído':i===t.etapa&&t.estado==='ativo'?'atual':'futuro'}">${v}</span>`).join('')}</div>`;}
 function buttons(d,detail=false){
  const t=d.acompanhamento,attr=`data-crm-id="${esc(d.id)}"`;
  if(!t)return d.permitido?`<button type="button" class="mini-btn" ${attr} data-crm-action="iniciar">Iniciar acompanhamento</button>`:'';
  if(t.estado!=='ativo')return `<button type="button" class="mini-btn" ${attr} data-crm-action="historico">Histórico</button><button type="button" class="mini-btn" ${attr} data-crm-action="abrir">Abrir orçamento</button>${detail&&d.permitido?`<button type="button" class="mini-btn" ${attr} data-crm-action="reabrir">Reabrir acompanhamento</button>`:''}`;
  return `${t.disponivel?`<button type="button" class="mini-btn wa-ready" ${attr} data-crm-action="whatsapp">WhatsApp</button><button type="button" class="mini-btn" ${attr} data-crm-action="resultado">Registrar resultado</button>`:'<span class="crm-muted">Aguardar</span>'}<button type="button" class="mini-btn" ${attr} data-crm-action="reagendar">Reagendar</button><button type="button" class="mini-btn" ${attr} data-crm-action="abrir">Abrir orçamento</button>${detail?`<button type="button" class="mini-btn" ${attr} data-crm-action="observacao">Adicionar observação</button><button type="button" class="mini-btn" ${attr} data-crm-action="encerrar">Encerrar acompanhamento</button>`:''}`;
 }
 function history(d){
  return `<details class="crm-history"><summary>Histórico completo (${d.historico.length})</summary>${d.historico.map(e=>`<article><strong>${esc(e.acao)}${e.etapa!=null&&e.acao!=='Encerramento'?' · '+days[Math.min(2,e.etapa)]+' dia(s)':''}</strong><small>${esc(date(e.criado_em))} · ${esc(e.usuario_nome)}</small>${e.dados.modelo?`<p>Mensagem: ${esc(window.WhatsAppCenter?.models[e.dados.modelo]||e.dados.modelo)}</p>`:''}${e.dados.responsavel_nome?`<p>Responsável: ${esc(e.dados.responsavel_nome)}</p>`:''}${e.dados.resultado?`<p>Resultado: ${esc(e.dados.resultado)}</p>`:''}${e.dados.observacao?`<p>Observação: ${esc(e.dados.observacao)}</p>`:''}${e.dados.motivo?`<p>${esc(e.dados.motivo)}</p>`:''}${e.dados.anterior?`<p>De ${esc(date(e.dados.anterior))} para ${esc(date(e.dados.nova))}</p>`:''}</article>`).join('')||'<p>Nenhuma ação registrada.</p>'}</details>`;
 }
 function renderDetail(host,d,reload){
  if(!host)return;const t=d.acompanhamento,last=[...d.historico].reverse().find(e=>e.dados.observacao);
  host.classList.add('crm-detail');host.innerHTML=`<h3>Orçamento nº ${esc(num(d.numero))} · ${esc(d.cliente||'Cliente sem nome')}</h3><p>${esc(d.telefone||'Telefone não informado')} · Total: ${money(d.total)}</p>${t?`<p><strong>${t.estado==='ativo'?esc(stage(t)):'Acompanhamento concluído — '+esc(t.motivo)}</strong> · ${esc(t.situacao)}</p><div class="crm-actions" aria-label="Etapas do acompanhamento">${days.map((n,i)=>`<button type="button" class="mini-btn" data-crm-action="whatsapp" data-crm-id="${esc(d.id)}" ${i!==t.etapa||!t.disponivel?'disabled':''} title="${i<t.etapa?'Tentativa realizada':i===t.etapa?'Abrir mensagem da etapa atual':'Etapa futura'}">${n} ${n===1?'dia útil':'dias úteis'}${i<t.etapa?' ✓':''}</button>`).join('')}</div><p>Início: ${esc(date(t.inicio))}<br>Próximo retorno: ${esc(date(t.previsto))}<br>Responsável: ${esc(t.responsavel_nome)}<br>Último atendimento: ${d.ultimo_atendimento?esc(date(d.ultimo_atendimento)):'Não registrado'}</p>${last?`<p>Observação mais recente: ${esc(last.dados.observacao)}</p>`:''}`:`<p>${d.novo?'O acompanhamento começa ao abrir o WhatsApp com Enviar orçamento.':'Orçamento anterior à implantação. Inicie o acompanhamento explicitamente para agendar novos retornos.'}</p>`}<div class="crm-actions">${buttons(d,true)}</div>${history(d)}`;
  if(host.id==='crmPanelDetail'){const h=host.querySelector('.crm-history');if(h)h.open=true;}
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
  const titles={observacao:'Adicionar observação',resultado:'Registrar resultado',reagendar:'Reagendar retorno',encerrar:'Encerrar acompanhamento',iniciar:'Iniciar acompanhamento',reabrir:'Reabrir acompanhamento'};
  const dialog=formShell(titles[mode]),form=dialog.querySelector('form'),body=dialog.querySelector('.crm-form-body');
  form.noValidate=true;
  if(mode==='resultado')body.innerHTML=`<label>Resultado do contato<select name="resultado"><option value="">Selecione…</option>${results.map(r=>`<option>${r}</option>`).join('')}</select></label><label>Observação<textarea name="observacao" maxlength="4000" placeholder="Ex.: Cliente visualizou, mas ainda não respondeu."></textarea></label><label class="crm-confirm" hidden><input type="checkbox" name="confirmar">Confirmo o encerramento por desistência. O status do orçamento será preservado.</label>`;
  else if(mode==='reagendar')body.innerHTML='<label>Nova data<input type="date" name="data"></label><label>Novo horário<input type="time" name="hora"></label><label>Motivo obrigatório<textarea name="motivo" maxlength="4000" placeholder="Ex.: Cliente pediu para retornar após analisar o orçamento."></textarea></label><label>Observação complementar (opcional)<textarea name="observacao" maxlength="4000"></textarea></label><p>Somente a etapa atual será reagendada. As outras datas serão preservadas.</p>';
  else if(mode==='encerrar')body.innerHTML=`<label>Motivo do encerramento<select name="motivo"><option value="">Selecione…</option>${closeReasons.map(r=>`<option>${r}</option>`).join('')}</select></label><label>Justificativa (obrigatória para Outro)<textarea name="observacao" maxlength="4000"></textarea></label>`;
  else if(mode==='observacao')body.innerHTML='<label>Observação<textarea name="observacao" maxlength="4000"></textarea></label>';
  else body.innerHTML='<p>Os retornos serão contados a partir de agora: 1, 3 e 5 dias úteis, incluindo sábado e excluindo domingo. O histórico anterior será preservado.</p>';
  if(mode==='resultado')form.elements.resultado.onchange=()=>{form.querySelector('.crm-confirm').hidden=form.elements.resultado.value!=='Cliente desistiu';};
  let key=crypto.randomUUID();form.oninput=()=>{key=crypto.randomUUID()};
  form.onsubmit=async e=>{
   e.preventDefault();if(saving)return;const note=form.elements.observacao?.value.trim()||'',result=form.elements.resultado?.value,reason=form.elements.motivo?.value.trim()||'',alert=form.querySelector('[role=alert]');
   alert.textContent=mode==='resultado'&&!result?'Selecione o resultado do contato.':mode==='resultado'&&!note?'Informe uma observação sobre o contato.':mode==='reagendar'&&!reason?'Informe o motivo ou uma observação para reagendar o retorno.':mode==='encerrar'&&(!reason||(reason==='Outro'&&!note))?'Informe o motivo e a justificativa quando selecionar Outro.':mode==='observacao'&&!note?'Informe uma observação.':'';
   if(alert.textContent)return;
   if(mode==='reagendar'&&(!form.elements.data.value||!form.elements.hora.value)){alert.textContent='Informe nova data e novo horário.';return;}
   if(result==='Cliente desistiu'&&!form.elements.confirmar.checked){alert.textContent='Confirme o encerramento do acompanhamento por desistência.';return;}
   saving=true;dialog.querySelectorAll('button,input,textarea,select').forEach(n=>n.disabled=true);
   try{await action(d.id,{acao:mode,chave:key,etapa:t?.etapa,versao:t?.versao,observacao:note,motivo:reason,resultado:result,confirmar_encerramento:!!form.elements.confirmar?.checked,data:form.elements.data?.value,hora:form.elements.hora?.value});dialog.close();await reload?.();}
   catch(e){alert.textContent=e.message;}
   finally{saving=false;dialog.querySelectorAll('button,input,textarea,select').forEach(n=>n.disabled=false);}
  };
  dialog.showModal();(form.querySelector('select,textarea,input')||form.querySelector('[type=submit]')).focus();
 }
 async function openBudget(id){
  const r=await fetch('/api/documentos',{cache:'no-store'});if(!r.ok)throw Error('Não foi possível abrir o orçamento.');
  const doc=(await r.json()).find(d=>String(d.id)===String(id));if(!doc)throw Error('Registro não encontrado.');
  if(doc.tipo==='Pedido'){window.openOrderDetail(doc.number);return;}
  window.publigrafRouter.navigate('orcamento');window.openDocumentEditor(doc);
 }
 document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-crm-action]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();if(b.disabled)return;
  if(b.dataset.crmAction==='painel'){openPanel(b.dataset.crmId);return;}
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
   data.dados=data.dados.filter(d=>d.acompanhamento);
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
 let panel,panelVersion=0,panelId=null,panelRows=[];
 const category=d=>{const t=d.acompanhamento;return !t?'nao_iniciados':t.estado!=='ativo'?'encerrados':t.situacao==='Atrasado'?'atrasados':t.situacao==='Hoje'?'hoje':t.previsto?'proximos':'ultima';};
 const normalize=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 function matchesPanel(d,query){
  const t=d.acompanhamento,search=normalize(query.search).trim();
  const phone=String(d.telefone||'').replace(/\D/g,'');
  return (!query.situation||category(d)===query.situation)&&(!query.owner||t?.responsavel_id===query.owner)&&
   (!query.step||t&&String(Math.min(t.etapa,2))===query.step)&&(!search||normalize([d.cliente,d.telefone,num(d.numero)].join(' ')).includes(search)||(/^\+?[\d ()-]+$/.test(search)&&phone.includes(search.replace(/\D/g,''))));
 }
 function drawPanel(){
  if(!panel?.open)return;
  const q={search:panel.querySelector('#crmSearch').value,situation:panel.querySelector('#crmSituation').value,owner:panel.querySelector('#crmOwner').value,step:panel.querySelector('#crmStep').value};
  const counts={atrasados:0,hoje:0,proximos:0,encerrados:0,nao_iniciados:0};panelRows.forEach(d=>{const c=category(d);if(c in counts)counts[c]++;});
  panel.querySelector('.crm-panel-stats').innerHTML=[['Atrasados','atrasados'],['Para hoje','hoje'],['Próximos','proximos'],['Encerrados','encerrados'],['Não iniciados','nao_iniciados']].map(([label,key])=>`<div class="${key}"><span>${label}</span><strong>${counts[key]}</strong></div>`).join('');
  const rows=panelRows.filter(d=>matchesPanel(d,q));
  panel.querySelector('#crmPanelCount').textContent=`${rows.length} de ${panelRows.length} acompanhamentos`;
  panel.querySelector('tbody').innerHTML=rows.map(d=>{const t=d.acompanhamento,c=category(d);return `<tr><td data-label="Orçamento / cliente"><button type="button" class="crm-select-record" data-crm-action="painel" data-crm-id="${esc(d.id)}">${esc(num(d.numero))} · ${esc(d.cliente||'Cliente sem nome')}</button><small>${esc(d.telefone||'Telefone não informado')}</small></td><td data-label="Início">${esc(date(t?.inicio))}</td><td data-label="Último atendimento">${esc(date(d.ultimo_atendimento))}</td><td data-label="Próximo retorno">${esc(date(t?.previsto))}</td><td data-label="Etapa">${t?esc(stage(t))+progress(t):'Não iniciada'}</td><td data-label="Responsável">${esc(t?.responsavel_nome||'Não registrado')}</td><td data-label="Situação"><span class="crm-badge ${c==='atrasados'?'late':c==='hoje'?'today':c==='encerrados'?'done':c==='proximos'?'future':''}">${esc(t?c==='encerrados'?'Encerrado':t.situacao:'Aguardando início')}</span>${t?.motivo?`<small>${esc(t.motivo)}</small>`:''}</td></tr>`;}).join('')||'<tr><td colspan="7">Nenhum acompanhamento encontrado para estes filtros.</td></tr>';
 }
 async function panelDetail(id,focus=false){
  panelId=id;const version=++panelVersion,host=panel.querySelector('#crmPanelDetail');host.hidden=false;host.innerHTML='<p role="status">Carregando acompanhamento…</p>';
  panel.querySelector('#crmPanelList').hidden=true;panel.querySelector('[data-crm-back]').hidden=false;
  try{const d=await get(id);if(version!==panelVersion||!panel.open)return;renderDetail(host,d,()=>panelDetail(id));if(focus){host.tabIndex=-1;host.focus();}}
  catch(e){if(version!==panelVersion||!panel.open)return;host.innerHTML=`<p role="alert">${esc(e.message)}</p><button type="button">Tentar novamente</button>`;host.querySelector('button').onclick=()=>panelDetail(id);}
 }
 let panelLoad=0;
 async function refreshPanel(){
  if(!panel?.open)return;const version=++panelLoad,note=panel.querySelector('#crmPanelStatus');note.textContent='Atualizando acompanhamentos…';
  try{const data=await api('');if(version!==panelLoad||!panel.open)return;panelRows=data.dados;
   const owner=panel.querySelector('#crmOwner'),value=owner.value;
   owner.innerHTML='<option value="">Todos os responsáveis</option>'+[...new Map(panelRows.filter(d=>d.acompanhamento).map(d=>[d.acompanhamento.responsavel_id,d.acompanhamento.responsavel_nome])).entries()].sort((a,b)=>String(a[1]).localeCompare(String(b[1]),'pt-BR')).map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');
   if([...owner.options].some(o=>o.value===value))owner.value=value;
   note.textContent='';drawPanel();if(panelId&&!formDialog?.open&&!document.querySelector('#whatsappCenter')?.open)await panelDetail(panelId);
  }catch(e){if(version===panelLoad)note.textContent=e.message+' Use Atualizar para tentar novamente.';}
 }
 function openPanel(id){
  if(!panel){panel=document.createElement('dialog');panel.id='commercialPanel';panel.className='crm-dialog crm-panel';panel.setAttribute('aria-labelledby','crmPanelTitle');
   panel.innerHTML=`<header><h2 id="crmPanelTitle">Acompanhamento comercial</h2><div class="crm-actions"><button type="button" data-crm-refresh>Atualizar</button><button type="button" data-crm-close aria-label="Fechar acompanhamento comercial">×</button></div></header><div class="crm-panel-body"><p id="crmPanelStatus" role="status"></p><button type="button" data-crm-back hidden>← Voltar à lista</button><div id="crmPanelList"><div class="crm-stats crm-panel-stats"></div><div class="crm-filters"><label>Buscar cliente, telefone ou orçamento<input id="crmSearch" type="search" placeholder="Nome, telefone ou número"></label><label>Situação<select id="crmSituation"><option value="">Todos</option><option value="atrasados">Atrasados</option><option value="hoje">Hoje</option><option value="proximos">Próximos retornos</option><option value="ultima">Última tentativa realizada</option><option value="encerrados">Encerrados</option><option value="nao_iniciados">Não iniciados</option></select></label><label>Responsável<select id="crmOwner"><option value="">Todos os responsáveis</option></select></label><label>Etapa<select id="crmStep"><option value="">Todas</option><option value="0">1 dia útil</option><option value="1">3 dias úteis</option><option value="2">5 dias úteis</option></select></label></div><p id="crmPanelCount"></p><div class="crm-table-wrap"><table><thead><tr>${['Orçamento / cliente','Início','Último atendimento','Próximo retorno','Etapa','Responsável','Situação'].map(v=>`<th>${v}</th>`).join('')}</tr></thead><tbody></tbody></table></div></div><section id="crmPanelDetail" hidden></section></div>`;
   document.body.append(panel);panel.querySelector('[data-crm-close]').onclick=()=>panel.close();panel.querySelector('[data-crm-refresh]').onclick=refreshPanel;
   panel.querySelector('[data-crm-back]').onclick=()=>{panelId=null;++panelVersion;panel.querySelector('#crmPanelDetail').hidden=true;panel.querySelector('#crmPanelList').hidden=false;panel.querySelector('[data-crm-back]').hidden=true;panel.querySelector('#crmSearch').focus();};
   panel.querySelectorAll('input,select').forEach(el=>el.addEventListener(el.tagName==='INPUT'?'input':'change',drawPanel));
  }
  if(!panel.open){const trigger=document.activeElement;panelId=null;panel.querySelector('#crmPanelList').hidden=false;panel.querySelector('#crmPanelDetail').hidden=true;panel.querySelector('[data-crm-back]').hidden=true;panel.onclose=()=>{++panelVersion;++panelLoad;if(trigger?.isConnected)trigger.focus({preventScroll:true});};panel.showModal();refreshPanel();}
  if(id)panelDetail(id,true);
 }
 let boardVersion=0;
 async function decorateBoard(board){
  if(!board?.classList.contains('budget-board'))return;
  let launch=board.querySelector('[data-crm-launch]');if(!launch){launch=document.createElement('button');launch.type='button';launch.className='mini-btn';launch.dataset.crmLaunch='';launch.dataset.crmAction='painel';launch.textContent='◷ Acompanhamento comercial';board.querySelector('.production-board-head').append(launch);}
  const version=++boardVersion;
  try{const data=await api('');if(!board.isConnected||version!==boardVersion)return;board.querySelector('.crm-board-error')?.remove();
   const count=data.resumo.hoje+data.resumo.atrasados;launch.textContent='◷ Acompanhamento comercial'+(count?` (${count})`:'');
   const byId=new Map(data.dados.map(d=>[d.id,d]));
   board.querySelectorAll('.production-card').forEach(card=>{card.querySelector('.crm-card-note')?.remove();const id=card.dataset.key.replace('documento:',''),d=byId.get(id);const n=document.createElement('div');n.className='crm-card-note';
    const b=document.createElement('button');b.type='button';b.draggable=false;b.className='mini-btn';b.dataset.crmAction='painel';b.dataset.crmId=id;b.textContent='◷ Acompanhar';b.title='Abrir acompanhamento comercial';n.append(b);
    if(d){const t=d.acompanhamento,label=document.createElement('small');label.textContent=!t?'Não iniciado':t.estado==='ativo'?`${stage(t)} · ${t.situacao}`:'Acompanhamento encerrado';n.append(label);}card.append(n);});
  }catch(e){launch.textContent='◷ Acompanhamento comercial';let n=board.querySelector('.crm-board-error');if(!n){n=document.createElement('p');n.className='crm-board-error';board.append(n);}n.textContent='Retornos comerciais indisponíveis. Atualize o quadro.';}
 }

 function refresh(){refreshDashboard();refreshPanel();if(editorId&&!document.getElementById('documentView')?.hidden)mountEditor({id:editorId,tipo:'Orçamento'});const board=document.querySelector('.budget-board');if(board&&!board.closest('#catalogView')?.hidden)decorateBoard(board);}
 window.CommercialFollowup={openPanel,matchesPanel,category,get,action,renderDetail,mountEditor,decorateBoard,mountDashboard:refreshDashboard};
 document.addEventListener('publigraf:commercial-changed',refresh);document.addEventListener('publigraf:documents-changed',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});window.addEventListener('focus',refresh);setInterval(()=>{if(!document.hidden)refresh()},60000);
})();
