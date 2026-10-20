/* Integração com servidor SQLite temporário; recusa qualquer endereço de produção.
   LINEAR_FIXTURE contém base/token/produtos do servidor isolado. */
const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const fixture=JSON.parse(fs.readFileSync(process.env.LINEAR_FIXTURE||'/tmp/inova-linear-fixture.json','utf8'));
assert.equal(new URL(fixture.base).hostname,'127.0.0.1');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addCookies([{name:'publigraf_session',value:fixture.token,url:fixture.base}]);
 await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.base?route.continue():route.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 const request=async(path,body,method='POST')=>{
  const response=await context.request.fetch(fixture.base+path,{method,data:body});assert(response.ok(),await response.text());return response.json();
 };
 await page.goto(fixture.base+'/produtos');
 await page.locator('#catalogForm [name=nome]').fill('Tecido configurável');
 await page.locator('[name=unidade_venda]').selectOption('metro_linear');
 await page.locator('[name=largura_faixa_cm]').fill('60');
 await page.locator('[name=preco_padrao]').fill('150');
 assert((await page.locator('.standard-price-label').textContent()).includes('metro linear'));
 const created=page.waitForResponse(r=>r.url().endsWith('/api/produtos')&&r.request().method()==='POST');
 await page.locator('#catalogForm [type=submit]').click();const product=await (await created).json();
 await page.locator(`.catalog-item[data-id="${product.id}"] [data-action=edit]`).click();
 assert.equal(product.largura_faixa_cm,60);
 await page.waitForFunction(()=>document.querySelector('[name=largura_faixa_cm]')?.value==='60');
 await page.locator('[name=largura_faixa_cm]').fill('28');
 const edited=page.waitForResponse(r=>r.url().endsWith('/api/produtos/'+product.id)&&r.request().method()==='PUT');
 await page.locator('#catalogForm [type=submit]').click();assert.equal((await (await edited).json()).largura_faixa_cm,28);
 await page.goto(fixture.base+'/orcamentos');await page.locator('#btnNovo').click();
 await page.locator('#cNome').fill('Conferência isolada');await page.locator('#addItemBtn').click();
 await page.waitForSelector('#productSuggestions option[value="Faixa A"]',{state:'attached'});
 const row=page.locator('#itemsBody .item-main-row').first(), panel=page.locator('#itemsBody .item-measure-row').first();
 await row.locator('.desc').fill('Faixa A');
 assert.equal(await panel.locator('.width-cm').inputValue(),'27');assert(await panel.locator('.width-cm').evaluate(n=>n.readOnly));
 assert.equal(await row.locator('.measure-toggle').isVisible(),false);
 assert.equal(await panel.locator('.minimum-field').isVisible(),false);
 for(const [length,quantity,total] of [[20,1,18],[50,1,45],[100,1,90],[200,1,180],[20,3,54],[20.555,3,55.50]]){
  await panel.locator('.height-cm').fill(String(length));await row.locator('.qtd').fill(String(quantity));
  assert((await row.locator('.total-cell').textContent()).includes(total.toFixed(2).replace('.',',')));
 }
 const saved=page.waitForResponse(r=>r.url().endsWith('/api/documentos')&&r.request().method()==='POST');
 await page.locator('#btnSalvar').click();let doc=await (await saved).json();
 assert.equal(doc.total,55.50);assert.equal(doc.items[0].largura_faixa_cm,27);assert(doc.items[0].id);
 // Catálogo muda; documento reaberto deve conservar a faixa e o preço usados.
 const a=fixture.products[0];await request('/api/produtos/'+a.id,{...a,largura_faixa_cm:60,preco_padrao:200},'PUT');
 await page.reload();await page.waitForSelector('body:not(.auth-pending)');
 await page.evaluate(d=>window.openDocumentEditor(d),doc);
 assert.equal(await panel.locator('.width-cm').inputValue(),'27');assert.equal(await panel.locator('.rate-m2').inputValue(),'90');
 const resaved=page.waitForResponse(r=>r.url().endsWith('/api/documentos')&&r.request().method()==='POST');
 await page.locator('#btnSalvar').click();doc=await (await resaved).json();assert.equal(doc.items[0].largura_faixa_cm,27);
 await page.locator('#btnDuplicar').click();await page.locator('#convertBudgetDialog input').fill('2099-12-31');
 const converted=page.waitForResponse(r=>r.url().includes('/converter-pedido')&&r.request().method()==='POST');
 await page.locator('#convertBudgetDialog button[value=confirmar]').click();const order=await (await converted).json();
 assert.equal(order.tipo,'Pedido');assert.equal(order.items[0].largura_faixa_cm,27);assert.equal(order.total,55.50);
 await page.evaluate(()=>{window.print=()=>{};});
 await page.locator('#btnImprimir').click();assert((await page.locator('#printReceipt').textContent()).includes('27 × 20.555 cm'));
 await page.pdf({path:'/tmp/inova-linear-order.pdf',format:'A4'});
 const pdfText=execFileSync('pdftotext',['/tmp/inova-linear-order.pdf','-'],{encoding:'utf8'});
 assert(pdfText.includes('Metro linear'));assert(pdfText.includes('55,50'));assert(pdfText.includes('27 × 20.555'));
 for(const width of [1440,390])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:1000});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  await panel.scrollIntoViewIfNeeded();assert(await panel.locator('.height-cm').isVisible());
  await page.screenshot({path:`/tmp/inova-linear-${width}-${theme}.png`});
 }
 // Outra largura/valor e as modalidades antigas no mesmo formulário.
 await page.setViewportSize({width:1440,height:1000});
 await row.locator('.desc').fill('Faixa B');await panel.locator('.height-cm').fill('50');await row.locator('.qtd').fill('2');
 assert.equal(await panel.locator('.width-cm').inputValue(),'60');assert((await row.locator('.total-cell').textContent()).includes('150,00'));
 await row.locator('.desc').fill('Metro antigo');await row.locator('.qtd').fill('3');assert(!await panel.isVisible());assert((await row.locator('.total-cell').textContent()).includes('270,00'));
 await row.locator('.desc').fill('Banner');await panel.locator('.width-cm').fill('50');await panel.locator('.height-cm').fill('50');await row.locator('.qtd').fill('3');
 assert((await row.locator('.total-cell').textContent()).includes('75,00'));assert(!await panel.locator('.width-cm').evaluate(n=>n.readOnly));
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: cadastro/edição, exemplos, decimais, documento salvo/reaberto/convertido, catálogo alterado, PDF, celular/temas e regressões Metro/m².');
})().catch(error=>{console.error(error);process.exit(1)});
