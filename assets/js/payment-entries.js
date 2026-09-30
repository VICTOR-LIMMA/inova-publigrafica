/* Lançamentos de pagamentos separados por forma, sem alterar pagamentos já registrados. */
(function(){
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const paymentDate=item=>item.registradoEm
    ? new Date(item.registradoEm).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})
    : `${(document.getElementById('fData')?.value||'').split('-').reverse().join('/')} (histórico)`;
  const parse=()=>{try{return JSON.parse(document.getElementById('fPagamentos').value||'[]')}catch(_){return []}};
  function render(){const input=document.getElementById('fPagamentos'),paid=document.getElementById('fValorPago'),list=document.getElementById('paymentList');if(!input||!paid||!list)return;const items=parse();const total=items.reduce((sum,item)=>sum+(Number(item.valor)||0),0);paid.value=total;paid.dispatchEvent(new Event('input',{bubbles:true}));list.innerHTML=items.length?items.map(item=>`<div class="payment-item"><span>${item.forma||'Outro'} · ${paymentDate(item)}</span><strong>${money(item.valor)}</strong></div>`).join(''):'<small>Nenhum pagamento registrado.</small>'}
  function warn(message){document.getElementById('toastMsg').textContent=message;document.getElementById('toast').classList.add('show');setTimeout(()=>document.getElementById('toast').classList.remove('show'),2400)}
  function add(){
    const amount=document.getElementById('fNovoPagamento'),method=document.getElementById('fNovaFormaPagamento'),remaining=document.getElementById('fValorRestante');
    if(!amount||!method)return;
    const value=Number(amount.value)||0;
    const balance=Number((remaining.textContent||'').replace(/[^0-9,]/g,'').replace(',','.'))||0;
    if(value<=0||value>balance){warn('Informe um valor maior que zero e menor ou igual ao restante.');amount.focus();return}
    if(!method.value){warn('Selecione a forma de pagamento antes de registrar.');method.focus();return}
    const items=parse();items.push({valor:value,forma:method.value,registradoEm:new Date().toISOString()});
    document.getElementById('fPagamentos').value=JSON.stringify(items);
    document.getElementById('fFormaPagamento').value=method.value;
    amount.value=0;method.value='';render();
  }
  document.addEventListener('DOMContentLoaded',()=>{document.getElementById('addPaymentBtn')?.addEventListener('click',add);render()});new MutationObserver(()=>setTimeout(render,0)).observe(document.documentElement,{childList:true,subtree:true,attributes:true});
})();
