/* Navegador com APIs isoladas: nunca envia gravações ao ambiente publicado. */
const {chromium} = require('playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), base = process.env.THEME_TEST_URL || 'https://inova.test';
const day = '2026-10-15';
const user = {id:'u1',nome:'Alice',perfil:'administrador',login:'alice',ativo:true};
const dashboard = {por_status:[],produtos_mais_vendidos:[],vendas_por_vendedor:[],recebimentos_ultimos_7_dias:[],
  valor_pedidos_total:50,vendas_rapidas_total:20,total_vendido:70,pago_total:70,valores_a_receber:0,meta_diaria:1000};
const row = (index) => ({id:index===0?'q1':'d'+index,numero:index+1,origem:index===0?'venda_rapida':'documento',
  cliente:'Cliente '+index,descricao:'Banner '+index,forma:index%2?'Dinheiro':'PIX',valor:10,
  responsavel_id:index%2?'u2':'u1',responsavel_nome:index%2?'Bruno':'Alice',data_financeira:day,
  registrado_em:`${day}T${String(8+Math.floor(index/60)).padStart(2,'0')}:${String(index%60).padStart(2,'0')}:15-03:00`,
  horario:`${String(8+Math.floor(index/60)).padStart(2,'0')}:${String(index%60).padStart(2,'0')}:15`,data_registro:day,data_divergente:false});
let rows=[row(0),row(1),{...row(2),registrado_em:null,horario:null,responsavel_id:null,responsavel_nome:null},
  {...row(3),registrado_em:'2026-10-16T01:10:15-03:00',horario:'01:10:15',data_registro:'2026-10-16',data_divergente:true}];
let calls=0, detailCalls=0, denied=false, requestedDays=[], requestedStatuses=[];
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN || '/tmp/inova-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Tokyo'});
  await context.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname!==new URL(base).hostname)return route.abort();
    if(u.pathname.startsWith('/api/')){
      assert.equal(route.request().method(),'GET','Consulta não grava');
      let result=[];
      if(u.pathname==='/api/auth/me')result=user;
      if(u.pathname==='/api/pedidos/structured')result={id:'structured',numero:'000900',status:'Produção',cliente_nome:'Cliente estruturado',total:100,saldo:0,itens:[],historico:[]};
      if(u.pathname==='/api/vendas-rapidas/q1/pagamentos')result=[{valor:10,forma_pagamento:'PIX',data_pagamento:day}];
      if(u.pathname==='/api/dashboard')result=dashboard;
      if(u.pathname==='/api/dashboard/detalhes'){detailCalls++;result={itens:[]};}
      if(u.pathname==='/api/dashboard/recebimentos'){
        calls++;requestedDays.push(u.searchParams.get('dia'));requestedStatuses.push(u.searchParams.get('status'));
        if(denied)return route.fulfill({status:401,json:{error:{message:'Não autenticado'}}});
        result={dia:u.searchParams.get('dia'),total:rows.reduce((s,r)=>s+r.valor,0),quantidade:rows.length,itens:rows};
      }
      if(u.pathname==='/api/agenda-entregas/hoje')result={data:day,pedidos:[],quantidade:0};
      if(u.pathname==='/api/pedidos'||u.pathname==='/api/clientes'||u.pathname==='/api/produtos')result={dados:[],total:0,pagina:1,total_paginas:1};
      return route.fulfill({json:result});
    }
    if(process.env.THEME_TEST_URL)return route.continue();
    const file=u.pathname.startsWith('/assets/')?path.join(root,u.pathname):path.join(root,'orcamento-publigraf.html');
    return route.fulfill({body:fs.readFileSync(file),contentType:file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html'});
  });
  const page=await context.newPage(), errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
  await page.clock.install({time:new Date('2026-10-16T02:59:59Z')});
  await page.clock.setFixedTime(new Date('2026-10-16T02:59:59Z'));
  await page.goto(base+'/dashboard');
  const button=page.locator('[data-dashboard-detail="recebido"] [data-receipts-button]').first();
  await button.waitFor();
  await page.locator('#dashStart').fill(day);await page.locator('#dashEnd').fill(day);await page.locator('#dashApply').click();
  await button.click();
  const dialog=page.locator('#receiptsConference'), body=dialog.locator('tbody');
  await page.waitForFunction(()=>document.querySelectorAll('#receiptsConference tbody tr').length===4);
  assert.equal(calls,1);assert.equal(detailCalls,0);assert.equal(requestedDays.at(-1),day);
  assert((await dialog.textContent()).includes('Total geral do dia: R$ 40,00'));
  assert((await body.textContent()).includes('Horário não registrado'));
  assert((await body.textContent()).includes('Responsável não registrado'));
  assert((await body.textContent()).includes('Registrado em 16/10/2026'));
  assert((await body.locator('tr').first().textContent()).includes('08:00:15'));
  await dialog.locator('[data-sort]').click();
  assert((await body.locator('tr').first().textContent()).includes('01:10:15'));
  assert((await body.locator('tr').last().textContent()).includes('Horário não registrado'));
  await dialog.locator('[data-actor]').selectOption('u2');assert.equal(await body.locator('tr').count(),2);
  assert((await dialog.locator('[data-summary]').textContent()).includes('Subtotal dos resultados: R$ 20,00'));
  assert((await dialog.locator('[data-summary]').textContent()).includes('Total geral do dia: R$ 40,00'));
  await dialog.locator('[data-method]').selectOption('PIX');assert.equal(await body.locator('tr').count(),0);
  await dialog.locator('[data-actor]').selectOption('');await dialog.locator('[data-method]').selectOption('');
  await dialog.locator('[data-search]').fill('Cliente 1');assert.equal(await body.locator('tr').count(),1);
  await page.evaluate(()=>{window.openOrderDetail=n=>{window.testOrder=n;};});
  await body.locator('button').click();assert.equal(await page.evaluate(()=>window.testOrder),2);
  // Botão por teclado dispara só a consulta nova; clique original permanece.
  const before=calls;await button.focus();await page.keyboard.press('Enter');
  await page.waitForFunction(n=>document.querySelectorAll('#receiptsConference tbody tr').length===n,4);
  assert.equal(calls,before+1);assert.equal(detailCalls,0);
  await dialog.locator('[data-origin]').selectOption('Venda rápida');assert.equal(await body.locator('tr').count(),1);
  await page.evaluate(()=>{window.openQuickSalePayments=id=>{window.testSale=id;};});
  await body.locator('button').click();assert.equal(await page.evaluate(()=>window.testSale),'q1');
  await page.locator('[data-dashboard-detail="recebido"]').first().locator('b').click();
  await page.waitForSelector('#dashboardMetricDetails');assert.equal(detailCalls,1);
  // Intervalo do card e hoje em São Paulo, apesar do navegador em Tóquio.
  await page.locator('#dashStart').fill('2026-10-01');await page.locator('#dashEnd').fill('2026-10-31');await page.locator('#dashApply').click();
  rows=Array.from({length:180},(_,i)=>row(i));await button.click();
  await page.waitForFunction(()=>document.querySelectorAll('#receiptsConference tbody tr').length===180);
  assert.equal(requestedDays.at(-1),day);assert((await dialog.locator('[data-scope-note]').textContent()).includes('total próprio'));
  for(const width of [1440,768,390]){
    await page.setViewportSize({width,height:1000});
    for(const theme of ['light','dark']){
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      const layout=await dialog.evaluate(n=>({width:n.getBoundingClientRect().width,screen:innerWidth,
        scroll:n.querySelector('.receipts-scroll').scrollHeight>n.querySelector('.receipts-scroll').clientHeight,
        sticky:getComputedStyle(n.querySelector('th')).position,color:getComputedStyle(n).color,bg:getComputedStyle(n).backgroundColor}));
      assert(layout.width<=layout.screen);assert(layout.scroll);assert.equal(layout.sticky,'sticky');assert.notEqual(layout.color,layout.bg);
      await body.locator('tr').last().scrollIntoViewIfNeeded();assert(await body.locator('tr').last().isVisible());
      if(process.env.THEME_SCREENSHOTS)await page.screenshot({path:path.join(process.env.THEME_SCREENSHOTS,`receipts-${width}-${theme}.png`)});
    }
  }
  rows=[];await dialog.locator('[data-day]').fill('2026-10-14');await page.waitForFunction(()=>document.querySelector('#receiptsConference [data-feedback]').textContent.includes('Nenhum recebimento encontrado'));
  denied=true;await dialog.locator('[data-day]').fill('2026-10-13');await page.waitForFunction(()=>document.querySelector('#receiptsConference [data-feedback]').textContent.includes('Não foi possível'));
  assert.equal(await body.locator('tr').count(),0);
  denied=false;rows=[row(0)];await page.reload();await button.click();await page.waitForFunction(()=>document.querySelectorAll('#receiptsConference tbody tr').length===1);
  await dialog.locator('[data-close]').click();
  await page.locator('#dashStatusFilter').selectOption('Produção');await button.click();
  await page.waitForFunction(()=>document.querySelectorAll('#receiptsConference tbody tr').length===1);
  assert.equal(requestedStatuses.at(-1),'Produção');
  // Executa os fluxos reais de abertura com APIs isoladas.
  await body.locator('button').click();await page.waitForSelector('#quickSaleAction');
  assert.equal(new URL(page.url()).pathname,'/venda-rapida');
  assert((await page.locator('#quickSaleAction').textContent()).includes('PIX'));
  rows=[{...row(0),id:'structured',origem:'pedido_estruturado',numero:'000900'}];
  await page.goto(base+'/dashboard');await button.click();await page.waitForFunction(()=>document.querySelectorAll('#receiptsConference tbody tr').length===1);
  await body.locator('button').click();await page.waitForSelector('#productionOrderDialog[open]');
  assert.equal(new URL(page.url()).pathname,'/kanban');
  assert((await page.locator('#productionOrderDialog').textContent()).includes('000900'));
  assert.deepEqual(errors,[]);await browser.close();
  console.log('OK: clique/teclado sem duplicar, dia/fuso, intervalo, ordenação, busca, filtros, subtotal, links, 180 recebimentos, temas, celular, vazio, 401 e F5.');
})().catch(error=>{console.error(error);process.exit(1)});
