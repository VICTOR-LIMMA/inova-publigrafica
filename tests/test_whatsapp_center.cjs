const assert=require('node:assert/strict');
const wa=require('../assets/js/whatsapp-center.js');
const c={nome:'Camila Silva'},item={desc:'Banner',qtd:1,valor:90,largura_cm:90,altura_cm:120};
const budget={tipo:'Orçamento',number:'000-115',items:[item],total:90};
assert.equal(wa.phone('(71) 99999-8888').number,'5571999998888');
assert.equal(wa.phone('55 (71) 99999-8888').number,'5571999998888');
assert.equal(wa.phone('(55) 99999-8888').number,'5555999998888');
assert.equal(wa.phone('+1 (212) 555-1234').number,'12125551234');
assert.equal(wa.phone('0044 20 7946 0958').number,'442079460958');
for(const n of ['', '123','00000000000','5571123'])assert(wa.phone(n).error);
assert.deepEqual(wa.contexts,{budget:['budget','followup1','followup3','followup5'],order:['info','ready'],client:['quick']});
const text=wa.message('budget',budget,c,['Pix']).replaceAll('\u00a0',' ');
assert.equal(text,'*Cliente:* Camila Silva\n\n📄 Segue abaixo orçamento solicitado:\n\n📌 1x Banner (90 × 120 cm) — R$ 90,00\n\n*Total do Orçamento - R$ 90,00*\n\n*Formas de Pagamento:*💰\n📌 Pix');
assert(wa.message('budget',budget,c,['Pix','Dinheiro']).includes('📌 Pix\n📌 Dinheiro'));
const multi={...budget,items:[item,{desc:'Grátis',qtd:1,valor:0},{desc:'Adesivo',qtd:2,valor:10}]};
assert(!wa.message('budget',multi,c).includes('Grátis'));assert(wa.message('budget',multi,c).includes('2x Adesivo —'));
assert.equal(wa.lineTotal({unidade:'metro_linear',valorTotal:54,qtd:3,valor:90}),54);
assert.equal(wa.lineTotal({quantidade:2,valor_total:33}),33);
for(const model of ['followup1','followup3','followup5']){
 const t=wa.message(model,budget,c);assert(!t.includes('Cobrar retorno'));assert(t.includes('bom dia'));assert(!t.includes('undefined'));
}
const order={...multi,tipo:'Pedido',status:'Produção',valorPago:40,valorRestante:50,observacoes:'SEGREDO',custo:1000};
const info=wa.message('info',order,c).replaceAll('\u00a0',' ');assert(info.includes('*Nome:* Camila Silva'));assert(info.includes('Pago - R$ 40,00'));assert(info.includes('Pendente - R$ 50,00'));
assert(wa.message('info',{...order,valorPago:90,valorRestante:0},c).replaceAll('\u00a0',' ').includes('Pendente - R$ 0,00'));
assert.throws(()=>wa.message('ready',order,c));assert(!wa.ready({...order,status:'Pronto'}));
order.status='Disponível para Retirada';const ready=wa.message('ready',order,c);
for(const bad of ['R$','SEGREDO','1000','null','undefined','Pagamento'])assert(!ready.includes(bad));
assert(ready.includes('*000-115*'));assert(ready.includes('Grátis'));assert(ready.includes('2x Adesivo'));
assert(!wa.message('ready',{...order,items:[{}]},c).includes('*Itens:*'));
assert(wa.message('ready',order,{nome:'Cliente Balcão'}).includes('Olá, tudo bem? 😁'));
assert.equal(wa.message('quick',null,c),'Olá, Camila! Tudo bem? 😊');
assert.equal(wa.message('quick',null,{}),'Olá, tudo bem? 😊');
assert.equal(wa.number({number:'000118'}),'000118');
for(const model of Object.keys(wa.models)){
 for(const doc of [null,budget,order])if(!wa.contexts[doc===null?'client':doc.tipo==='Orçamento'?'budget':'order'].includes(model))assert.throws(()=>wa.message(model,doc,c));
}
assert(!wa.message('budget',budget,c,null).includes('null'));
assert.equal(decodeURIComponent(encodeURIComponent(ready)),ready);
console.log('OK: 7 modelos separados, textos, medidas, valores, número literal, telefones e conteúdo público.');

// O texto do modal deve atravessar o link sem nenhuma transformação prévia.
const edited=`*Pedido Pronto*

Olá, Igor! Tudo bem? 😁

✅ O pedido nº *000038* está disponível para retirada!

🛎 *Itens:*
📌 1x Panfletos Personalizados - Tam.: 10x14 cm - Couchê 90g - 4x0 Cores

🕗 Nosso horário de funcionamento é de Segunda a Sábado, das 9h às 18h.`;
let calls=[];const originalOpen=globalThis.open;globalThis.open=(...args)=>calls.push(args);
try{
 wa.abrirWhatsApp('(71) 99999-8888',edited);
 const [link,target,features]=calls[0],url=new URL(link);
 assert.equal(url.hostname,'web.whatsapp.com');assert.equal(url.pathname,'/send');assert.equal(url.searchParams.get('phone'),'5571999998888');assert.equal(url.searchParams.get('text'),edited);
 assert.equal(target,'_blank');assert.equal(features,'noopener,noreferrer');
 assert(link.includes('%F0%9F'));assert(!link.includes('%EF%BF%BD'));assert(!link.includes('%25F0'));
 for(const emoji of ['😁','✅','🛎','📌','🕗'])assert(url.searchParams.get('text').includes(emoji));
 console.log(edited);console.log(link);console.log(url.searchParams.get('text'));console.log(url.searchParams.get('text')===edited);
 for(const text of ['100% + & # ? = / %F0%9F 😁\nSegunda linha','é 👨‍👩‍👧‍👦 👍🏽 🇧🇷',...['budget','followup1','followup3','followup5'].map(m=>wa.message(m,budget,c)),wa.message('info',order,c),ready,wa.message('quick',null,c)]){
  wa.abrirWhatsApp('5571999998888',text);assert.equal(new URL(calls.at(-1)[0]).searchParams.get('text'),text);
 }
 const navDescriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 try{
  for(const nav of [{userAgent:'Android'},{userAgent:'iPhone'},{userAgent:'iPad'},{userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}]){
   Object.defineProperty(globalThis,'navigator',{configurable:true,value:nav});
   wa.abrirWhatsApp('5571999998888',edited);
   const mobileUrl=new URL(calls.at(-1)[0]);
   assert.equal(mobileUrl.hostname,'api.whatsapp.com');assert.equal(mobileUrl.pathname,'/send');
   assert.equal(mobileUrl.searchParams.get('phone'),'5571999998888');assert.equal(mobileUrl.searchParams.get('text'),edited);
  }
 }finally{if(navDescriptor)Object.defineProperty(globalThis,'navigator',navDescriptor);else delete globalThis.navigator;}
 const count=calls.length;assert.throws(()=>wa.abrirWhatsApp('123',edited));assert.equal(calls.length,count);
 const oldError=console.error;console.error=()=>{};
 try{for(const bad of ['Texto �','Texto \uD83D'])assert.throws(()=>wa.abrirWhatsApp('5571999998888',bad));}finally{console.error=oldError;}
 assert.equal(calls.length,count);
}finally{globalThis.open=originalOpen;}
console.log('URLSearchParams: texto obrigatório, emojis, acentos, quebras, asteriscos e sete modelos preservados.');
