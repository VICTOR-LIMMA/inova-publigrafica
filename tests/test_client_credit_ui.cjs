const {chromium}=require('playwright'),fs=require('fs'),assert=require('assert/strict');
const f=JSON.parse(fs.readFileSync(process.env.CREDIT_FIXTURE,'utf8'));assert.equal(new URL(f.base).hostname,'127.0.0.1');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
 const c=await browser.newContext({viewport:{width:1440,height:1000}});await c.addCookies([{name:'publigraf_session',value:f.token,url:f.base}]);
 await c.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
 const p=await c.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(f.base+'/clientes');await p.locator('[data-client-balance]').first().click();const d=p.locator('#clientBalanceDialog');
 await d.locator('[data-mode=adicao]').click();await d.locator('[name=valor]').fill('300');await d.locator('[name=motivo]').fill('Crédito manual autorizado');await d.locator('[type=submit]').click();
 await p.waitForFunction(()=>document.querySelector('#clientBalanceDialog .client-balance-totals')?.textContent.includes('+R$'));
 assert((await d.locator('.client-balance-totals').textContent()).includes('100,00'));
 await d.locator('[data-mode=uso]').click();await d.locator('[name=pedido]').selectOption('documento:credito-ui-pedido');await d.locator('[name=valor]').fill('100');await d.locator('[name=motivo]').fill('Quitar parte do pedido');await d.locator('[type=submit]').click();
 await p.waitForFunction(()=>document.querySelector('#clientBalanceDialog tbody')?.textContent.includes('Quitar parte do pedido'));
 assert((await d.locator('.client-balance-totals').textContent()).includes('200,00'));
 for(const width of [1440,390])for(const theme of ['light','dark']){
  await p.setViewportSize({width,height:1000});await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  assert(await d.locator('[data-close]').isVisible());await p.screenshot({path:`/tmp/client-credit-${width}-${theme}.png`});
 }
 await p.reload();await p.locator('[data-client-balance]').first().click();await d.locator('[data-mode=uso]').waitFor();assert((await d.locator('.client-balance-totals').textContent()).includes('200,00'));
 await d.locator('[data-open-order]').click();await p.locator('#orderDetailEdit').click();await p.waitForFunction(()=>document.querySelector('#fCreditoUtilizado')?.textContent.includes('100,00'));
 assert((await p.locator('#fValorRestante').textContent()).includes('100,00'));
 await c.addCookies([{name:'publigraf_session',value:f.vendor,url:f.base}]);await p.goto(f.base+'/clientes');await p.locator('[data-client-balance]').first().click();await d.locator('[data-mode=uso]').waitFor();assert.equal(await d.locator('[data-mode=adicao]').count(),0);assert.equal(await d.locator('[data-mode=ajuste]').count(),0);
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: saldo, crédito manual, utilização, F5, troca de usuário, celular, temas e reabertura do pedido.');
})().catch(e=>{console.error(e);process.exit(1)});
