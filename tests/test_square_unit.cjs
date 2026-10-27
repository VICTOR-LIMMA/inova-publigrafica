const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('orcamento-publigraf.html','utf8');
const extract=name=>{
 const start=html.indexOf(`  function ${name}(`);
 assert(start>=0,`${name} ausente`);
 const match=html.slice(start).match(/^  function [\s\S]*?\n  }/);
 assert(match,`${name} não fecha`);
 return match[0];
};
const code=['measuredUnitPrice','measuredUnitTotal','itemTotal','updateMeasuredAmount']
 .map(extract).join('\n')+'\nthis.functions={measuredUnitPrice,measuredUnitTotal,itemTotal,updateMeasuredAmount};';
const scope={Math,Number,window:{linearMeterTotal:()=>0}};vm.createContext(scope);vm.runInContext(code,scope);
const {measuredUnitPrice,measuredUnitTotal,updateMeasuredAmount,itemTotal}=scope.functions;
for(const [w,h,q,unit,total] of [[40,60,1,69.9,69.9],[40,60,10,69.9,699],
 [100,100,10,100,1000],[5,5,100,69.9,6990],[12.5,20.5,3,69.9,209.7]]){
 const item={unidade:'metro_quadrado_unitario',largura_cm:w,altura_cm:h,qtd:q,preco_m2:100,preco_minimo:69.9};
 assert.equal(measuredUnitPrice(item),unit);assert.equal(measuredUnitTotal(item),total);
 updateMeasuredAmount(item);assert.equal(item.valor,unit);assert.equal(itemTotal(item),total);
}
const wa=require('../assets/js/whatsapp-center.js');
const item={unidade:'metro_quadrado_unitario',desc:'Peça',qtd:10,valor:69.9,valorTotal:699,
 largura_cm:40,altura_cm:60,preco_m2:100,preco_minimo:69.9};
assert(wa.itemLines({items:[item]},true).replaceAll('\u00a0',' ').includes('Metro quadrado por unidade — 40 × 60 cm — R$ 699,00'));
assert.equal(wa.lineTotal(item),699);
console.log('OK: fórmulas do formulário, mínimo por unidade, decimais e WhatsApp.');
