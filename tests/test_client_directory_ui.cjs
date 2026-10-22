const {chromium}=require('playwright'),fs=require('fs'),assert=require('assert/strict');
const f=JSON.parse(fs.readFileSync(process.env.DIRECTORY_FIXTURE,'utf8'));assert.equal(new URL(f.base).hostname,'127.0.0.1');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1546,height:1020}});await context.addCookies([{name:'publigraf_session',value:f.token,url:f.base}]);
 await context.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
 const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const rows=p.locator('#clientRows tr'),editor=p.locator('#clientEditor');
 const wait=()=>p.waitForFunction(()=>document.querySelector('#clientDirectory')?.getAttribute('aria-busy')==='false');
 const total=async n=>{await wait();assert.equal((await p.locator('[data-summary=clientes]').textContent()).trim(),String(n));};
 await p.goto(f.base+'/clientes');await total(60);assert.equal(await rows.count(),25);assert.equal(await editor.count(),0);
 assert((await p.locator('[data-summary=pendencias]').textContent()).includes('200,00'));assert((await p.locator('[data-summary=credito_disponivel]').textContent()).includes('300,00'));
 // Modal compacto: temas, notebook, zoom equivalente a 125% e viewport com teclado.
 await p.locator('#clientNew').click();
 for(const [width,height,theme,label] of [[1440,1000,'light','claro'],[1440,1000,'dark','escuro'],[1366,768,'dark','notebook'],[1093,614,'light','zoom125'],[390,844,'dark','celular'],[390,460,'light','teclado']]){
  await p.setViewportSize({width,height});await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  const geometry=await editor.evaluate(d=>{const r=d.getBoundingClientRect(),b=d.querySelector('.client-editor-body'),f=d.querySelector('footer').getBoundingClientRect(),h=d.querySelector('header').getBoundingClientRect(),toggle=d.querySelector('.client-active-switch span').getBoundingClientRect();return {fits:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,footer:f.bottom<=innerHeight,header:h.top>=0,overflow:d.scrollWidth>d.clientWidth,tw:toggle.width,th:toggle.height,sections:b.querySelectorAll('section').length};});
  assert(geometry.fits&&geometry.footer&&geometry.header&&!geometry.overflow,JSON.stringify(geometry));assert.equal(geometry.tw,36);assert.equal(geometry.th,20);assert.equal(geometry.sections,3);
  await editor.locator('[name=ativo]').focus();await p.keyboard.press('Space');assert.equal(await editor.locator('[name=ativo]').isChecked(),false);await p.keyboard.press('Space');assert.equal(await editor.locator('[name=ativo]').isChecked(),true);
  fs.mkdirSync('captures',{recursive:true});await editor.screenshot({path:`captures/modal-${label}.png`});
 }
 await p.keyboard.press('Escape');await p.setViewportSize({width:1546,height:1020});
 // Compare the complete page in both themes and mobile; no horizontal overflow.
 for(const width of [1546,1100,390])for(const theme of ['dark','light']){
  await p.setViewportSize({width,height:1020});await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await p.screenshot({path:`/tmp/client-directory-${width}-${theme}.png`,fullPage:false});
 }
 await p.setViewportSize({width:1546,height:1020});await p.locator('#clientSize').selectOption('10');await wait();assert.equal(await rows.count(),10);
 await p.locator('#clientNext').click();await wait();assert((await p.locator('#clientRange').textContent()).includes('11–20'));
 await p.locator('#clientNew').click();assert(await editor.isVisible());await editor.locator('[name=nome]').fill('Não salvar');await p.keyboard.press('Escape');assert(!(await editor.isVisible()));assert((await p.locator('#clientRange').textContent()).includes('11–20'));assert.equal(await p.locator('#clientNew').evaluate(n=>n===document.activeElement),true);
 await rows.first().locator('summary').click();await rows.first().locator('[data-client-action=edit]').click();await editor.locator('[name=nome]').fill('Cliente 10 editado');await editor.locator('[type=submit]').click();await editor.waitFor({state:'hidden'});await wait();assert(!(await editor.isVisible()));assert((await p.locator('#clientRange').textContent()).includes('11–20'));
 const record=await p.evaluate(async()=>{const d=await(await fetch('/api/clientes?busca=Cliente%2010')).json();return d.dados[0]});assert.equal(record.endereco,'Endereço preservado');assert.equal(record.cidade,'Salvador');
 // Form errors preserve input and page; successful double click sends once.
 await p.locator('#clientNew').click();await editor.locator('[name=nome]').fill('Novo teste');await editor.locator('[name=documento]').fill('123');await editor.locator('[type=submit]').click();await editor.locator('[role=alert]').filter({hasText:/./}).waitFor();assert.equal(await editor.locator('[name=nome]').inputValue(),'Novo teste');await editor.locator('[name=documento]').fill('');
 let posts=0;p.on('request',r=>{if(r.url()===f.base+'/api/clientes'&&r.method()==='POST')posts++});
 await editor.locator('[type=submit]').evaluate(b=>{b.click();b.click()});await wait();await editor.waitFor({state:'hidden'});assert.equal(posts,1);await total(61);
 // Search debounces without blur, filter before paging, inclusive limits.
 await p.locator('#clientSearch').fill('Cliente 00');await p.waitForFunction(()=>document.querySelector('[data-summary=clientes]')?.textContent==='1');assert.equal(await rows.count(),1);
 await p.locator('[data-situation=pendencias]').click();await total(1);assert((await rows.first().textContent()).includes('+R$'));
 await p.locator('[data-situation=credito]').click();await total(1);await rows.first().locator('summary').click();await rows.first().locator('[data-client-action=edit]').click();await editor.waitFor({state:'visible'});await p.keyboard.press('Escape');
 await p.locator('#clientMore').click();await p.locator('[name=minimo]').fill('200');await p.locator('#clientValueFilters [type=submit]').click();await total(1);
 await p.locator('[name=maximo]').fill('100');await p.locator('#clientValueFilters [type=submit]').click();assert((await p.locator('.client-filter-error').textContent()).includes('mínimo'));
 await p.locator('#clientClear').click();await total(61);assert.equal(await p.locator('#clientSize').inputValue(),'25');assert.equal(await p.locator('#clientSearch').inputValue(),'');
 await p.locator('#clientSize').selectOption('50');await wait();assert.equal(await rows.count(),50);
 await p.locator('#clientStatus').selectOption('inativos');await total(1);assert((await rows.first().textContent()).includes('Cadastro inativo'));assert.equal(await rows.first().locator('[data-client-action=inactive]').count(),0);await rows.first().locator('summary').click();await rows.first().locator('[data-client-action=edit]').click();await editor.waitFor({state:'visible'});assert.equal(await editor.locator('[name=ativo]').isChecked(),false);await p.keyboard.press('Escape');
 await p.locator('#clientClear').click();await total(61);
 // Current extrato and manual credit updates the directory totals without financial duplication.
 await p.locator(`[data-client-balance="${f.client}"]`).click();const balance=p.locator('#clientBalanceDialog');await balance.locator('[data-mode=adicao]').click();await balance.locator('[name=valor]').fill('50');await balance.locator('[name=motivo]').fill('Teste de atualização');await balance.locator('[type=submit]').click();await p.waitForFunction(()=>document.querySelector('[data-summary=credito_disponivel]')?.textContent.includes('350,00'));await balance.locator('[data-close]').click();
 // Inactivation preserves records and query.
 await rows.first().locator('summary').click();p.once('dialog',d=>d.accept());await rows.first().locator('[data-client-action=inactive]').click();await p.waitForFunction(()=>document.querySelector('#clientRows tr')?.textContent.includes('Cadastro inativo'));await wait();assert((await rows.first().textContent()).includes('Cadastro inativo'));
 // Error is not disguised as zero; retry recovers.
 await p.route('**/api/clientes?painel=1*',r=>r.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:{message:'Falha simulada'}})}));
 await p.locator('#clientSort').selectOption('credito_desc');await p.locator('#clientRetry').waitFor();assert.equal(await p.locator('[data-summary=pendencias]').textContent(),'—');await p.unroute('**/api/clientes?painel=1*');await p.locator('#clientRetry').click();await total(61);
 // Mobile dialog and keyboard focus remain inside the native modal.
 await p.setViewportSize({width:390,height:844});await p.locator('#clientNew').click();for(let i=0;i<16;i++)await p.keyboard.press('Tab');assert(await editor.evaluate(d=>d.contains(document.activeElement)));await p.screenshot({path:'/tmp/client-directory-modal-mobile.png'});await p.keyboard.press('Escape');
 await p.reload();await total(61);
 await context.addCookies([{name:'publigraf_session',value:f.vendor,url:f.base}]);await p.goto(f.base+'/clientes');await total(61);await p.locator(`[data-client-balance="${f.client}"]`).click();await balance.locator('[data-mode=uso]').waitFor();assert.equal(await balance.locator('[data-mode=adicao]').count(),0);await balance.locator('[data-close]').click();
 await p.setViewportSize({width:1546,height:1020});await p.goto(f.base+'/produtos');await p.locator('#catalogForm').waitFor();assert.equal(await p.locator('#clientDirectory').count(),0);await p.goto(f.base+'/categorias');await p.locator('#catalogForm').waitFor();assert.equal(await p.locator('#clientDirectory').count(),0);
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: layout, filtros, totais, paginação, modal, erros, campos preservados, crédito, inativação, teclado, temas, F5, permissões e catálogos.');
})().catch(e=>{console.error(e);process.exit(1)});
