/* Consulta diária somente de leitura, independente do período financeiro. */
(function () {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money = value => Number(value || 0).toLocaleString('pt-BR', {style:'currency', currency:'BRL'});
  const dateBR = value => String(value || '').split('-').reverse().join('/');
  const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date());
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const reference = row => row.origem === 'venda_rapida' ? `Venda rápida ${row.id}` : `Pedido Nº ${String(row.numero).padStart(6, '0')}`;
  const origin = row => row.origem === 'venda_rapida' ? 'Venda rápida' : 'Pedido';
  let dialog, controller, data, scope, ascending = true;

  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'receiptsConference';
    dialog.setAttribute('aria-labelledby', 'receiptsTitle');
    dialog.innerHTML = `<header class="receipts-head"><div><h2 id="receiptsTitle">Conferência de recebimentos</h2><p data-day-heading></p></div><button type="button" class="mini-btn" data-close>Fechar</button></header>
      <p data-scope-note></p><div class="receipts-filters">
      <label>Dia consultado<input type="date" data-day required></label>
      <label>Buscar<input type="search" data-search placeholder="Referência, cliente ou descrição"></label>
      <label>Responsável<select data-actor><option value="">Todos</option></select></label>
      <label>Forma de pagamento<select data-method><option value="">Todos</option></select></label>
      <label>Origem<select data-origin><option value="">Todos</option><option>Pedido</option><option>Venda rápida</option></select></label></div>
      <div data-summary aria-live="polite"></div><div data-method-summary class="receipts-methods"></div>
      <p data-feedback role="status"></p><div class="receipts-scroll" tabindex="0" role="region" aria-label="Tabela de recebimentos">
      <table><thead><tr><th aria-sort="ascending"><button type="button" data-sort>Horário ↑</button></th><th>Lançado por</th><th>Origem</th><th>Referência</th><th>Cliente / descrição</th><th>Forma de pagamento</th><th>Valor recebido</th><th>Consulta</th></tr></thead><tbody></tbody></table></div>`;
    document.body.append(dialog);
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => { controller?.abort(); data = null; dialog.querySelector('tbody').replaceChildren(); });
    dialog.querySelector('[data-day]').onchange = load;
    for (const field of ['search', 'actor', 'method', 'origin']) dialog.querySelector(`[data-${field}]`).addEventListener('input', render);
    dialog.querySelector('[data-sort]').onclick = () => { ascending = !ascending; render(); };
    dialog.querySelector('tbody').onclick = async event => {
      const button = event.target.closest('[data-open-receipt]');
      if (!button || !data) return;
      const row = data.itens[Number(button.dataset.openReceipt)];
      dialog.close();
      if (row.origem === 'documento') window.openOrderDetail?.(row.numero);
      else if (row.origem === 'pedido_estruturado') {
        if (window.publigrafRouter?.navigate('producao')) await window.openProductionOrder?.(row.id);
      }
      else await window.openQuickSalePayments?.(row.id);
    };
  }

  function options(field, entries) {
    const select = dialog.querySelector(`[data-${field}]`), selected = select.value;
    select.innerHTML = '<option value="">Todos</option>' + entries.map(([id, label]) => `<option value="${escape(id)}">${escape(label)}</option>`).join('');
    select.value = entries.some(([id]) => id === selected) ? selected : '';
  }

  async function load() {
    controller?.abort();
    const request = controller = new AbortController();
    const day = dialog.querySelector('[data-day]').value;
    data = null;
    dialog.querySelector('tbody').replaceChildren();
    dialog.querySelector('[data-summary]').textContent = '';
    dialog.querySelector('[data-method-summary]').textContent = '';
    dialog.querySelector('[data-day-heading]').textContent = `${dateBR(day)} · America/Sao_Paulo`;
    const feedback = dialog.querySelector('[data-feedback]');
    if (!day) { feedback.textContent = 'Selecione o dia da consulta.'; return; }
    feedback.textContent = 'Carregando recebimentos…';
    try {
      const query = new URLSearchParams(scope);
      query.delete('inicio'); query.delete('fim'); query.set('dia', day);
      const response = await fetch(`/api/dashboard/recebimentos?${query}`, {signal:request.signal, cache:'no-store'});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (request !== controller || !dialog.open) return;
      data = result;
      const actors = new Map(data.itens.map(row => [row.responsavel_id || '__unknown', row.responsavel_nome || 'Responsável não registrado']));
      options('actor', [...actors].sort((a,b) => a[1].localeCompare(b[1], 'pt-BR')));
      options('method', [...new Set(data.itens.map(row => row.forma))].sort().map(method => [method,method]));
      render();
    } catch (error) {
      if (error.name !== 'AbortError' && request === controller) feedback.textContent = 'Não foi possível consultar os recebimentos. Selecione o dia novamente ou reabra a consulta.';
    }
  }

  function render() {
    if (!data) return;
    const search = normalize(dialog.querySelector('[data-search]').value.trim());
    const actor = dialog.querySelector('[data-actor]').value;
    const method = dialog.querySelector('[data-method]').value;
    const selectedOrigin = dialog.querySelector('[data-origin]').value;
    const rows = data.itens.map((row, index) => ({...row,index})).filter(row =>
      (!search || normalize(`${reference(row)} ${row.cliente} ${row.descricao}`).includes(search)) &&
      (!actor || (row.responsavel_id || '__unknown') === actor) && (!method || row.forma === method) &&
      (!selectedOrigin || origin(row) === selectedOrigin));
    rows.sort((a,b) => {
      if (!a.registrado_em || !b.registrado_em) return Number(!a.registrado_em) - Number(!b.registrado_em);
      return (ascending ? 1 : -1) * (a.registrado_em.localeCompare(b.registrado_em) || a.index - b.index);
    });
    dialog.querySelector('[data-sort]').textContent = `Horário ${ascending ? '↑' : '↓'}`;
    dialog.querySelector('th').setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    const subtotal = rows.reduce((sum,row) => sum + row.valor, 0);
    dialog.querySelector('[data-summary]').innerHTML = `<strong>Total geral do dia: ${money(data.total)}</strong> · ${data.quantidade} recebimentos<br><span>Resultados: ${rows.length} recebimentos · Subtotal dos resultados: ${money(subtotal)}</span>`;
    const methodTotals = new Map();
    rows.forEach(row => methodTotals.set(row.forma, (methodTotals.get(row.forma) || 0) + row.valor));
    dialog.querySelector('[data-method-summary]').innerHTML = `<span>Formas de pagamento — resultados:</span>` + [...methodTotals].map(([method,total]) => `<span class="receipts-method">${escape(method)}: <strong>${money(total)}</strong></span>`).join('');
    dialog.querySelector('[data-feedback]').textContent = rows.length ? 'Horários de registro no sistema. Lançamentos sem horário ficam ao final. Deslize a tabela para ver todas as colunas.' : data.quantidade ? 'Nenhum recebimento corresponde aos filtros.' : 'Nenhum recebimento encontrado para este dia.';
    dialog.querySelector('tbody').innerHTML = rows.map(row => `<tr><td>${escape(row.horario || 'Horário não registrado')}${row.data_divergente ? `<small class="receipts-date-note">Registrado em ${dateBR(row.data_registro)}. Data financeira: ${dateBR(row.data_financeira)}.</small>` : ''}</td>
      <td>${escape(row.responsavel_nome || 'Responsável não registrado')}</td><td>${origin(row)}</td>
      <td>${escape(reference(row))}</td><td>${escape(row.cliente)}<small>${escape(row.descricao)}</small></td>
      <td>${escape(row.forma)}</td><td class="receipts-value">${money(row.valor)}</td>
      <td><button type="button" class="mini-btn" data-open-receipt="${row.index}">${row.origem === 'venda_rapida' ? 'Consultar venda' : 'Abrir pedido'}</button></td></tr>`).join('');
  }

  window.openReceiptsConference = function (query) {
    if (!dialog) build();
    scope = new URLSearchParams(query);
    const start = scope.get('inicio'), end = scope.get('fim');
    const singleDay = start && start === end;
    dialog.querySelector('[data-day]').value = singleDay ? start : today();
    dialog.querySelector('[data-scope-note]').textContent = singleDay
      ? 'Consulta diária dos pagamentos efetivamente recebidos. Mantém os filtros financeiros do Dashboard.'
      : 'Consulta diária com total próprio. O indicador do Dashboard pode abranger vários dias; seu total não é o total desta tabela. Mantém os demais filtros financeiros.';
    for (const field of ['search','actor','method','origin']) dialog.querySelector(`[data-${field}]`).value = '';
    ascending = true;
    if (!dialog.open) dialog.showModal();
    load();
  };
})();
