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
const docs=[doc,budget,{...budget,id:'old',number:99,status:'Enviado'}];
const client={id:'c1',nome:'Cliente de teste',telefone:'71999999999',ativo:true,tipo:'fisica'};
const product={id:'p1',nome:'Banner',categoria_nome:'Impressão',unidade_venda:'unidade',preco_padrao:50,ativo:true};
const paged=dados=>({dados,pagina:1,total:dados.length,total_paginas:1});
const financial={resumo:{lancamentos:1,valor_pedidos:100,valor_vendas_rapidas:40,recebido:55,a_receber_periodo:85,a_receber_geral:200},por_forma:[{forma:'PIX',total:55}],dados:[{tipo:'pedido',numero:'000031',data:'2026-10-10',atendimento:'Teste',cliente:'Cliente de teste',descricao:'Banner',situacao:'parcial',formas:['PIX'],pagamentos_periodo:[{data:'2026-10-10',valor:55}],total:100,recebido_filtro:55,saldo:45}],pagina:1,total:1,total_paginas:1};
const dashboard={orcamentos_aprovacao_valor:100,orcamentos_aprovacao_quantidade:1,por_status:[{status:'Arte-Final',total:1}],valor_pedidos_total:50,vendas_rapidas_total:20,total_vendido:70,pago_total:70,valores_a_receber:50,saidas_hoje:10,meta_diaria:1000,pode_editar_meta_diaria:true,recebimentos_ultimos_7_dias:Array.from({length:7},(_,i)=>({data:`2026-10-${String(i+4).padStart(2,'0')}`,total:i*10})),vendas_por_vendedor:[{vendedor:'Teste',total:70}],produtos_mais_vendidos:[{descricao:'Banner',quantidade:2}]};
function data(url){const p=url.pathname;if(p==='/api/auth/me')return user;if(p==='/api/documentos')return docs;if(p==='/api/pedidos/s1')return {id:'s1',numero:33,status:'Produção',cliente_nome:'Cliente',total:100,saldo:0,itens:[{descricao:'Cartão',quantidade:1,valor_total:100}],historico:[]};if(p.startsWith('/api/pedidos'))return paged([{id:'s1',numero:33,status:'Produção',cliente_nome:'Cliente',total:100,saldo:0}]);if(p==='/api/dashboard')return dashboard;if(p==='/api/dashboard/detalhes')return {dados:[doc],total:1};if(p==='/api/financeiro')return financial;if(p==='/api/financeiro/saidas')return {resumo:{lancamentos:1,total_saidas:10},por_categoria:[{categoria:'Material Loja',total:10}],dados:[{data_saida:'2026-10-10',categoria:'Material Loja',descricao:'Copos',usuario_nome:'Teste',valor:10}],pagina:1,total:1,total_paginas:1};if(p==='/api/clientes')return paged([client]);if(p==='/api/produtos')return paged([product]);if(p==='/api/categorias')return paged([{id:'cat1',nome:'Impressão',ativo:true}]);if(p==='/api/usuarios')return [user];if(p==='/api/documentos-antigos')return [];if(p==='/api/agenda-entregas')return {mes:'2026-10',pedidos:[{data_entrega:'2026-10-20',numero:31,cliente:'Cliente',descricao:'Banner',status:'Arte-Final',total:100,origem:'documento'}]};if(p==='/api/vendas-rapidas')return [{id:'v1',descricao:'Xerox',valor_vendido:20,valor_pago:20,saldo:0,forma_pagamento:'PIX',data_venda:'2026-10-10',vendedor:'Teste'}];return []}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/tmp/inova-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 let fail=false,writes=0;const errors=[];
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.hostname!==new URL(base).hostname)return route.abort();
  if(u.pathname.startsWith('/api/')){
   if(route.request().method()==='POST'&&u.pathname.endsWith('/status')){
    writes++;if(fail)return route.fulfill({status:500,json:{error:{message:'Falha de teste ao salvar'}}});
    await new Promise(r=>setTimeout(r,100));
    const id=u.pathname.split('/')[3],d=docs.find(x=>x.id===id),change=route.request().postDataJSON();
    d.status=change.status;if(change.motivoRecusa)d.motivoRecusa=change.motivoRecusa;else delete d.motivoRecusa;
    return route.fulfill({json:d});
   }
   return route.fulfill({json:data(u)});
  }
  if(process.env.THEME_TEST_URL)return route.continue();
  const p=u.pathname.startsWith('/assets/')?path.join(root,u.pathname):path.join(root,'orcamento-publigraf.html');
  return route.fulfill({body:fs.readFileSync(p),contentType:p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'text/html'});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 const card=()=>page.locator('.production-card[data-key="documento:d2"]');
 const col=s=>page.locator('[data-production-column="'+s+'"]');
 const ready=async()=>page.waitForFunction(()=>document.querySelector('.production-board-message')?.textContent==='2 orçamentos no quadro');
 await page.goto(base+'/kanban-orcamentos');await ready();
 assert.equal(await page.locator('.production-column').count(),4);assert.equal(await page.locator('.production-card').count(),2);
 assert.equal(await col('Aprovado').locator('.production-column-title span').textContent(),'0');
 assert.match(await card().textContent(),/32.*Cliente de teste.*Teste local.*Aguardando aprovação.*10\/10\/2026/s);
 assert.equal(await page.locator('.sidebar-nav [data-tab="kanban-orcamentos"]').getAttribute('href'),'/kanban-orcamentos');
 // Native drag-and-drop updates the saved status once.
 await card().dragTo(col('Aprovado').locator('h3'));await page.waitForFunction(()=>document.querySelector('[data-key="documento:d2"]')?.closest('[data-production-column]')?.dataset.productionColumn==='Aprovado');assert.equal(writes,1);
 await page.reload();await ready();assert.equal(await col('Aprovado').locator('.production-card').count(),1);
 // Refusal uses existing reasons; cancellation and failure leave the old column unchanged.
 await card().locator('select').selectOption('Recusado');let dialog=page.locator('dialog[open]');await dialog.waitFor();
 assert.equal(await dialog.locator('select option').count(),await page.locator('#fMotivoRecusa option').count());
 await dialog.locator('button[type="button"]').click();assert.equal(writes,1);assert.equal(await col('Aprovado').locator('.production-card').count(),1);
 await card().locator('select').selectOption('Recusado');await page.locator('dialog[open] select').selectOption('Prazo');await page.locator('dialog[open] [type="submit"]').click();
 await page.waitForFunction(()=>document.querySelector('[data-key="documento:d2"]')?.closest('[data-production-column]')?.dataset.productionColumn==='Recusado');
 fail=true;await card().locator('select').selectOption('Aprovado');await page.waitForFunction(()=>document.getElementById('toastMsg').textContent==='Falha de teste ao salvar');
 assert.equal(await col('Recusado').locator('.production-card').count(),1);fail=false;
 await card().click();await page.waitForSelector('#documentView:not([hidden])');assert.equal(new URL(page.url()).pathname,'/orcamentos');
 assert.equal(await page.locator('#cNome').inputValue(),'Cliente de teste');assert.equal(await page.locator('#fStatus').inputValue(),'Recusado');assert.equal(await page.locator('#fMotivoRecusa').inputValue(),'Prazo');assert(await page.locator('#budgetRejectionField').isVisible());
 await page.goBack();await ready();await page.goForward();await page.waitForSelector('#documentView:not([hidden])');
 await page.locator('.sidebar-nav [data-tab="kanban-orcamentos"]').click();await ready();
 await col('Recusado').locator('.production-column-toggle').click();assert.equal(await col('Recusado').locator('.production-card').count(),0);assert.equal(await col('Recusado').locator('.production-column-title span').textContent(),'1');
 await col('Recusado').locator('.production-column-toggle').click();assert.equal(await card().count(),1);
 await page.setViewportSize({width:900,height:900});await page.locator('#productionTopScroll').evaluate(e=>e.scrollLeft=180);await page.waitForTimeout(100);assert.equal(await page.locator('#productionColumns').evaluate(e=>e.scrollLeft),180);
 await page.locator('#themeToggle').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 await page.screenshot({path:'/tmp/inova-budget-kanban-dark.png'});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert(await page.locator('#themeToggle').isVisible());
 await page.screenshot({path:'/tmp/inova-budget-kanban-mobile.png'});await page.setViewportSize({width:1440,height:1000});
 await page.locator('.sidebar-nav [data-tab="producao"]').click();await page.waitForFunction(()=>document.querySelector('.production-board-message')?.textContent==='2 pedidos no quadro');
 assert.equal(await page.locator('.production-column').count(),6);assert.equal(await page.locator('[data-key="documento:d2"]').count(),0);
 await page.locator('[data-key="documento:d1"] select').selectOption('Produção');await page.waitForFunction(()=>document.querySelector('[data-key="documento:d1"]')?.closest('[data-production-column]')?.dataset.productionColumn==='Produção');
 const tab=await context.newPage();await tab.goto(base+'/kanban-orcamentos');await tab.waitForSelector('[data-key="documento:d2"]');assert.equal(await tab.locator('[data-production-column="Recusado"] .production-card').count(),1);await tab.close();
 const popupPromise=context.waitForEvent('page');await page.locator('.sidebar-nav [data-tab="kanban-orcamentos"]').click({modifiers:['Control']});const popup=await popupPromise;await popup.waitForSelector('[data-key="documento:d2"]');await popup.close();
 // Fresh queries pick up external edits without maintaining a separate budget list.
 budget.status='Aguardando aprovação';await page.goto(base+'/kanban-orcamentos');await ready();assert.equal(await col('Aguardando aprovação').locator('.production-card').count(),1);
 user.perfil='vendedor';await page.reload();await ready();assert.equal(await card().count(),1);
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: rotas, histórico, abas, orçamento correto, drag persistido, recusa/cancelamento/erro, colunas antigas, temas, celular e regressão pedidos.');
})().catch(e=>{console.error(e);process.exit(1)});
