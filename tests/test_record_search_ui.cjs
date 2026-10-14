/* Teste de navegador com APIs simuladas: não grava dados nem credenciais.
   Requer Playwright disponível no ambiente. CHROME_BIN pode indicar o executável.
   THEME_TEST_URL testa os recursos publicados com as mesmas APIs simuladas. */
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const base=process.env.THEME_TEST_URL||'https://inova.test';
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
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
 doc.cliente.nome='José Silva';budget.cliente={...doc.cliente,nome:'José Souza'};
 docs.push({...doc,id:'d4',number:44,status:'Entregue',cliente:{nome:'Ana Lima'}},{...budget,id:'d5',number:45,status:'Aprovado',cliente:{nome:'Ana Lima'}});
 const deliveries=docs.filter(d=>d.tipo==='Pedido').map((d,i)=>({id:d.id,numero:d.number,origem:'documento',data_entrega:`2026-10-${i?25:20}`,cliente:d.cliente.nome,descricao:'Banner',status:d.status,total:100}));
 await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.hostname!=='inova.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
     assert.equal(route.request().method(),'GET','Pesquisa não grava registros');
     if(u.pathname==='/api/agenda-entregas')return route.fulfill({json:{mes:u.searchParams.get('mes'),pedidos:u.searchParams.get('mes')==='2026-10'?deliveries:[]}});
     return route.fulfill({json:data(u)});
   }
   const p=u.pathname.startsWith('/assets/')?path.join(root,u.pathname):path.join(root,'orcamento-publigraf.html');
   return route.fulfill({body:fs.readFileSync(p),contentType:p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'text/html'});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.clock.install({time:new Date('2026-10-13T18:00:00Z')});
 const search=async(id,term)=>{await page.locator('#'+id).fill(term);await page.locator('#'+id).press('Enter');};
 const clear=async(id)=>page.locator('#'+id).locator('..').locator('[data-search-clear]').click();
 const count=async(selector,n)=>page.waitForFunction(({selector,n})=>document.querySelectorAll(selector).length===n,{selector,n});
 for(const [route,number] of [['orcamentos','32'],['pedidos','31']]){
   await page.goto(base+'/'+route);await count('#historyList .history-item',2);
   await search('historySearch','jose');await count('#historyList .history-item',1);assert((await page.locator('#historyList').innerText()).includes(number.padStart(6,'0')));
   await search('historySearch','#0000'+number);await count('#historyList .history-item',1);
   await search('historySearch','nao existe');await count('#historyList .history-item',0);assert((await page.locator('#historyList').innerText()).includes('Nenhum registro encontrado'));
   await clear('historySearch');await count('#historyList .history-item',2);
 }
 await page.locator('.sidebar-nav [data-tab="orcamento"]').click();await count('#historyList .history-item',2);
 await search('historySearch','ana');await count('#historyList .history-item',1);
 await page.locator('#budgetStatusTabs [data-status="Aguardando aprovação"]').click();await count('#historyList .history-item',0);
 await clear('historySearch');await count('#historyList .history-item',1);
 await page.locator('#budgetStatusTabs [data-status=""]').click();await search('historySearch','ana');
 await page.locator('.sidebar-nav [data-tab="pedido"]').click();await count('#historyList .history-item',2);assert.equal(await page.locator('#historySearch').inputValue(),'');
 for(const [route,number] of [['kanban-orcamentos','32'],['kanban','31']]){
   await page.goto(base+'/'+route);await page.waitForSelector('#boardSearch');await page.waitForFunction(()=>document.querySelectorAll('.production-card').length>=2);
   await search('boardSearch','jose');await count('.production-card',1);assert((await page.locator('.production-card').innerText()).includes(number.padStart(6,'0')));
   await search('boardSearch','nao existe');await count('.production-card',0);assert((await page.locator('.production-board-message').innerText()).includes('Nenhum'));
   await search('boardSearch','#0000'+number);await count('.production-card',1);
   await page.locator('#productionRefresh').click();await count('.production-card',1);assert.equal(await page.locator('#boardSearch').inputValue(),'#0000'+number);
   await clear('boardSearch');await page.waitForFunction(()=>document.querySelectorAll('.production-card').length>=2);
   if(route==='kanban'){
     await search('boardSearch','44');await count('.production-card',1);assert((await page.locator('.production-card').innerText()).includes('Ana Lima'));
     assert.equal(await page.locator('[data-production-column="Entregue"]').evaluate(n=>n.classList.contains('is-collapsed')),false);
     await clear('boardSearch');assert.equal(await page.locator('[data-production-column="Entregue"]').evaluate(n=>n.classList.contains('is-collapsed')),true);
   }
 }
 await page.goto(base+'/agenda-pedidos');await page.waitForSelector('#deliveryCalendar');
 await search('agendaSearch','jose');await count('.delivery-item',1);assert((await page.locator('#deliveryDayDetails').innerText()).includes('20/10/2026'));
 await search('agendaSearch','000044');await count('.delivery-item',1);assert((await page.locator('#deliveryDayDetails').innerText()).includes('Ana Lima'));
 await page.locator('#deliveryNext').click();await page.waitForFunction(()=>document.querySelector('#deliveryDayDetails')?.textContent.includes('Nenhum pedido encontrado'));assert.equal(await page.locator('#agendaSearch').inputValue(),'000044');
 await page.locator('#deliveryPrevious').click();await count('.delivery-item',1);
 await clear('agendaSearch');await page.locator('[data-delivery-date="2026-10-20"]').click();await count('.delivery-item',1);assert((await page.locator('#deliveryDayDetails').innerText()).includes('José Silva'));
 // Auto busca, teclado, celular e escuro nas cinco páginas.
 for(const route of ['orcamentos','pedidos','kanban-orcamentos','kanban','agenda-pedidos']){
   await page.goto(base+'/'+route);await page.waitForSelector('.record-search:visible input');
   await page.locator('.record-search:visible input').fill('jose');await page.clock.fastForward(300);
   await page.setViewportSize({width:390,height:844});
   if(await page.locator('html').getAttribute('data-theme')!=='dark')await page.locator('#themeToggle').click();await page.clock.fastForward(300);
   const box=await page.locator('.record-search:visible').boundingBox();assert(box.x>=0&&box.x+box.width<=391,route+' busca cabe na tela');
   assert.equal(await page.locator('.record-search:visible input').evaluate(n=>getComputedStyle(n).color),'rgb(237, 241, 247)');
   await page.locator('.record-search:visible').screenshot({path:'/tmp/inova-search-'+route+'.png'});
   await page.setViewportSize({width:1440,height:1000});
 }
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: busca por nome sem acentos/número, vazio, limpar, filtros, troca de tela, ambos Kanbans, coluna recolhida, atualização, Agenda/mês/data, teclado, celular e escuro; somente GET.');
})().catch(e=>{console.error(e);process.exit(1)});
