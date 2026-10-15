/* Integração com servidor e contas temporárias criados por test_shared_access_browser.py. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const base=process.env.INOVA_TEST_URL;
 assert(base?.startsWith('http://127.0.0.1:'),'Somente servidor isolado local');
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/tmp/inova-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
 const errors=[];
 const contexts=[];
 for(const token of [process.env.INOVA_TOKEN_A,process.env.INOVA_TOKEN_B]){
   const ctx=await browser.newContext();
   await ctx.addCookies([{name:'publigraf_session',value:token,url:base}]);
   await ctx.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   contexts.push(ctx);
 }
 const [a,b]=await Promise.all(contexts.map(c=>c.newPage()));
 for(const page of [a,b]){page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);}
 await b.goto(base+'/pedidos');
 await b.waitForSelector('#historyList .document-provenance');
 assert((await b.locator('#historyList').innerText()).includes('Orçamento criado por: A'));
 await b.evaluate(()=>window.openOrderDetail('000001'));
 await b.waitForSelector('#catalogView .document-provenance');
 assert((await b.locator('#catalogView .document-provenance').innerText()).includes('Convertido em pedido por: B'));
 // Comparação por ID, homônimos, desconhecidos e escape contra HTML nos metadados.
 const markup=await b.evaluate(()=>{
   const render=window.publigrafDocumentProvenance;
   const base={tipo:'Pedido',orcamentoOrigemNumero:'1'};
   return [render({...base,criadoPor:{id:'a',nome:'Mesmo'},convertidoPor:{id:'a',nome:'Mesmo'}},true),
     render({...base,criadoPor:{id:'a',nome:'Mesmo'},convertidoPor:{id:'b',nome:'Mesmo'}},true),
     render(base),render({...base,criadoPor:{nome:'<img onerror=x>'}},true)];
 });
 assert.equal(markup[0].match(/Mesmo/g).length,1);assert(markup[0].includes('criado e convertido'));
 assert.equal(markup[1].match(/Mesmo/g).length,2);assert(markup[2].includes('Não registrado'));assert(!markup[3].includes('<img'));
 for(const page of [a,b]){
   await page.goto(base+'/venda-rapida');
   await page.waitForSelector('.quick-sale-row');
   assert.equal(await page.locator('.quick-sale-row').count(),2);
   await page.locator('[data-payments-quick]').first().click();
   await page.waitForSelector('#quickSaleAction .payment-item');
   await page.reload();await page.waitForSelector('.quick-sale-row');
   assert.equal(await page.locator('.quick-sale-row').count(),2);
 }
 const tab=await contexts[1].newPage();await tab.goto(base+'/venda-rapida');await tab.waitForSelector('.quick-sale-row');
 assert.equal(await tab.locator('.quick-sale-row').count(),2);
 // Troca da sessão no mesmo contexto e nova entrada não mantém filtro por autor.
 await contexts[0].clearCookies();await contexts[0].addCookies([{name:'publigraf_session',value:process.env.INOVA_TOKEN_B,url:base}]);
 await a.reload();await a.waitForSelector('.quick-sale-row');assert.equal(await a.locator('.quick-sale-row').count(),2);
 await b.goto(base+'/pedidos');await b.waitForSelector('#historyList .document-provenance');
 for(const width of [1440,390]){
   await b.setViewportSize({width,height:900});
   for(const theme of ['light','dark']){
     await b.evaluate(t=>document.documentElement.setAttribute('data-theme',t),theme);
     const el=b.locator('#historyList .document-provenance').first();assert(await el.isVisible(),'Identificação visível em '+width+' / '+theme);
     assert(await el.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Identificação cabe no histórico');
   }
 }
 // O fluxo real de conversão continua utilizável por B e ignora o duplo clique.
 await b.goto(base+'/orcamentos');
 await b.locator('.history-item[data-id="browser-click"]').click();
 let conversions=0;
 b.on('request',r=>{if(r.url().endsWith('/browser-click/converter-pedido'))conversions++;});
 await b.evaluate(()=>{const button=document.getElementById('btnDuplicar');button.dispatchEvent(new MouseEvent('click'));button.dispatchEvent(new MouseEvent('click'));});
 await b.locator('#convertBudgetDialog input').fill('2099-10-15');
 await b.locator('#convertBudgetDialog button[value="confirmar"]').click();
 await b.waitForFunction(()=>document.getElementById('fTipo').value==='Pedido');
 assert.equal(conversions,1);
 const response=await contexts[1].request.get(base+'/api/documentos');
 const converted=(await response.json()).find(d=>d.id==='browser-click');
 assert.equal(converted.criadoPor.nome,'A');assert.equal(converted.convertidoPor.nome,'B');
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: duas sessões, pagamentos, F5, outra aba, troca de usuário, proveniência por ID, mobile e temas.');
})().catch(e=>{console.error(e);process.exit(1)});
