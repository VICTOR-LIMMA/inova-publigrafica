/* Crédito manual separado dos recebimentos, com confirmação explícita. */
(function(){
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const api=async(url,body)=>{const r=await fetch(url,{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok)throw Error(data.error?.message||data.erro?.mensagem||data.message||data.mensagem||'Não foi possível concluir a operação.');return data;};
 let dialog,client,me,busy=false,request=null;
 function shell(){
  if(dialog)return;
  dialog=document.createElement('dialog');dialog.id='clientBalanceDialog';dialog.className='client-balance-dialog';document.body.append(dialog);
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
 }
 async function open(id){
  shell();if(busy)return;client=id;request=null;
  dialog.innerHTML='<p>Carregando saldo do cliente…</p>';if(!dialog.open)dialog.showModal();
  try{await refresh();}catch(e){dialog.innerHTML=`<p>${esc(e.message)}</p><button type="button" data-close>Fechar</button>`;dialog.querySelector('[data-close]').onclick=()=>dialog.close()}
 }
 async function refresh(){
  me=await api('/api/auth/me');
  const d=await api('/api/clientes/'+encodeURIComponent(client)+'/saldo');
  const label=d.saldo<0?'Pendência':d.saldo>0?'Crédito':'Saldo zerado';
  const options=d.pedidos.map(o=>`<option value="${esc(o.origem+':'+o.id)}">Pedido ${esc(o.numero)} · pendente ${money(o.pendencia)}</option>`).join('');
  dialog.innerHTML=`<header><div><h2>Saldo do cliente</h2><p>${esc(d.cliente_nome)}</p></div><button type="button" data-close aria-label="Fechar">×</button></header>
   <div class="client-balance-totals"><div>Pendências dos pedidos<strong>${money(d.pendencias)}</strong></div><div>Crédito disponível<strong>${money(d.credito_disponivel)}</strong></div><div>Saldo do cliente<strong>${d.saldo>0?'+':''}${money(d.saldo)}</strong><small>${label}</small></div></div>
   <p>O saldo consolidado é informativo. Crédito só é aplicado ao pedido quando você confirmar uma utilização.</p>
   <div class="client-balance-actions">${WhatsAppCenter.button('cliente',client)}${me.perfil==='administrador'?'<button type="button" data-mode="adicao">Adicionar crédito</button><button type="button" data-mode="ajuste">Ajustar crédito</button>':''}<button type="button" data-mode="uso" ${d.credito_disponivel<=0?'disabled':''}>Utilizar crédito em pedido</button></div>
   <form hidden id="clientCreditForm"><h3 id="creditActionTitle"></h3><label>Pedido relacionado<select name="pedido"><option value="">Sem referência</option>${options}</select></label><label>Valor (R$)<input type="number" name="valor" step="0.01" required></label><small id="creditHint"></small><label>Motivo obrigatório<textarea name="motivo" required maxlength="1000"></textarea></label><button type="submit">Confirmar lançamento</button></form>
   <p role="status" class="client-credit-feedback"></p><h3>Pedidos vinculados</h3><div class="client-order-list">${d.pedidos.map(o=>`<div>Pedido ${esc(o.numero)} <strong>${money(o.pendencia)} pendente</strong>${o.origem==='documento'?`<button type="button" data-open-order="${esc(o.id)}">Abrir pedido</button>`:''}</div>`).join('')||'<p>Nenhum pedido vinculado.</p>'}</div>
   <h3>Extrato de crédito</h3><p>Pagamentos em dinheiro permanecem no histórico original do pedido.</p><div class="client-credit-table"><table><thead><tr><th>Data e horário</th><th>Tipo</th><th>Valor</th><th>Motivo</th><th>Responsável</th><th>Pedido</th></tr></thead><tbody>${d.movimentacoes.map(m=>`<tr><td>${esc(new Date(m.criado_em).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}))}</td><td>${m.tipo==='uso'?'Crédito do cliente utilizado':m.tipo==='adicao'?'Crédito manual':'Ajuste manual'}</td><td>${m.centavos>0?'+':'−'}${money(m.valor)}</td><td>${esc(m.motivo)}</td><td>${esc(m.usuario_nome)}</td><td>${esc(m.pedido_numero||'—')}</td></tr>`).join('')||'<tr><td colspan="6">Nenhuma movimentação de crédito.</td></tr>'}</tbody></table></div>`;
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  const form=dialog.querySelector('form');
  dialog.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
   form.hidden=false;form.reset();form.dataset.mode=b.dataset.mode;request=null;
   form.querySelector('h3').textContent=b.textContent;
   form.elements.pedido.required=b.dataset.mode==='uso';form.elements.valor.min=b.dataset.mode==='ajuste'?'':'0.01';
   dialog.querySelector('#creditHint').textContent=b.dataset.mode==='ajuste'?'Use valor negativo para reduzir o crédito e positivo para acrescentar. O histórico anterior será preservado.':b.dataset.mode==='uso'?'Disponível: '+money(d.credito_disponivel)+'. Não pode superar a pendência do pedido.':'Este lançamento não registra entrada de dinheiro.';
  });
  form.addEventListener('input',()=>{request=null});
  form.onsubmit=async e=>{
   e.preventDefault();if(busy)return;
   if(!request){const [origem,...rest]=form.elements.pedido.value.split(':');request={tipo:form.dataset.mode,valor:form.elements.valor.value,motivo:form.elements.motivo.value,chave:crypto.randomUUID(),...(origem?{origem,pedido_id:rest.join(':')}:{})};}
   busy=true;form.querySelectorAll('input,select,textarea,button').forEach(n=>n.disabled=true);
   try{await api('/api/clientes/'+encodeURIComponent(client)+'/saldo',request);request=null;await refresh();document.dispatchEvent(new Event('publigraf:credit-changed'));window.refreshClientBalances?.();}
   catch(error){dialog.querySelector('[role=status]').textContent=error.message;form.querySelectorAll('input,select,textarea,button').forEach(n=>n.disabled=false)}finally{busy=false;}
  };
  dialog.querySelectorAll('[data-open-order]').forEach(b=>b.onclick=async()=>{try{const docs=await api('/api/documentos');const doc=docs.find(x=>x.id===b.dataset.openOrder);if(!doc)throw Error('Pedido não encontrado.');dialog.close();window.openOrderDetail(doc.number);}catch(e){dialog.querySelector('[role=status]').textContent=e.message}});
 }
 document.addEventListener('click',e=>{const b=e.target.closest('[data-client-balance]');if(b){e.preventDefault();open(b.dataset.clientBalance)}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&dialog?.open&&!busy&&dialog.querySelector('form')?.hidden)refresh().catch(()=>{});});
 window.openClientBalance=open;
})();
