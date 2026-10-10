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
/* Escrituras são interceptadas nas APIs simuladas. Nenhum registro de produção. */
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/tmp/inova-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[],saved=[];
 const originalDocs=docs.slice();for(let i=0;i<60;i++)docs.push({...budget,id:'h'+i,number:100+i});
 await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.hostname!=='inova.test')return route.abort();if(u.pathname.startsWith('/api/')){
   if(route.request().method()==='POST'&&u.pathname==='/api/documentos'){
     const body=route.request().postDataJSON();assert(body.items.length);saved.push(body);
     const prior=docs.findIndex(d=>d.id===body.id),value={...body,number:body.number||200+saved.length};
     if(prior<0)docs.push(value);else docs[prior]=value;return route.fulfill({json:value});
   }
   assert.equal(route.request().method(),'GET');return route.fulfill({json:data(u)});
 }
 const baseline=route.request().headers()['x-layout-baseline']==='true';
 const p=u.pathname.startsWith('/assets/')?path.join(root,u.pathname):baseline?process.env.LAYOUT_BASELINE_HTML:path.join(root,'orcamento-publigraf.html');
 return route.fulfill({body:fs.readFileSync(p),contentType:p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'text/html'});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{window.print=()=>{window.dispatchEvent(new Event('beforeprint'));window.__prints=(window.__prints||0)+1;window.dispatchEvent(new Event('afterprint'));};});
 const boot=async(route='/pedidos')=>{await page.goto(base+route);await page.waitForSelector('body.document-layout-ready:not(.auth-pending)');await page.waitForSelector('#historyList .history-item')};
 await boot();
 assert.equal(await page.locator('.topbar').isVisible(),false);assert(await page.locator('.app-header').isVisible());assert(await page.locator('#themeToggle').isVisible());assert(await page.locator('.header-bell').isVisible());
 assert.equal(await page.locator('#fStatus').count(),1);
 const y=async s=>(await page.locator(s).boundingBox()).y;
 assert(Math.abs(await y('#documentView > .main-col')-await y('#documentView > .sidebar'))<2);
 assert.equal(await page.locator('#fTipo').evaluate(e=>e.closest('.sidebar')!==null),true);
 assert.equal(await page.locator('.sidebar').filter({has:page.locator('#btnSalvar')}).evaluate(e=>getComputedStyle(e).position),'sticky');
 // Edição preserva status e pagamentos; redimensionar move os mesmos nós.
 await page.locator('#historyList .history-item').first().click();await page.waitForSelector('#orderDetailEdit');await page.locator('#orderDetailEdit').click();
 const values=async()=>page.evaluate(()=>['fTipo','fStatus','fData','fPrazoEntrega','cNome','fPagamentos','fValorPago'].map(id=>document.getElementById(id).value));
 const loaded=await values();
 for(const size of [{width:390,height:844},{width:900,height:750},{width:1280,height:650}]){
   await page.setViewportSize(size);await page.waitForTimeout(100);assert.deepEqual(await values(),loaded);
   assert(await page.locator('#fStatus').isVisible());
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Sem rolagem horizontal da página');
   if(size.width<=900){assert.equal(await page.locator('.doc-meta').evaluate(e=>e.parentElement.id),'documentView');assert.equal(await page.locator('#documentView > .sidebar').evaluate(e=>getComputedStyle(e).position),'static')}
   else{assert.equal(await page.locator('.doc-meta').evaluate(e=>e.parentElement.className),'sidebar');assert(await page.locator('#documentView > .sidebar').evaluate(e=>e.scrollHeight>e.clientHeight));}
 }
 // Histórico independente e lateral presa abaixo do cabeçalho em tela baixa.
 await page.setViewportSize({width:1280,height:650});await page.evaluate(()=>{for(let i=0;i<12;i++)document.getElementById('addItemBtn').click()});
 await page.evaluate(()=>scrollTo(0,600));await page.waitForTimeout(100);
 const bounds=await page.locator('#documentView > .sidebar').boundingBox(),header=await page.locator('.app-header').boundingBox();assert(bounds.y>=header.y+header.height);assert(bounds.y+ bounds.height<=650);
 await page.locator('#documentView > .sidebar').evaluate(e=>e.scrollTop=e.scrollHeight);await page.locator('#fNovoPagamento').fill('10');await page.locator('#fNovaFormaPagamento').selectOption('Dinheiro');await page.locator('#addPaymentBtn').click();
 assert.equal(JSON.parse((await values())[5]).length,2);
 await page.locator('#btnSalvar').click();await page.waitForFunction(()=>document.getElementById('toastMsg').textContent.includes('salvo'));assert.equal(saved.at(-1).valorPago,60);assert.equal(saved.at(-1).status,doc.status);
 // Novo, cálculo, escolha de status e salvamento no pedido e no orçamento.
 for(const [route,type,status] of [['/pedidos','Pedido','Produção'],['/orcamentos','Orçamento','Aguardando aprovação']]){
   await boot(route);await page.locator('#btnNovo').click();await page.locator('#cNome').fill('Cliente local do teste');await page.locator('#addItemBtn').click();
   await page.locator('#itemsBody .desc').first().fill('Impressão de teste');await page.locator('#itemsBody .qtd').first().fill('25');await page.locator('#itemsBody .valor').first().fill('4');
   await page.locator('#fStatus').selectOption(status);await page.evaluate(()=>{document.getElementById('fPrazoEntrega').value='2026-10-20'});
   assert.equal((await page.locator('#totalVal').innerText()).replace(/\s/g,' '),'R$ 100,00');
   const before=saved.length;await page.locator('#btnSalvar').click();await page.waitForFunction(n=>document.getElementById('toastMsg').textContent.includes('salvo'),before);assert.equal(saved.length,before+1);assert.equal(saved.at(-1).tipo,type);assert.equal(saved.at(-1).status,status);assert.equal(saved.at(-1).total,100);
   await page.locator('#btnPDF').click();await page.locator('#btnImprimir').click();assert(await page.evaluate(()=>window.__prints>=2));
   const receipt=await page.locator('#printReceipt').innerHTML();for(const text of ['Inova Publigráfica','4113-4648','98197-6834','Shopping Villas Boulevard','Loja 09','Av. Praia de Itapoan','Lauro de Freitas/BA','42707-650'])assert(receipt.includes(text));
 }
 // Compare o documento gerado com a versão anterior, nos dois tipos e temas.
 await page.setViewportSize({width:1440,height:1000});
 for(const fixture of originalDocs){
   await boot(fixture.tipo==='Pedido'?'/pedidos':'/orcamentos');await page.evaluate(d=>window.openDocumentEditor(d),fixture);
   await page.pdf({path:'/tmp/inova-layout-after-'+fixture.id+'.pdf',format:'A4'});
   const receipt=await page.locator('#printReceipt').innerHTML();
   if(process.env.LAYOUT_BASELINE_HTML){const before=await context.newPage();await before.setExtraHTTPHeaders({'x-layout-baseline':'true'});await before.goto(base+(fixture.tipo==='Pedido'?'/pedidos':'/orcamentos'));await before.waitForSelector('body:not(.auth-pending)');await before.evaluate(d=>window.openDocumentEditor(d),fixture);await before.pdf({path:'/tmp/inova-layout-before-'+fixture.id+'.pdf',format:'A4'});assert.equal(await before.locator('#printReceipt').innerHTML(),receipt);await before.close();}
 }
 await page.setViewportSize({width:390,height:844});await page.locator('#themeToggle').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');assert(await page.locator('#fStatus').isVisible());
 if(process.env.LAYOUT_SCREENSHOTS){await page.screenshot({path:'/tmp/inova-document-layout-mobile.png'});await page.setViewportSize({width:1440,height:1000});await page.evaluate(()=>{scrollTo(0,0);document.querySelector('#documentView > .sidebar').scrollTop=0});await page.screenshot({path:'/tmp/inova-document-layout-desktop.png'});}
 await page.locator('.sidebar-nav [data-tab="dashboard"]').click();await page.waitForSelector('#dashContent');await page.locator('.sidebar-nav [data-tab="producao"]').click();await page.waitForSelector('.production-board');
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: pedidos/orçamentos, alinhamento, sticky, rolagem, desktop/tablet/celular, valores preservados, criação, edição, salvar, pagamentos, temas, impressão/PDF preservados; comparação com a versão anterior quando LAYOUT_BASELINE_HTML é definido.');
})().catch(e=>{console.error(e);process.exit(1)});
