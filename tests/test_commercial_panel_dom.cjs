// DOM integration against the isolated HTTP fixture. Requires jsdom (test-only).
const {JSDOM}=require('jsdom');
const assert=require('node:assert/strict'),fs=require('node:fs');
const f=JSON.parse(process.env.WA_FIXTURE);assert.equal(new URL(f.base).hostname,'127.0.0.1');
const dom=new JSDOM('<div id="catalogView"><section class="production-board budget-board"><header class="production-board-head"></header><input id="boardSearch" value="mantido"><div class="production-card" data-key="documento:'+f.late.id+'"></div></section></div>',{url:f.base,runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window,d=w.document;w.setInterval=()=>0;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
const writes=[];w.fetch=async(path,options={})=>{if(options.method==='POST')writes.push({path,data:JSON.parse(options.body)});return fetch(new URL(path,f.base),{...options,headers:{...options.headers,Cookie:'publigraf_session='+f.token}})};
w.open=(...args)=>{w.opened=args};w.publigrafRouter={navigate:page=>w.route=page};w.openDocumentEditor=doc=>w.editor=doc;
for(const file of ['commercial-followup','whatsapp-center'])w.eval(fs.readFileSync('assets/js/'+file+'.js','utf8'));
const $=s=>d.querySelector(s),sleep=()=>new Promise(r=>setTimeout(r,10));
async function until(check){for(let i=0;i<250;i++){if(check())return;await sleep()}throw Error('Timeout '+check.toString())}
function change(sel,value){const n=$(sel);n.value=value;n.dispatchEvent(new w.Event(n.tagName==='INPUT'?'input':'change',{bubbles:true}))}
async function submit(){ $('#crmForm form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await sleep();}
(async()=>{
 await w.CommercialFollowup.decorateBoard($('.budget-board'));
 assert($('[data-crm-launch]').textContent.includes('(1)'));
 const trigger=$('[data-crm-launch]');trigger.focus();trigger.click();await until(()=>$('#crmPanelCount').textContent.includes('3 de 3'));
 assert($('#commercialPanel tbody').textContent.includes('Não iniciada'));
 assert.equal(writes.length,0);assert.equal($('#boardSearch').value,'mantido');
 change('#crmSearch','não existe');assert($('#commercialPanel tbody').textContent.includes('Nenhum acompanhamento'));
 change('#crmSearch','999998888');assert($('#commercialPanel tbody').textContent.includes('Camila'));
 change('#crmSearch','');change('#crmSituation','encerrados');assert($('#commercialPanel tbody').textContent.includes('Nenhum acompanhamento'));
 change('#crmSituation','atrasados');$('#commercialPanel [data-crm-action=painel]').click();await until(()=>$('#crmPanelDetail [data-crm-action=resultado]'));
 assert($('#crmPanelDetail').textContent.includes('120,00'));assert($('#crmPanelDetail details').open);
 $('#crmPanelDetail .crm-actions [data-crm-action=whatsapp]:not(:disabled)').click();await until(()=>$('#waModel'));
 assert.equal($('#waModel').value,'followup1');assert.equal($('#waCommercial'),null);
 $('#waMessage').value='Olá! 😁 ✅ 🛎 📌 🕗\nTexto editado';$('#waOpen').click();await until(()=>$('#waError').textContent.includes('Isso não confirma'));
 assert.equal(new URL(w.opened[0]).searchParams.get('text'),'Olá! 😁 ✅ 🛎 📌 🕗\nTexto editado');$('#whatsappCenter').close();
 $('#crmPanelDetail [data-crm-action=resultado]').click();await until(()=>$('#crmForm')?.open);await submit();assert($('#crmForm [role=alert]').textContent.includes('Selecione'));
 change('#crmForm [name=resultado]','Cliente não respondeu');$('#crmForm [name=observacao]').value='Contato teste';await submit();await until(()=>!$('#crmForm').open);await until(()=>$('#crmPanelDetail').textContent.includes('3 dias úteis'));
 $('#crmPanelDetail [data-crm-action=reagendar]').click();await until(()=>$('#crmForm')?.open);assert.equal($('#crmForm [name=motivo]').value,'');await submit();assert($('#crmForm [role=alert]').textContent.includes('motivo'));
 $('#crmForm [name=data]').value='2099-12-15';$('#crmForm [name=hora]').value='10:00';$('#crmForm [name=motivo]').value='Cliente pediu retorno';await submit();await until(()=>!$('#crmForm').open);await until(()=>$('#crmPanelDetail').textContent.includes('2099'));
 $('#crmPanelDetail [data-crm-action=observacao]').click();await until(()=>$('#crmForm')?.open);$('#crmForm [name=observacao]').value='Nota preservada';await submit();await until(()=>!$('#crmForm').open);await until(()=>$('#crmPanelDetail').textContent.includes('Nota preservada'));
 $('#crmPanelDetail [data-crm-action=encerrar]').click();await until(()=>$('#crmForm')?.open);change('#crmForm [name=motivo]','Outro');await submit();assert($('#crmForm [role=alert]').textContent.includes('justificativa'));
 $('#crmForm [name=observacao]').value='Encerramento de teste';await submit();await until(()=>!$('#crmForm').open);await until(()=>$('#crmPanelDetail').textContent.includes('Acompanhamento concluído'));
 $('#commercialPanel [data-crm-back]').click();change('#crmSituation','encerrados');await until(()=>$('#commercialPanel tbody').textContent.includes('Encerrado'));
 const before=writes.length;$('#commercialPanel [data-crm-refresh]').click();await sleep();$('#commercialPanel [data-crm-close]').click();assert.equal(d.activeElement,trigger);assert.equal($('#boardSearch').value,'mantido');assert.equal(writes.length,before);
 w.CommercialFollowup.openPanel(f.late.id);await until(()=>$('#crmPanelDetail [data-crm-action=abrir]'));$('#crmPanelDetail [data-crm-action=abrir]').click();await until(()=>w.editor);assert.equal(w.editor.id,f.late.id);assert.equal(w.route,'orcamento');
 await w.WhatsAppCenter.open('documento',f.budget.id);await until(()=>$('#waMessage'));
 assert($('#waMessage').value.includes('orçamento solicitado'));$('#waOpen').click();await until(()=>w.opened?.[0]?.includes('whatsapp.com/send'));
 assert.equal(new URL(w.opened[0]).searchParams.get('text'),$('#waMessage').value);$('#whatsappCenter').close();
 // Filter categories on all rows, regardless of display size; no mutation.
 const match=w.CommercialFollowup.matchesPanel;
 assert(match({cliente:'José',numero:'000038',telefone:'(71) 99999-8888',acompanhamento:{estado:'ativo',etapa:1,responsavel_id:'a',situacao:'Hoje',previsto:'2026-10-26'}},{search:'jose',situation:'hoje',owner:'a',step:'1'}));
 assert.equal(writes.filter(x=>x.data.acao==='resultado').length,1);
 console.log('OK: painel/lista/detalhe, filtros, telefone, WhatsApp editado, resultado, reagendamento, observação, encerramento, foco, ID e consultas sem escrita.');
 dom.window.close();
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
