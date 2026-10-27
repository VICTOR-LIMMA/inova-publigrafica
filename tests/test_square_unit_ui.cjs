const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict');
const fixture=JSON.parse(fs.readFileSync(process.env.SQUARE_UNIT_FIXTURE,'utf8'));
assert.equal(new URL(fixture.base).hostname,'127.0.0.1');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1366,height:768}});
 await context.addCookies([{name:'publigraf_session',value:fixture.token,url:fixture.base}]);
 await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.base?route.continue():route.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
 await page.goto(fixture.base+'/produtos');
 await page.locator('[name=unidade_venda]').selectOption('metro_quadrado_unitario');
 assert((await page.locator('.standard-price-label').textContent()).includes('Preço por m²'));
 assert((await page.locator('.product-minimum-field label').textContent()).includes('por unidade'));
 await page.goto(fixture.base+'/orcamentos');await page.locator('#btnNovo').click();await page.locator('#cNome').fill('Teste temporário');
 await page.locator('#addItemBtn').click();
 const row=page.locator('#itemsBody .item-main-row').first(),panel=page.locator('#itemsBody .item-measure-row').first();
 await page.waitForSelector('#productSuggestions option[value="Peça sob medida"]',{state:'attached'});
 await row.locator('.desc').fill('Peça sob medida');
 assert.equal(await row.locator('.measure-toggle').isVisible(),false);
 assert.equal(await panel.locator('.minimum-field input').inputValue(),'69.9');
 for(const [w,h,q,amount] of [[40,60,1,'69,90'],[40,60,10,'699,00'],[100,100,10,'1.000,00'],[5,5,100,'6.990,00']]){
  await panel.locator('.width-cm').fill(String(w));await panel.locator('.height-cm').fill(String(h));await row.locator('.qtd').fill(String(q));
  assert((await row.locator('.total-cell').textContent()).includes(amount));
 }
 await panel.locator('.width-cm').fill('40');await panel.locator('.height-cm').fill('60');await row.locator('.qtd').fill('10');
 const saved=page.waitForResponse(r=>r.url().endsWith('/api/documentos')&&r.request().method()==='POST');
 await page.locator('#btnSalvar').click();let doc=await (await saved).json();
 assert.equal(doc.items[0].valor,69.9);assert.equal(doc.total,699);
 await page.reload();await page.waitForSelector('body:not(.auth-pending)');
 await page.evaluate(d=>window.openDocumentEditor(d),doc);
 assert.equal(await panel.locator('.width-cm').inputValue(),'40');
 assert((await row.locator('.total-cell').textContent()).includes('699,00'));
 await page.evaluate(()=>{window.print=()=>{}});await page.locator('#btnImprimir').click();
 const printed=await page.locator('#printReceipt').textContent();
 assert(printed.includes('Metro quadrado por unidade'));assert(printed.includes('69,90'));assert(printed.includes('699,00'));
 const wa=await page.evaluate(()=>window.WhatsAppCenter);
 assert(wa);
 const message=await page.evaluate(d=>window.WhatsAppCenter.message('budget',d,{nome:'Cliente temporário'},['Pix']),doc);
 assert(message.includes('Metro quadrado por unidade'));assert(message.includes('699,00'));
 for(const width of [1366,390])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:768});await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  assert(await panel.locator('.height-cm').isVisible());
 }
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: catálogo, valores, reabertura, impressão, WhatsApp, celular e dois temas.');
})().catch(error=>{console.error(error);process.exit(1)});
