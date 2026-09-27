/* Exclusão de documento sempre exige uma autorização pontual de administrador. */
(function(){
  let targetButton=null;
  function toast(message){const box=document.getElementById('toast');document.getElementById('toastMsg').textContent=message;box.classList.add('show');setTimeout(()=>box.classList.remove('show'),2400)}
  function modal(){
    let box=document.getElementById('adminDeleteModal');if(box)return box;
    box=document.createElement('div');box.id='adminDeleteModal';box.className='admin-delete-modal';box.hidden=true;box.innerHTML='<div class="admin-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="adminDeleteTitle"><h2 id="adminDeleteTitle">Autorizar exclusão</h2><p>Informe as credenciais de um administrador. O atendente continuará conectado com a própria conta.</p><form id="adminDeleteForm"><label for="adminDeleteLogin">Login do administrador</label><input id="adminDeleteLogin" name="login" autocomplete="username" required><label for="adminDeletePassword">Senha do administrador</label><input id="adminDeletePassword" name="senha" type="password" autocomplete="current-password" required><div class="admin-delete-actions"><button type="button" class="btn" id="adminDeleteCancel">Cancelar</button><button type="submit" class="btn btn-danger">Excluir pedido</button></div></form></div>';document.body.append(box);
    document.getElementById('adminDeleteCancel').onclick=()=>{box.hidden=true;targetButton=null};document.getElementById('adminDeleteForm').onsubmit=submit;return box;
  }
  async function submit(event){
    event.preventDefault();if(!targetButton)return;const form=event.currentTarget,button=form.querySelector('[type="submit"]');button.disabled=true;
    try{const response=await fetch('/api/documentos/'+encodeURIComponent(targetButton.dataset.id)+'/excluir-autorizado',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});if(!response.ok)throw Error();await window.refreshDocumentHistory?.();document.dispatchEvent(new Event('publigraf:documents-changed'));document.getElementById('adminDeleteModal').hidden=true;form.reset();toast('Pedido excluído com autorização do administrador.')}catch(_){toast('Credenciais de administrador inválidas ou exclusão não permitida.')}finally{button.disabled=false}
  }
  document.addEventListener('click',event=>{const button=event.target.closest('.hist-del[data-id]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();targetButton=button;const box=modal();box.hidden=false;setTimeout(()=>document.getElementById('adminDeleteLogin').focus(),0)},true);
})();
