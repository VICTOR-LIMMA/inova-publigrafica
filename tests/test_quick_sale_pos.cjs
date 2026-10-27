const assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const dom=new JSDOM('<div class="topbar"></div><div id="documentView"></div><div id="catalogView"></div>',{url:'http://localhost',runScripts:'outside-only'});
const w=dom.window,d=w.document,errors=[];w.addEventListener('error',event=>errors.push(event.message));w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
const products=[
 {id:'p1',nome:'Papel Fotográfico',descricao:'Impressão',categoria_nome:'Fotos',ativo:1,unidade_venda:'unidade',preco_padrao:5},
 {id:'p2',nome:'Segunda via',categoria_nome:'Documentos',ativo:1,unidade_venda:'unidade',preco_padrao:2},
 {id:'p3',nome:'Xerox A4',categoria_nome:'Papel',ativo:1,unidade_venda:'unidade',preco_padrao:.5},
 {id:'p4',nome:'Sem preço',categoria_nome:'Outros',ativo:1,unidade_venda:'unidade',preco_padrao:0},
 {id:'p5',nome:'Banner',ativo:1,unidade_venda:'metro_quadrado',preco_padrao:80},
 {id:'p6',nome:'Lona',ativo:1,unidade_venda:'metro_linear',preco_padrao:90},
 {id:'p7',nome:'Inativo',ativo:0,unidade_venda:'unidade',preco_padrao:1},
 {id:'p8',nome:'Adesivo por unidade m²',ativo:1,unidade_venda:'metro_quadrado_unitario',preco_padrao:100}];
let calls=[],sales=[],saved=[],created=[],categories=[{id:'c1',nome:'Gráfica Rápida',ativo:1}];
w.fetch=async(url,options={})=>{
 const u=new URL(url,'http://localhost');calls.push(u.pathname+u.search);
 let result;if(u.pathname==='/api/auth/me')result={id:'u1',nome:'Atendente'};
 else if(u.pathname==='/api/categorias')result={dados:categories,total_paginas:1};
 else if(u.pathname==='/api/produtos'&&options.method==='POST'){const payload=JSON.parse(options.body);created.push(payload);result={id:'new1',categoria_nome:'Gráfica Rápida',...payload};products.push(result)}
 else if(u.pathname==='/api/produtos'){result={dados:u.searchParams.get('pagina')==='1'?products.slice(0,4):products.slice(4),total_paginas:2}}
 else if(u.pathname==='/api/vendas-rapidas'&&options.method==='POST'){const payload=JSON.parse(options.body);saved.push(payload);const descricao=payload.itens.map(item=>`${products.find(p=>p.id===item.produto_id).nome} (Quantidade: ${item.quantidade})`).join(' • ');sales.push({id:'sale1',...payload,descricao,vendedor:'Atendente',valor_pago:Number(payload.valor_vendido),saldo:0});result={id:'sale1',...payload,descricao}}
 else if(u.pathname==='/api/vendas-rapidas')result=sales;
 else if(u.pathname.endsWith('/pagamentos'))result=[{valor:11.5,forma_pagamento:'PIX',data_pagamento:'2026-10-27'}];
 else throw Error('unexpected API '+url);
 return {ok:true,json:async()=>result};
};
w.eval(fs.readFileSync('assets/js/quick-sales.js','utf8'));
const $=sel=>d.querySelector(sel),pause=()=>new Promise(r=>setTimeout(r,0));
function type(value){$('#quickSearch').value=value;$('#quickSearch').dispatchEvent(new w.Event('input',{bubbles:true}));return $('#quickSuggestions').textContent}
function choose(value){type(value);$('#quickSuggestions button').click();$('#quickProductAction').click()}
(async()=>{
 await w.showQuickSales();const helper=w.quickSaleCatalog;
 for(const q of ['papel','fotográfico','papel fotografico','fotograficoo','PAPEL FOTO'])assert.equal(helper.searchProducts(products,q)[0].id,'p1',q);
 for(const q of ['segunda via','2ª via','2º via','2a via','2 via','2 v','seg via'])assert.equal(helper.searchProducts(products,q)[0]?.id,'p2',q);
 for(const q of ['xer','A4 Xerox','xerocs'])assert.equal(helper.searchProducts(products,q)[0].id,'p3',q);
 assert(!helper.searchProducts(products,'Banner').some(p=>p.id==='p5'));assert(!helper.searchProducts(products,'Lona').some(p=>p.id==='p6'));assert(!helper.searchProducts(products,'Inativo').some(p=>p.id==='p7'));
 assert(!helper.searchProducts(products,'Adesivo').some(p=>p.id==='p8'));
 assert.equal(calls.filter(url=>url.startsWith('/api/produtos')).length,2);assert.equal($('#quickClientTrigger').textContent,'Cliente Balcão');assert.equal($('#quickSeller').value,'Atendente');
 assert($('#quickDate').textContent.match(/^\d{2}\/\d{2}\/\d{4}$/));assert.equal($('#quickDate').tagName,'TIME');
 assert($('#quickNotFound').hidden);assert.equal($('#quickMethod').value,'');assert($('#quickFinish').disabled);
 assert.equal(d.querySelectorAll('[data-method][aria-pressed=true]').length,0);
 assert.equal(d.querySelectorAll('[data-method]').length,4);
 assert(type('produto que não existe').includes('')&&!$('#quickNotFound').hidden);assert($('#quickProductAction').disabled);
 type('2ª via');assert($('#quickSuggestions').textContent.includes('Segunda via'));assert($('#quickNotFound').hidden);
 type('Cartão PVC');$('#quickUnitPrice').value='-3,50';$('#quickUnitPrice').dispatchEvent(new w.Event('input'));assert($('#quickProductAction').disabled);
 $('#quickUnitPrice').value='3,50';$('#quickUnitPrice').dispatchEvent(new w.Event('input'));assert.equal($('#quickProductAction').textContent,'Cadastrar e adicionar');assert(!$('#quickProductAction').disabled);
 $('#quickProductAction').click();await pause();await pause();
 assert.equal(created.length,1);assert.deepEqual([created[0].nome,created[0].unidade_venda,created[0].preco_padrao,created[0].categoria_id],['Cartão PVC','unidade',3.5,'c1']);
 assert($('#quickCart').textContent.includes('Cartão PVC'));assert.equal($('#quickSearch').value,'');assert.equal($('#quickUnitPrice').value,'');
 assert(type('sem preço').includes('Preço não cadastrado'));$('#quickSuggestions button').click();assert($('#quickProductAction').disabled);
 type('papel');$('#quickSuggestions button').click();assert.equal($('#quickUnitPrice').value,'5,00');assert($('#quickUnitPrice').readOnly);assert.equal($('#quickProductAction').textContent,'Adicionar à venda');$('#quickProductAction').click();
 choose('papel');choose('xer');
 assert.equal($('#quickCart').querySelectorAll('.quick-cart-row').length,3);assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 14,00');
 $('[data-product-id=p3] [data-qty="1"]').click();$('[data-product-id=p3] [data-qty="1"]').click();assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 15,00');
 assert($('#quickFinish').disabled);$('#quickSaleForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await pause();assert.equal(saved.length,0);
 $('[data-method="PIX"]').click();assert.equal($('#quickMethod').value,'PIX');assert.equal(d.querySelectorAll('[data-method][aria-pressed=true]').length,1);
 $('[data-method="Cartão de crédito"]').click();assert.equal($('#quickMethod').value,'Cartão de crédito');assert.equal($('[data-method="PIX"]').getAttribute('aria-pressed'),'false');assert(!$('#quickFinish').disabled);
 $('#quickSaleForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
 $('#quickSaleForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 assert.equal(saved.length,1);assert.deepEqual(saved[0].itens,[{produto_id:'new1',quantidade:1},{produto_id:'p1',quantidade:2},{produto_id:'p3',quantidade:3}]);assert.equal(saved[0].subtotal_bruto,'15.00');assert.equal(saved[0].desconto_valor,'0.00');assert.equal(saved[0].valor_vendido,'15.00');assert.equal(saved[0].forma_pagamento,'Cartão de crédito');assert.equal(saved[0].cliente_nome,'Cliente Balcão');assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 0,00');
 assert.equal($('#quickMethod').value,'');assert.equal(d.querySelectorAll('[data-method][aria-pressed=true]').length,0);assert($('#quickFinish').disabled);
 for(const method of ['PIX','Dinheiro','Cartão de débito','Cartão de crédito']){choose('xer');$(`[data-method="${method}"]`).click();assert(!$('#quickFinish').disabled);$('#quickSaleForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();assert.equal(saved.at(-1).forma_pagamento,method);assert.equal($('#quickMethod').value,'');}
 choose('papel');choose('papel');const discount=$('#quickDiscount');
 discount.value='1,25';discount.dispatchEvent(new w.Event('input'));assert.equal($('#quickSubtotal').textContent.replace(/\s/g,' '),'R$ 10,00');assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 8,75');
 discount.value='10,00';discount.dispatchEvent(new w.Event('input'));assert($('#quickFinish').disabled);assert(!$('#quickDiscountError').hidden);
 discount.value='12,00';discount.dispatchEvent(new w.Event('input'));assert($('#quickFinish').disabled);assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 0,00');
 discount.value='-1,00';discount.dispatchEvent(new w.Event('input'));assert($('#quickFinish').disabled);
 discount.value='7,50';discount.dispatchEvent(new w.Event('input'));$('[data-product-id=p1] [data-qty="-1"]').click();assert($('#quickFinish').disabled);assert(!$('#quickDiscountError').hidden);
 $('[data-product-id=p1] [data-remove]').click();assert($('#quickFinish').disabled);assert(!$('#quickDiscountError').hidden);choose('papel');
 discount.value='2,50';discount.dispatchEvent(new w.Event('input'));$('[data-method="PIX"]').click();assert.equal($('#quickTotal').textContent.replace(/\s/g,' '),'R$ 2,50');
 $('#quickSaleForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();assert.equal(saved.at(-1).subtotal_bruto,'5.00');assert.equal(saved.at(-1).desconto_valor,'2.50');assert.equal(saved.at(-1).valor_vendido,'2.50');assert.equal(discount.value,'');
 assert($('#quickSalesList')?.textContent.includes('')!==false);
 $('#quickHistoryTrigger').click();await pause();assert($('#quickHistoryDialog').open);assert($('#quickSalesList').textContent.includes('Papel Fotográfico'));
 $('#quickSalesList [data-payments-quick]').click();await pause();assert($('#quickSaleAction').textContent.includes('PIX'));
 const before=calls.filter(url=>url.startsWith('/api/produtos')).length;
 d.dispatchEvent(new w.Event('publigraf:products-changed'));await pause();assert.equal(calls.filter(url=>url.startsWith('/api/produtos')).length,before+2);
 await w.showQuickSales();assert.equal($('#quickMethod').value,'');assert.equal(d.querySelectorAll('[data-method][aria-pressed=true]').length,0);assert($('#quickFinish').disabled);
 categories=[];type('Caneta');$('#quickUnitPrice').value='2,50';$('#quickUnitPrice').dispatchEvent(new w.Event('input'));$('#quickProductAction').click();await pause();await pause();
 assert.equal(created.length,1);assert($('#quickCatalogHint').textContent.includes('Gráfica Rápida'));assert.equal($('#quickSearch').value,'Caneta');
 assert.deepEqual(errors,[]);console.log('OK: catálogo paginado, busca tolerante, cadastro oficial, pagamento obrigatório, carrinho, data, histórico e pagamentos.');dom.window.close();
})().catch(error=>{console.error(error);dom.window.close();process.exitCode=1});
