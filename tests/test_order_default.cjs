const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(process.argv[2] || 'orcamento-publigraf.html', 'utf8');
const extract = name => {
  const match = html.match(new RegExp(`  function ${name}\\([^]*?\\n  }`));
  assert(match, `Função ${name} não encontrada`);
  return match[0];
};
const field = () => ({value: '', dataset: {}, classList: {toggle() {}}, innerHTML: ''});
const fields = {};
const document = {body: {classList: {toggle() {}}}, dispatchEvent() {}, getElementById: id => fields[id] ||= field()};
const els = Object.fromEntries(['tipo','data','status','motivoRecusa','loja','prazoEntrega','docNum','nome','telefone','vendedor','doc','descReais','descPerc','validade','formaPagamento','valorPago'].map(key => [key, field()]));
els.status = {options: [], selected: '', get value() {return this.selected}, set value(value) {this.selected = this.options.some(x => x.value === value) ? value : ''}, replaceChildren(...options) {this.options = options; this.selected = options[0]?.value || ''}, add(option) {this.options.push(option)}};
const code = `
  ${html.match(/  const budgetStatuses = [^\n]+/)[0]}
  ${html.match(/  const orderStatuses = [^\n]+/)[0]}
  let items = [], itemSeq = 0, currentDocId = null, currentCreator = null,
      currentDocNumber = null, draftDocId = '', savedMessageDoc = null, savedMessageFingerprint = null;
  const todayISO = () => '2026-10-10';
  const syncRejectionField = () => {}, syncWhatsAppButton = () => {};
  const itemTotal = item => item.qtd * item.valor;
  const newItem = (desc,qtd,valor,entregaStatus) => ({desc,qtd,valor,entregaStatus});
  const messageFingerprint = () => '';
  ${extract('syncDocumentPresentation')}
  const renderItems = () => syncDocumentPresentation();
  ${extract('resetForm')}
  ${extract('collectDoc')}
  ${extract('loadDoc')}
  ${html.match(/  window.startNewDocument = function[^]*?\n  };/)[0]}
  window.startNewDocument('Pedido');
  assert.equal(els.status.options[0].value, 'Arte-Final');
  assert.equal(els.status.value, 'Arte-Final');
  assert.equal(collectDoc().status, 'Arte-Final');
  els.status.value = 'Produção'; renderItems();
  assert.equal(collectDoc().status, 'Produção');
  window.startNewDocument();
  assert.equal(els.status.value, 'Arte-Final');
  els.status.value = 'Entregue'; resetForm();
  assert.equal(els.status.value, 'Arte-Final');
  for (const status of ['Enviar para produção','Produção','Entregue','Pronto']) {
    loadDoc({id: 'existente', number: 8, tipo: 'Pedido', status});
    assert.equal(els.status.value, status);
    assert.equal(collectDoc().status, status);
  }
  window.startNewDocument('Orçamento');
  assert.equal(els.status.value, 'Aguardando aprovação');
`;
vm.runInNewContext(code, {assert, els, document, window: {publigrafDocumentType: 'Pedido'}, Event: class {}, Option: class {constructor(text,value) {this.text=text;this.value=value}}, crypto: {randomUUID: () => 'novo'}});
console.log('OK: padrão, primeira opção, salvar, escolha manual, Novo, limpar, edição e orçamento.');
