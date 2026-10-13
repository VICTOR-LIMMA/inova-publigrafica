/* Teste de navegador com APIs simuladas: não grava dados nem credenciais.
   Requer Playwright disponível no ambiente. CHROME_BIN pode indicar o executável.
   THEME_TEST_URL testa os recursos publicados com as mesmas APIs simuladas. */
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const base=process.env.DELIVERIES_TEST_URL||'https://inova.test';
const screenshotDir=process.env.THEME_SCREENSHOTS;
const screenshot=(page,name)=>screenshotDir?page.screenshot({path:path.join(screenshotDir,name+'.png'),fullPage:false}):Promise.resolve();
const user={id:'u1',nome:'Teste local',login:'teste',perfil:'administrador',ativo:true};
const doc={id:'d1',number:31,tipo:'Pedido',data:'2026-10-10',status:'Arte-Final',cliente:{nome:'Cliente de teste',telefone:'71999999999',vendedor:'Teste local'},items:[{id:1,desc:'Banner',qtd:2,valor:50,entregaStatus:'Pendente'}],total:100,subtotal:100,valorPago:50,valorRestante:50,prazoEntrega:'2026-10-20',pagamentos:[{valor:50,forma:'PIX',registradoEm:'2026-10-10T12:00:00Z'}]};
const budget={...doc,id:'d2',number:32,tipo:'Orçamento',status:'Aguardando aprovação'};
const docs=[doc,budget];
const client={id:'c1',nome:'Cliente de teste',telefone:'71999999999',ativo:true,tipo:'fisica'};
const product={id:'p1',nome:'Banner',categoria_nome:'Impressão',unidade_venda:'unidade',preco_padrao:50,ativo:true};
const paged=dados=>({dados,pagina:1,total:dados.length,total_paginas:1});
const financial={resumo:{lancamentos:1,valor_pedidos:100,valor_vendas_rapidas:40,recebido:55,a_receber_periodo:85,a_receber_geral:200},por_forma:[{forma:'PIX',total:55}],dados:[{tipo:'pedido',numero:'000031',data:'2026-10-10',atendimento:'Teste',cliente:'Cliente de teste',descricao:'Banner',situacao:'parcial',formas:['PIX'],pagamentos_periodo:[{data:'2026-10-10',valor:55}],total:100,recebido_filtro:55,saldo:45}],pagina:1,total:1,total_paginas:1};
const dashboard={orcamentos_aprovacao_valor:100,orcamentos_aprovacao_quantidade:1,por_status:[{status:'Arte-Final',total:1}],valor_pedidos_total:50,vendas_rapidas_total:20,total_vendido:70,pago_total:70,valores_a_receber:50,saidas_hoje:10,meta_diaria:1000,pode_editar_meta_diaria:true,recebimentos_ultimos_7_dias:Array.from({length:7},(_,i)=>({data:`2026-10-${String(i+4).padStart(2,'0')}`,total:i*10})),vendas_por_vendedor:[{vendedor:'Teste',total:70}],produtos_mais_vendidos:[{descricao:'Banner',quantidade:2}]};
let orders=[{key:'pedido:s1',source:'pedido',id:'s1',number:33,client:'Cliente',status:'Produção',updated:'1'}];
function data(url){const p=url.pathname;if(p==='/api/notificacoes')return {dados:[...docs.filter(d=>d.tipo==='Pedido').map(d=>({key:'documento:'+d.id,source:'documento',id:d.id,number:d.number,client:d.cliente.nome,status:d.status,updated:d.atualizadoEm||'1'})),...orders]};if(p==='/api/auth/me')return user;if(p==='/api/documentos')return docs;if(p==='/api/pedidos/s1')return {id:'s1',numero:33,status:'Produção',cliente_nome:'Cliente',total:100,saldo:0,itens:[{descricao:'Cartão',quantidade:1,valor_total:100}],historico:[]};if(p.startsWith('/api/pedidos'))return paged([{id:'s1',numero:33,status:'Produção',cliente_nome:'Cliente',total:100,saldo:0}]);if(p==='/api/dashboard')return dashboard;if(p==='/api/dashboard/detalhes')return {dados:[doc],total:1};if(p==='/api/financeiro')return financial;if(p==='/api/financeiro/saidas')return {resumo:{lancamentos:1,total_saidas:10},por_categoria:[{categoria:'Material Loja',total:10}],dados:[{data_saida:'2026-10-10',categoria:'Material Loja',descricao:'Copos',usuario_nome:'Teste',valor:10}],pagina:1,total:1,total_paginas:1};if(p==='/api/clientes')return paged([client]);if(p==='/api/produtos')return paged([product]);if(p==='/api/categorias')return paged([{id:'cat1',nome:'Impressão',ativo:true}]);if(p==='/api/usuarios')return [user];if(p==='/api/documentos-antigos')return [];if(p==='/api/agenda-entregas')return {mes:'2026-10',pedidos:[{data_entrega:'2026-10-20',numero:31,cliente:'Cliente',descricao:'Banner',status:'Arte-Final',total:100,origem:'documento'}]};if(p==='/api/vendas-rapidas')return [{id:'v1',descricao:'Xerox',valor_vendido:20,valor_pago:20,saldo:0,forma_pagamento:'PIX',data_venda:'2026-10-10',vendedor:'Teste'}];return []}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/tmp/inova-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Tokyo'});
 let day='2026-10-13',fail=false,denied=false,todayCalls=0;
 const delivery=(id,number,status='Produção')=>({id,numero:number,origem:'documento',data_entrega:day,status,cliente:'Cliente '+number,descricao:'Banner, Adesivo',total:100,finalizado:status==='Entregue'});
 let deliveries=[delivery('d1',31),delivery('d2',32,'Entregue')];
 const errors=[];
 await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin!==base)return route.abort();
   if(u.pathname.startsWith('/api/')){
     assert.equal(route.request().method(),'GET','Consultar painel e navegar não deve gravar');
     if(u.pathname==='/api/agenda-entregas/hoje'){
       todayCalls++;
       assert.equal(u.search,'','Painel não usa os filtros financeiros');
       if(fail||denied)return route.fulfill({status:denied?401:500,json:{error:{message:'Teste'}}});
       return route.fulfill({json:{data:day,fuso:'America/Sao_Paulo',quantidade:deliveries.length,pedidos:deliveries}});
     }
     if(u.pathname==='/api/agenda-entregas') return route.fulfill({json:{mes:u.searchParams.get('mes'),pedidos:deliveries.filter(d=>!d.finalizado)}});
     return route.fulfill({json:data(u)});
   }
   if(process.env.DELIVERIES_TEST_URL)return route.continue();
   const p=u.pathname.startsWith('/assets/')?path.join(root,u.pathname):path.join(root,'orcamento-publigraf.html');
   return route.fulfill({body:fs.readFileSync(p),contentType:p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'text/html'});
 });
 const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 await page.clock.install({time:new Date('2026-10-13T18:00:00Z')});
 const panel=page.locator('#dashboardDeliveries');
 const count=async n=>page.waitForFunction(n=>document.querySelectorAll('.dashboard-delivery-item').length===n,n);
 const refresh=async()=>{await page.evaluate(()=>document.dispatchEvent(new Event('publigraf:documents-changed')));};
 await page.goto(base+'/dashboard');await count(2);
 assert((await panel.innerText()).includes('13 de outubro de 2026'));
 assert((await panel.innerText()).includes('2 pedidos programados'));
 assert((await panel.innerText()).includes('Total do pedido'));
 assert.equal(await panel.locator('.is-completed').count(),1);
 assert((await panel.locator('.is-completed').innerText()).includes('Concluído'));
 await page.locator('[data-period="30"]').click();await count(2);
 // A mesma identidade repetida não duplica card nem contagem.
 deliveries.push(deliveries[0]);await refresh();await count(2);deliveries.pop();
 // Layout nos dois temas e em desktop/celular, sem sobreposição.
 for(const width of [1920,1440,1100,768,390]){
   await page.setViewportSize({width,height:1000});
   for(const theme of ['light','dark']){
     if(await page.locator('html').getAttribute('data-theme')!==theme) await page.locator('#themeToggle').click();
     await page.clock.fastForward(300);
     const boxes=await page.locator('.dashboard-charts > .dash-chart').evaluateAll(nodes=>nodes.map(n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,scroll:n.scrollWidth,client:n.clientWidth}}));
     assert.equal(boxes.length,3);
     for(const b of boxes){assert(b.x>=0&&b.x+b.w<=width+1);assert(b.scroll<=b.client+1,'Card sem transbordamento horizontal');}
     for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];assert(a.x+a.w<=b.x+1||b.x+b.w<=a.x+1||a.y+a.h<=b.y+1||b.y+b.h<=a.y+1,'Cards separados');}
     if(width===1440)assert(Math.abs(boxes[0].y-boxes[1].y)<2,'Painel ao lado da meta');
     if(width===390)assert(boxes[1].y>=boxes[0].y+boxes[0].h,'Empilhamento móvel');
   }
 }
 await page.setViewportSize({width:1440,height:1000});
 if(process.env.THEME_SCREENSHOTS){await panel.scrollIntoViewIfNeeded();await screenshot(page,'dashboard-deliveries-dark');await page.locator('#themeToggle').click();await page.clock.fastForward(300);await screenshot(page,'dashboard-deliveries-light');}
 console.log('QA: layout finalizado, abrindo pedido');
 await panel.locator('[data-open-today-order="0"]').click();await page.waitForSelector('.order-detail');assert((await page.locator('.order-detail h2').innerText()).includes('000031'));
 await page.goto(base+'/dashboard');await count(2);
 await panel.locator('[data-deliveries-agenda]').click();await page.waitForSelector('.delivery-day.selected');assert.equal(await page.locator('.delivery-day.selected').getAttribute('data-delivery-date'),day);assert(new URL(page.url()).pathname==='/agenda-pedidos');
 console.log('QA: pedido e agenda passaram');
 // Uma seleção antiga da Agenda não prevalece sobre o atalho Hoje.
 await page.locator('[data-delivery-date="2026-10-01"]').click();await page.goto(base+'/dashboard');await count(2);await panel.locator('[data-deliveries-agenda]').click();await page.waitForSelector('.delivery-day.selected');assert.equal(await page.locator('.delivery-day.selected').getAttribute('data-delivery-date'),day);
 deliveries=[{...delivery('s1',33),origem:'pedido_estruturado'}];await page.goto(base+'/dashboard');await count(1);await panel.locator('[data-open-today-order]').click();await page.waitForSelector('.production-order-dialog[open]');assert((await page.locator('.production-order-dialog h2').innerText()).includes('33'));
 console.log('QA: cadastro estruturado passou');
 // Lista longa com rolagem interna e todos os pedidos acessíveis.
 deliveries=Array.from({length:35},(_,i)=>delivery('many'+i,100+i));await page.goto(base+'/dashboard');await count(35);
 const overflow=await panel.locator('[data-deliveries-list]').evaluate(n=>({client:n.clientHeight,scroll:n.scrollHeight}));assert(overflow.client<=330&&overflow.scroll>overflow.client);
 await panel.locator('[data-open-today-order="34"]').scrollIntoViewIfNeeded();assert(await panel.locator('[data-open-today-order="34"]').isVisible());
 await page.reload();await count(35);
 deliveries=[];await refresh();await page.waitForFunction(()=>document.querySelector('#dashboardDeliveries')?.textContent.includes('Nenhum pedido programado para entrega hoje.'));
 fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForSelector('[data-deliveries-retry]');fail=false;deliveries=[delivery('d1',31)];await page.locator('[data-deliveries-retry]').click();await count(1);
 denied=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForSelector('[data-deliveries-retry]');assert.equal(await panel.locator('.dashboard-delivery-item').count(),0);denied=false;await page.locator('[data-deliveries-retry]').click();await count(1);
 deliveries[0].status='Entregue';deliveries[0].finalizado=true;await refresh();await page.waitForSelector('.dashboard-delivery-completed');
 console.log('QA: lista, F5, erros e status passaram');
 // Servidor e navegador em fusos distintos: meia-noite da loja, não UTC/Tóquio.
 await page.clock.setSystemTime(new Date('2026-10-14T02:59:59Z'));await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await count(1);assert.equal(await panel.getAttribute('data-day'),'2026-10-13');
 day='2026-10-14';deliveries=[];await page.clock.setSystemTime(new Date('2026-10-14T03:00:00Z'));console.log('QA: avançando relógio');await page.clock.fastForward(1200);console.log('QA: relógio avançado');await page.waitForFunction(()=>document.querySelector('#dashboardDeliveries')?.dataset.day==='2026-10-14');await page.waitForFunction(()=>document.querySelector('#dashboardDeliveries')?.textContent.includes('Nenhum pedido programado'));
 console.log('QA: meia-noite passou');
 day='2026-10-15';await page.clock.setSystemTime(new Date('2026-10-15T10:00:00Z'));await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await page.waitForFunction(()=>document.querySelector('#dashboardDeliveries')?.dataset.day==='2026-10-15');
 console.log('QA: retomada passou');
 assert(todayCalls>10);assert.deepEqual(errors,[]);await browser.close();console.log('OK: filtros, deduplicação, concluídos, navegação dos dois cadastros, Agenda/hoje, responsividade, temas, 35 pedidos, F5, erro/retry, 401, status e mudança de dia/fuso/retomada.');
})().catch(e=>{console.error(e);process.exit(1)});
