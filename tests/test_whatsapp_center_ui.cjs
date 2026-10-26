const {chromium}=require('playwright'),assert=require('assert/strict'),fs=require('fs');
const f=JSON.parse(process.env.WA_FIXTURE);assert.equal(new URL(f.base).hostname,'127.0.0.1');
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});const context=await b.newContext();
 await context.addCookies([{name:'publigraf_session',value:f.token,url:f.base}]);
 await context.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
 const p=await context.newPage(),errors=[],writes=[];p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});
 await p.goto(f.base+'/clientes');await p.locator('#clientRows tr').first().waitFor();
 const modal=p.locator('#whatsappCenter');const open=async(source,id)=>{await p.evaluate(({source,id})=>WhatsAppCenter.open(source,id),{source,id});await p.locator('#waModel').waitFor({timeout:5000}).catch(async e=>{console.log(await modal.textContent(),errors);throw e});};
 const close=async()=>{await modal.locator('footer [data-close]').click();};
 await p.locator(`[data-wa-id="${f.client}"]`).first().click();await p.locator('#waModel').waitFor();assert.equal(await p.locator('#waModel').inputValue(),'quick');
 assert.equal(await p.locator('#waModel option').count(),1);assert.equal(await p.locator('#waRecord').count(),0);await close();
 await open('documento',f.budget.id);assert.equal(await p.locator('#waModel option').count(),4);
 assert(!(await p.locator('#waMessage').inputValue()).includes('Grátis'));
 await p.locator('#waModel').selectOption('followup1');assert(await p.locator('#waOpen').isDisabled());await close();
 // Read current saved status, never infer ready from a board column.
 await open('documento',f.order.id);assert.equal(await p.locator('#waModel').inputValue(),'ready');assert(!(await p.locator('#waMessage').inputValue()).includes('R$'));
 await p.evaluate(()=>{window.waOpened=[];window.open=(...args)=>window.waOpened.push(args)});
 await p.locator('#waMessage').fill('*Pedido Pronto*\n\nOlá, Igor! Tudo bem? 😁\n\n✅ O pedido nº *000038* está disponível para retirada!\n\n🛎 *Itens:*\n📌 1x Panfletos Personalizados - Tam.: 10x14 cm - Couchê 90g - 4x0 Cores\n\n🕗 Nosso horário de funcionamento é de Segunda a Sábado, das 9h às 18h.');await p.locator('#waOpen').click();
 const args=await p.evaluate(()=>waOpened[0]);assert.equal(new URL(args[0]).hostname,'web.whatsapp.com');assert.equal(new URL(args[0]).searchParams.get('phone'),'5571999998888');assert.equal(new URL(args[0]).searchParams.get('text'),'*Pedido Pronto*\n\nOlá, Igor! Tudo bem? 😁\n\n✅ O pedido nº *000038* está disponível para retirada!\n\n🛎 *Itens:*\n📌 1x Panfletos Personalizados - Tam.: 10x14 cm - Couchê 90g - 4x0 Cores\n\n🕗 Nosso horário de funcionamento é de Segunda a Sábado, das 9h às 18h.');assert.equal(args[2],'noopener,noreferrer');
 fs.mkdirSync('captures',{recursive:true});
 for(const width of [1366,390])for(const theme of ['light','dark']){
  await p.setViewportSize({width,height:768});await p.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  assert(await modal.evaluate(d=>{const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth}));
  await modal.screenshot({path:`captures/whatsapp-${width}-${theme}.png`});
 }
 await close();await p.setViewportSize({width:1366,height:768});
 // Phone errors block links. Responses are intercepted in this isolated browser only.
 for(const phone of ['', '123']){
  await p.route('**/api/clientes/'+f.client,async route=>{const response=await route.fetch();const data=await response.json();data.whatsapp=phone;data.telefone='';await route.fulfill({json:data})});
  await open('cliente',f.client);assert(await p.locator('#waOpen').isDisabled());assert((await p.locator('.wa-phone-error').textContent()).includes(phone?'inválido':'não possui'));await close();await p.unroute('**/api/clientes/'+f.client);
 }
 console.log('Modelos, telefones e responsividade OK');
 await p.goto(f.base+'/kanban');const card=p.locator(`.production-card[data-key="documento:${f.order.id}"]`);await card.waitFor();
 await card.locator('[data-wa-source]').click();await p.locator('#waModel').waitFor();assert.equal(await p.locator('#waModel').inputValue(),'ready');await close();
 assert.equal(await p.locator('.production-board').count(),1); // card did not navigate
 await card.locator('[data-wa-source]').focus();await p.keyboard.press('Enter');await p.locator('#waModel').waitFor();await p.keyboard.press('Escape');
 assert.equal(await card.locator('[data-wa-source]').evaluate(n=>n===document.activeElement),true);
 assert.deepEqual(writes,[]);
 // Todas as entradas compartilham o mesmo modal.
 for(const [path,id,model] of [['/orcamentos',f.budget.id,'budget'],['/pedidos',f.order.id,'ready'],['/kanban-orcamentos',f.budget.id,'budget']]){
  await p.goto(f.base+path);const trigger=p.locator('[data-wa-id="'+id+'"]:visible').first();await trigger.waitFor();await trigger.click();await p.locator('#waModel').waitFor();assert.equal(await p.locator('#waModel').inputValue(),model);await close();
 }
 await p.goto(f.base+'/pedidos');await p.locator('.history-item').first().waitFor();await p.evaluate(number=>openOrderDetail(number),f.order.number);
 await p.locator('.order-detail [data-wa-source]').click();await p.locator('#waModel').waitFor();await close();
 await p.locator('#orderDetailEdit').click();await p.locator('#btnCopiarWhatsApp').waitFor();await p.locator('#btnCopiarWhatsApp').click();await p.locator('#waModel').waitFor();assert.equal(await p.locator('#waModel').inputValue(),'ready');await close();
 assert.deepEqual(writes,[]);
 // Início explícito: abrir não significa enviado, resultado ou alteração financeira.
 await open('documento',f.budget.id);await p.evaluate(()=>{window.waOpened=[];window.open=(...args)=>window.waOpened.push(args)});
 await p.locator('#waOpen').click();await p.waitForFunction(()=>document.querySelector('#waError').textContent.includes('Isso não confirma'));
 let tracking=await p.evaluate(async id=>(await(await fetch('/api/comercial/'+id)).json()),f.budget.id);
 assert.equal(tracking.acompanhamento.etapa,0);assert.equal(tracking.historico.length,1);await close();
 await p.goto(f.base+'/dashboard');await p.locator('#commercialDashboard tbody tr').first().waitFor();
 assert((await p.locator('#commercialDashboard').textContent()).includes('Aguardar'));
 assert((await p.locator('#commercialDashboard').textContent()).includes('Atrasado'));
 for(const width of [1366,390])for(const theme of ['light','dark']){
  await p.setViewportSize({width,height:768});await p.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  await p.locator('#commercialDashboard').scrollIntoViewIfNeeded();
  assert(await p.locator('#commercialDashboard').evaluate(d=>d.scrollWidth<=d.clientWidth));
  await p.locator('#commercialDashboard').screenshot({path:`captures/retornos-${width}-${theme}.png`});
 }
 await p.setViewportSize({width:1366,height:768});
 await p.locator('#commercialDashboard [data-crm-action=reagendar][data-crm-id="'+f.budget.id+'"]').click();
 await p.locator('#crmForm [type=submit]').click();assert((await p.locator('#crmForm [role=alert]').textContent()).includes('observação'));
 assert.equal(await p.locator('#crmForm [name=motivo]').inputValue(),'');await p.locator('#crmForm header [data-close]').click();
 await p.reload();await p.locator('#commercialDashboard [data-crm-action=abrir][data-crm-id="'+f.budget.id+'"]').click();await p.locator('#commercialEditor').waitFor();
 await p.waitForFunction(()=>document.querySelector('#commercialEditor')?.textContent.includes('Próximo retorno'));await p.locator('#commercialEditor [data-crm-action=encerrar]').click();
 await p.locator('#crmForm select').selectOption('Outro');await p.locator('#crmForm textarea').fill('Encerramento em teste isolado');await p.locator('#crmForm [type=submit]').click();await p.locator('#crmForm').waitFor({state:'hidden'});
 await p.waitForFunction(()=>document.querySelector('#commercialEditor').textContent.includes('Encerramento manual'));
 // Etapa atrasada: resultado obrigatório, campo vazio, mensagem correta e próxima etapa.
 await p.goto(f.base+'/dashboard');const row=p.locator('#commercialDashboard tr').filter({has:p.locator('[data-crm-id="'+f.late.id+'"]')});
 await row.locator('[data-crm-action=whatsapp]').click();await p.locator('#waModel').waitFor();assert.equal(await p.locator('#waModel').inputValue(),'followup1');await close();
 await row.locator('[data-crm-action=resultado]').click();assert.equal(await p.locator('#crmForm textarea').inputValue(),'');
 await p.locator('#crmForm [type=submit]').click();assert((await p.locator('#crmForm [role=alert]').textContent()).includes('Selecione o resultado'));
 await p.locator('#crmForm select').selectOption('Cliente não respondeu');await p.locator('#crmForm [type=submit]').click();assert((await p.locator('#crmForm [role=alert]').textContent()).includes('observação'));
 await p.locator('#crmForm textarea').fill('Contato sem resposta, teste isolado');await p.locator('#crmForm [type=submit]').click();await p.locator('#crmForm').waitFor({state:'hidden'});
 await p.waitForFunction(id=>[...document.querySelectorAll('#commercialDashboard tr')].find(r=>r.querySelector('[data-crm-id="'+id+'"]'))?.textContent.includes('3 dias úteis'),f.late.id);
 await row.locator('[data-crm-action=whatsapp]').click();await p.locator('#waModel').waitFor();assert.equal(await p.locator('#waModel').inputValue(),'followup3');await close();
 // Movimento intencional exclusivamente no banco temporário, depois da checagem de somente leitura.
 await p.goto(f.base+'/kanban-orcamentos');const bc=p.locator('.production-card[data-key="documento:'+f.budget.id+'"]');await bc.waitFor();
 const target=p.locator('[data-production-column="Aprovado"]');
 await bc.dragTo(target);
 await p.waitForFunction(id=>document.querySelector('[data-production-column="Aprovado"] .production-card[data-key="documento:'+id+'"]'),f.budget.id);
 const saved=await p.evaluate(async id=>(await(await fetch('/api/documentos')).json()).find(d=>d.id===id),f.budget.id);assert.equal(saved.status,'Aprovado');
 assert.deepEqual(errors,[]);await b.close();console.log('UI: Clientes, modelos separados, acompanhamento, leitura atual, telefone, edição, link sem envio, temas, mobile e Kanban OK');
})().catch(e=>{console.error(e);process.exit(1)});
