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
 const context=await browser.newContext({viewport:{width:1920,height:1000}});
 const errors=[],writes=[];
 const statuses=['Aguardando aprovação','Aprovado','Recusado'];
 docs.splice(1,docs.length-1,...Array.from({length:36},(_,i)=>({...budget,id:'grid'+i,number:100+i,status:statuses[Math.floor(i/12)],cliente:{nome:'Cliente orçamento '+i+' com nome longo para conferir a leitura',vendedor:'Atendimento'},motivoRecusa:i>=24?'Prazo':undefined})));
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.hostname!==new URL(base).hostname)return route.abort();
  if(u.pathname.startsWith('/api/')){
   if(route.request().method()!=='GET'){
    assert(u.pathname.endsWith('/status'),'Somente status no teste de arraste');
    const id=u.pathname.split('/')[3],change=route.request().postDataJSON();writes.push({id,...change});
    const d=docs.find(d=>d.id===id);Object.assign(d,change);return route.fulfill({json:d});
   }
   return route.fulfill({json:data(u)});
  }
  if(process.env.THEME_TEST_URL)return route.continue();
  const p=u.pathname.startsWith('/assets/')?path.join(root,u.pathname):path.join(root,'orcamento-publigraf.html');
  return route.fulfill({body:fs.readFileSync(p),contentType:p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':'text/html'});
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 const col=s=>page.locator('[data-production-column="'+s+'"]');
 const ready=async()=>page.waitForSelector('.budget-board .production-card');
 const inspect=async()=>page.evaluate(()=>[...document.querySelectorAll('.production-column:not(.is-collapsed)')].map(c=>{
  const list=c.querySelector('.production-column-cards'),cards=[...list.querySelectorAll('.production-card')],r=c.getBoundingClientRect();
  return {width:r.width,listWidth:list.clientWidth,tracks:getComputedStyle(list).gridTemplateColumns.split(' ').length,cards:cards.map(el=>{const b=el.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,overflow:el.scrollWidth>el.clientWidth+1}})};
 }));
 const verify=async(expected)=>{
  const columns=await inspect();
  for(const c of columns){
   assert.equal(c.tracks,expected??Math.min(3,Math.max(1,Math.floor((c.listWidth+9)/233))),JSON.stringify(c));
   for(const card of c.cards){assert(!card.overflow);assert(card.w>=223||c.listWidth<224);}
   for(let i=1;i<c.cards.length;i++){const a=c.cards[i-1],b=c.cards[i];assert(b.y>=a.y+a.h-1||b.x>=a.x+a.w-1,'Cards não sobrepõem');}
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Sem estouro horizontal da página');
  return columns;
 };
 await page.goto(base+'/kanban-orcamentos');await ready();
 assert.deepEqual(await page.locator('.production-column h3').allTextContents(),statuses);
 for(const width of [390,900,1440,1920,2800,4000]){
  await page.setViewportSize({width,height:1000});await verify();
  if(width===1920)assert.equal((await inspect())[0].tracks,2,JSON.stringify(await inspect()));
  if(width===2800)assert.equal((await inspect())[0].tracks,3);
  if(width===390){
   await page.locator('#mobileMenu').click();assert(await page.locator('body').evaluate(n=>n.classList.contains('sidebar-open')));await verify(1);
   await page.keyboard.press('Escape');await verify(1);
  }
 }
 await page.setViewportSize({width:1440,height:1000});
 const before=(await inspect())[0].width;
 await col('Recusado').locator('.production-column-toggle').click();
 assert.equal(Math.round((await col('Recusado').boundingBox()).width),176);
 assert((await inspect())[0].width>before);await verify();
 await col('Aprovado').locator('.production-column-toggle').click();await verify();
 await col('Aguardando aprovação').locator('.production-column-toggle').click();assert.equal(await page.locator('.production-card').count(),0);
 for(const status of statuses)await col(status).locator('.production-column-toggle').click();await verify(1);
 // Largura do próprio quadro, não apenas viewport: redução do contêiner em monitor amplo.
 await page.setViewportSize({width:2800,height:1000});
 await page.locator('#productionBoard').evaluate(el=>el.style.width='960px');await verify(1);
 await page.locator('#productionBoard').evaluate(el=>el.style.removeProperty('width'));await verify(3);
 await page.setViewportSize({width:1920,height:1000});
 // O segundo card da linha abre o registro correto.
 await page.locator('[data-key="documento:grid1"]').click();await page.waitForSelector('#documentView:not([hidden])');
 assert.equal(await page.locator('#cNome').inputValue(),docs.find(d=>d.id==='grid1').cliente.nome);
 await page.goto(base+'/kanban-orcamentos');await ready();
 await page.locator('[data-key="documento:grid1"]').dragTo(col('Aprovado').locator('h3'));
 await page.waitForFunction(()=>document.querySelector('[data-key="documento:grid1"]')?.closest('[data-production-column]').dataset.productionColumn==='Aprovado');
 assert.deepEqual(writes,[{id:'grid1',status:'Aprovado'}]);
 assert.equal(await col('Aprovado').locator('.production-column-title span').textContent(),'13');
 await page.reload();await ready();assert.equal(await col('Aprovado').locator('[data-key="documento:grid1"]').count(),1);
 // Busca e poucos cards mantêm o tamanho da grade e contadores.
 await page.locator('#boardSearch').fill('101');await page.waitForFunction(()=>document.querySelectorAll('.production-card').length===1);await verify(2);
 await page.locator('#boardSearch').fill('inexistente');await page.waitForFunction(()=>document.querySelectorAll('.production-card').length===0);
 assert.equal(await page.locator('.production-column-empty').count(),3);
 await page.locator('#boardSearch').fill('');await page.waitForFunction(()=>document.querySelectorAll('.production-card').length===36);
 await page.locator('#themeToggle').click();await page.waitForTimeout(250);await verify(2);await page.screenshot({path:'/tmp/inova-budget-grid-dark.png'});
 await page.locator('#themeToggle').click();await page.waitForTimeout(250);await page.screenshot({path:'/tmp/inova-budget-grid-light.png'});
 // Kanban Pedidos mantém as larguras e uma posição por linha.
 await page.goto(base+'/kanban');await page.waitForSelector('.production-card');
 assert.equal(await page.locator('.budget-board').count(),0);
 for(const column of await page.locator('.production-column:not(.is-collapsed)').all())assert.equal(Math.round((await column.boundingBox()).width),260);
 for(const list of await page.locator('.production-column:not(.is-collapsed) .production-column-cards').all())assert.equal(await list.evaluate(n=>getComputedStyle(n).gridTemplateColumns.split(' ').length),1);
 assert.deepEqual(errors,[]);await browser.close();console.log('OK: grade 1/2/3, 36 cards, vazio e busca, largura real, menu, recolhimento, temas, abertura, arraste persistido e Kanban Pedidos preservado.');
})().catch(e=>{console.error(e);process.exit(1)});
