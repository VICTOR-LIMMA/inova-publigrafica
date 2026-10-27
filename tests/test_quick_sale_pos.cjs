const assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const dom=new JSDOM('<div class="topbar"></div><div id="documentView"></div><div id="catalogView"></div>',{url:'http://localhost',runScripts:'outside-only'});
const w=dom.window,d=w.document;w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
const products=[
 {id:'p1',nome:'Papel Fotográfico',descricao:'Impressão',categoria_nome:'Fotos',ativo:1,unidade_venda:'unidade',preco_padrao:5},
 {id:'p2',nome:'Segunda via',categoria_nome:'Documentos',ativo:1,unidade_venda:'unidade',preco_padrao:2},
 {id:'p3',nome:'Xerox A4',categoria_nome:'Papel',ativo:1,unidade_venda:'unidade',preco_padrao:.5},
 {id:'p4',nome:'Sem preço',categoria_nome:'Outros',ativo:1,unidade_venda:'unidade',preco_padrao:0},
 {id:'p5',nome:'Banner',ativo:1,unidade_venda:'metro_quadrado',preco_padrao:80},
 {id:'p6',nome:'Lona',ativo:1,unidade_venda:'metro_linear',preco_padrao:90},
 {id:'p7',nome:'Inativo',ativo:0,unidade_venda:'unidade',preco_padrao:1}];
let calls=[],sales=[],saved=[];
w.fetch=async(url,options={})=>{
 const u=new URL(url,'http://localhost');calls.push(u.pathname+u.search);
 let result;if(u.pathname==='/api/auth/me')result={id:'u1',nome:'Atendente'};
 else if(u.pathname==='/api/produtos'){result={dados:u.searchParams.get('pagina')==='1'?products.slice(0,4):products.slice(4),total_paginas:2}}
 else if(u.pathname==='/api/vendas-rapidas'&&options.method==='POST'){const payload=JSON.parse(options.body);saved.push(payload);sales.push({id:'sale1',...payload,vendedor:'Atendente',valor_pago:Number(payload.valor_vendido),saldo:0});result={id:'sale1',...payload}}
 else if(u.pathname==='/api/vendas-rapidas')result=sales;
 else if(u.pathname.endsWith('/pagamentos'))result=[{valor:11.5,forma_pagamento:'PIX',data_pagamento:'2026-10-27'}];
 else throw Error('unexpected API '+url);
 return {ok:true,json:async()=>result};
};
w.eval(fs.readFileSync('assets/js/quick-sales.js','utf8'));
const $=sel=>d.querySelector(sel),pause=()=>new Promise(r=>setTimeout(r,0));
function type(value){$('#quickSearch').value=value;$('#quickSearch').dispatchEvent(new w.Event('input',{bubbles:true}));return $('#quickSuggestions').textContent}
function choose(value){type(value);$('#quickSuggestions button:not(:disabled)').click()}
(async()=>{
 await w.showQuickSales();const helper=w.quickSaleCatalog;
 for(const q of ['papel','fotográfico','papel fotografico','fotograficoo','PAPEL FOTO'])assert.equal(helper.searchProducts(products,q)[0].id,'p1',q);
 for(const q of ['segunda via','2ª via','2º via','2a via','2 via','2 v','seg via'])assert.equal(helper.searchProducts(products,q)[0]?.id,'p2',q);
 for(const q of ['xer','A4 Xerox','xerocs'])assert.equal(helper.searchProducts(products,q)[0].id,'p3',q);
 assert(!helper.searchProducts(products,'Banner').some(p=>p.id==='p5'));assert(!helper.searchProducts(products,'Lona').some(p=>p.id==='p6'));assert(!helper.searchProducts(products,'Inativo').some(p=>p.id==='p7'));
 assert.equal(calls.filter(url=>url.startsWith('/api/produtos')).length,2);assert.equal($('#quickClientTrigger').textContent,'Cliente Balcão');assert.equal($('#quickSeller').value,'Atendente');
 assert(type('sem preço').includes('Preço não cadastrado'));assert($('#quickSuggestions button').disabled);
 choose('papel');choose('papel');choose('xer');
 assert.equal($('#quickCart').querySelectorAll('.quick-cart-row').length,2);assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 10,50');
 $('[data-product-id=p3] [data-qty="1"]').click();$('[data-product-id=p3] [data-qty="1"]').click();assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 11,50');
 $('#quickMethod').value='PIX';$('#quickSaleForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 assert.equal(saved.length,1);assert.equal(saved[0].descricao,'Papel Fotográfico (Quantidade: 2) • Xerox A4 (Quantidade: 3)');assert.equal(saved[0].valor_vendido,'11.50');assert.equal(saved[0].forma_pagamento,'PIX');assert.equal(saved[0].cliente_nome,'Cliente Balcão');assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 0,00');
 $('#quickHistoryTrigger').click();await pause();assert($('#quickHistoryDialog').open);assert($('#quickSalesList').textContent.includes('Papel Fotográfico'));
 $('#quickSalesList [data-payments-quick]').click();await pause();assert($('#quickSaleAction').textContent.includes('PIX'));
 assert.equal(calls.filter(url=>url.startsWith('/api/produtos')).length,2);
 d.dispatchEvent(new w.Event('publigraf:products-changed'));await pause();assert.equal(calls.filter(url=>url.startsWith('/api/produtos')).length,4);
 console.log('OK: catálogo paginado, busca tolerante, carrinho, total, payload oficial, histórico e pagamentos.');dom.window.close();
})().catch(error=>{console.error(error);dom.window.close();process.exitCode=1});
