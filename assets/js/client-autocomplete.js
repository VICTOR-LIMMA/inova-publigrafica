/* Busca clientes cadastrados enquanto o nome do orçamento ou pedido é digitado. */
(function () {
  const name = document.getElementById('cNome');
  const phone = document.getElementById('cTelefone');
  const documentNumber = document.getElementById('cDoc');
  if (!name || !phone || !documentNumber) return;

  const field = name.closest('.field');
  const list = document.createElement('div');
  const status = document.createElement('small');
  field.classList.add('client-lookup-field');
  list.id = 'clientSuggestions';
  list.className = 'client-lookup-results no-print';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Clientes encontrados');
  list.hidden = true;
  status.className = 'client-lookup-status no-print';
  status.setAttribute('role', 'status');
  status.hidden = true;
  name.after(list, status);
  name.autocomplete = 'off';
  name.setAttribute('aria-autocomplete', 'list');
  name.setAttribute('aria-controls', list.id);
  name.setAttribute('aria-expanded', 'false');

  let chosen = null;
  let filled = null;
  let timer = null;
  let requestId = 0;
  let exactCount = 0;
  let searchSucceeded = false;

  function normalized(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  }

  function label(value, kind = 'info') {
    status.textContent = value;
    status.dataset.state = kind;
    status.hidden = !value;
  }

  function closeList() {
    list.hidden = true;
    name.setAttribute('aria-expanded', 'false');
  }

  function selectClient(client) {
    chosen = {id: client.id, nome: client.nome};
    name.value = client.nome;
    name.dataset.clientId = client.id;
    phone.value = client.telefone || client.whatsapp || '';
    documentNumber.value = client.documento || '';
    filled = {phone: phone.value, documentNumber: documentNumber.value};
    clearTimeout(timer);
    requestId++;
    closeList();
    label('Cliente cadastrado · dados preenchidos pelo cadastro', 'selected');
  }

  function render(clients, more) {
    list.replaceChildren();
    clients.forEach(client => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'option');
      const title = document.createElement('strong');
      const detail = document.createElement('small');
      title.textContent = client.nome;
      detail.textContent = [client.telefone || client.whatsapp, client.documento]
        .filter(Boolean).join(' · ') || 'Sem telefone cadastrado';
      button.append(title, detail);
      button.addEventListener('pointerdown', event => event.preventDefault());
      button.addEventListener('click', () => selectClient(client));
      list.append(button);
    });
    if (more) {
      const hint = document.createElement('small');
      hint.className = 'client-lookup-more';
      hint.textContent = 'Há mais resultados. Digite mais letras para refinar.';
      list.append(hint);
    }
    list.hidden = clients.length === 0;
    name.setAttribute('aria-expanded', String(clients.length > 0));
  }

  async function search(id, value) {
    try {
      const response = await fetch('/api/clientes?somente_ativos=1&por_pagina=20&busca=' + encodeURIComponent(value));
      if (!response.ok) throw new Error('Falha na busca');
      const data = await response.json();
      if (id !== requestId || normalized(name.value) !== normalized(value)) return;
      const clients = (Array.isArray(data.dados) ? data.dados : []).filter(client => client.ativo);
      const exact = clients.filter(client => normalized(client.nome) === normalized(value));
      searchSucceeded = true;
      exactCount = exact.length;
      if (exact.length === 1 && Number(data.total) === clients.length) {
        selectClient(exact[0]);
        return;
      }
      if (field.contains(document.activeElement)) render(clients, Number(data.total) > clients.length);
      else closeList();
      if (exact.length > 1) label('Há mais de um cadastro com esse nome. Selecione o cliente na lista.');
      else if (clients.length) label('Selecione um cliente ou continue com um nome novo.');
      else label('Novo cliente · não será cadastrado automaticamente', 'new');
    } catch (_) {
      if (id !== requestId) return;
      searchSucceeded = false;
      closeList();
      label('Busca indisponível agora. Você ainda pode digitar o nome normalmente.', 'error');
    }
  }

  function startSearch() {
    clearTimeout(timer);
    requestId++;
    closeList();
    if (chosen && normalized(name.value) !== normalized(chosen.nome)) {
      if (filled && phone.value === filled.phone) phone.value = '';
      if (filled && documentNumber.value === filled.documentNumber) documentNumber.value = '';
      chosen = null;
      filled = null;
      delete name.dataset.clientId;
    }
    if (chosen) {
      label('Cliente cadastrado · dados preenchidos pelo cadastro', 'selected');
      return;
    }
    searchSucceeded = false;
    exactCount = 0;
    const value = name.value.trim();
    if (value.length < 2) {
      label('');
      return;
    }
    label('Buscando clientes...');
    const id = requestId;
    timer = setTimeout(() => search(id, value), 180);
  }

  name.addEventListener('input', startSearch);
  name.addEventListener('focus', () => {
    if (!chosen && name.value.trim().length >= 2) startSearch();
  });
  name.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeList();
    if (event.key === 'ArrowDown' && !list.hidden) {
      const first = list.querySelector('button');
      if (first) { event.preventDefault(); first.focus(); }
    }
  });
  list.addEventListener('keydown', event => {
    if (event.key === 'Escape') { closeList(); name.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...list.querySelectorAll('button')];
    const next = buttons[buttons.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); name.focus(); }
  });
  name.addEventListener('blur', () => setTimeout(() => {
    if (field.contains(document.activeElement)) return;
    closeList();
    if (!chosen && name.value.trim() && searchSucceeded && !exactCount)
      label('Novo cliente · não será cadastrado automaticamente', 'new');
  }, 120));
  document.addEventListener('click', event => { if (!field.contains(event.target)) closeList(); });
  document.addEventListener('publigraf:client-field-changed', () => {
    clearTimeout(timer);
    requestId++;
    closeList();
    chosen = name.dataset.clientId ? {id: name.dataset.clientId, nome: name.value} : null;
    filled = chosen ? {phone: phone.value, documentNumber: documentNumber.value} : null;
    searchSucceeded = false;
    exactCount = 0;
    label(chosen ? 'Cliente cadastrado · dados salvos neste documento' : '');
  });
})();
