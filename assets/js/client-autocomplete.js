/* Mantém o cadastro de clientes em memória para sugerir nomes sem uma requisição por tecla. */
(function () {
  const name = document.getElementById('cNome');
  const phone = document.getElementById('cTelefone');
  const documentNumber = document.getElementById('cDoc');
  if (!name || !phone || !documentNumber) return;

  const field = name.closest('.field');
  const list = document.createElement('div');
  const status = document.createElement('div');
  const message = document.createElement('span');
  const saveButton = document.createElement('button');
  field.classList.add('client-lookup-field');
  list.id = 'clientSuggestions';
  list.className = 'client-lookup-results no-print';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Clientes encontrados');
  list.hidden = true;
  status.className = 'client-lookup-status no-print';
  status.setAttribute('role', 'status');
  status.hidden = true;
  saveButton.type = 'button';
  saveButton.className = 'client-lookup-save';
  saveButton.textContent = 'Cadastrar';
  saveButton.title = 'Cadastrar este cliente com os dados preenchidos';
  saveButton.hidden = true;
  status.append(message, saveButton);
  name.after(list, status);
  name.autocomplete = 'off';
  name.setAttribute('aria-autocomplete', 'list');
  name.setAttribute('aria-controls', list.id);
  name.setAttribute('aria-expanded', 'false');

  let chosen = null;
  let filled = null;
  let clientsCache = [];
  let cacheLoaded = false;
  let cacheAt = 0;
  let loadPromise = null;
  let exactCount = 0;

  function normalized(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  }

  function label(value, kind = 'info') {
    message.textContent = value;
    status.dataset.state = kind;
    status.hidden = !value;
    saveButton.hidden = kind !== 'new';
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

  function loadClients(force = false) {
    if (loadPromise) return loadPromise;
    if (cacheLoaded && !force) return Promise.resolve(clientsCache);
    loadPromise = (async () => {
      const all = [];
      let page = 1;
      let pages = 1;
      do {
        const response = await fetch(`/api/clientes?somente_ativos=1&pagina=${page}&por_pagina=100`);
        if (!response.ok) throw new Error('Falha ao carregar clientes');
        const payload = await response.json();
        all.push(...(Array.isArray(payload.dados) ? payload.dados : []).filter(client => client.ativo));
        pages = Number(payload.total_paginas) || 1;
        page++;
      } while (page <= pages);
      clientsCache = all;
      cacheLoaded = true;
      cacheAt = Date.now();
      return clientsCache;
    })().finally(() => { loadPromise = null; });
    return loadPromise;
  }

  function showMatches() {
    if (chosen) return;
    const value = normalized(name.value);
    if (!value) { closeList(); label(''); return; }
    if (!cacheLoaded) {
      label('Carregando clientes...');
      loadClients().then(showMatches).catch(() => {
        label('Busca indisponível agora. Você ainda pode digitar o nome normalmente.', 'error');
      });
      return;
    }
    const matches = clientsCache.filter(client =>
      normalized(client.nome).includes(value) || normalized(client.nome_fantasia).includes(value));
    const exact = matches.filter(client => normalized(client.nome) === value);
    exactCount = exact.length;
    if (exact.length === 1) { selectClient(exact[0]); return; }
    if (field.contains(document.activeElement)) render(matches.slice(0, 8), matches.length > 8);
    else closeList();
    if (exact.length > 1) label('Há mais de um cadastro com esse nome. Selecione o cliente na lista.');
    else if (matches.length) label('Selecione um cliente ou continue com um nome novo.');
    else if (value.length > 1) label('Novo cliente', 'new');
    else label('Continue digitando para buscar clientes.');
  }

  function startSearch() {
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
    exactCount = 0;
    showMatches();
  }

  async function registerClient() {
    const clientName = name.value.trim();
    const documentValue = documentNumber.value.trim();
    const digits = documentValue.replace(/\D/g, '');
    if (clientName.length < 2) { label('Informe o nome do cliente antes de cadastrar.', 'new'); return; }
    if (documentValue && ![11, 14].includes(digits.length)) {
      label('CPF deve ter 11 dígitos; CNPJ, 14. Corrija ou deixe vazio.', 'new');
      return;
    }
    const docSave = document.getElementById('btnSalvar');
    const wasDisabled = docSave?.disabled;
    saveButton.disabled = true;
    saveButton.textContent = 'Salvando...';
    name.disabled = phone.disabled = documentNumber.disabled = true;
    if (docSave) docSave.disabled = true;
    try {
      // Atualiza antes de criar: outra pessoa pode ter cadastrado o mesmo nome neste intervalo.
      await loadClients(true);
      const existing = clientsCache.filter(client => normalized(client.nome) === normalized(clientName));
      if (existing.length === 1) {
        const savedDigits = String(existing[0].documento || '').replace(/\D/g, '');
        if (digits && savedDigits && digits !== savedDigits) {
          label('Já existe cliente com esse nome e outro CPF/CNPJ. Confira o cadastro.', 'new');
          return;
        }
        selectClient(existing[0]);
        return;
      }
      if (existing.length > 1) {
        label('Este nome já está cadastrado. Selecione o cliente na lista.', 'error');
        return;
      }
      if (digits && clientsCache.some(client =>
        String(client.documento || '').replace(/\D/g, '') === digits)) {
        label('CPF/CNPJ já cadastrado. Confira o número antes de salvar.', 'new');
        return;
      }
      const response = await fetch('/api/clientes', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({nome: clientName, tipo: digits.length === 14 ? 'juridica' : 'fisica',
          telefone: phone.value.trim(), documento: documentValue}),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error?.message || 'Não foi possível cadastrar o cliente.');
      }
      const created = await response.json();
      clientsCache.push(created);
      selectClient(created);
      label('Cliente cadastrado e vinculado a este documento.', 'selected');
    } catch (error) {
      label(error.message || 'Não foi possível cadastrar o cliente.', 'new');
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Cadastrar';
      name.disabled = phone.disabled = documentNumber.disabled = false;
      if (docSave) docSave.disabled = wasDisabled;
    }
  }

  saveButton.addEventListener('click', registerClient);
  name.addEventListener('input', startSearch);
  name.addEventListener('focus', () => {
    if (!chosen && name.value.trim()) startSearch();
    if (cacheLoaded && Date.now() - cacheAt > 120000) loadClients(true).then(showMatches).catch(() => {});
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
    if (!chosen && name.value.trim() && cacheLoaded && !exactCount)
      label('Novo cliente', 'new');
  }, 120));
  document.addEventListener('click', event => { if (!field.contains(event.target)) closeList(); });
  document.addEventListener('publigraf:client-field-changed', () => {
    closeList();
    chosen = name.dataset.clientId ? {id: name.dataset.clientId, nome: name.value} : null;
    filled = chosen ? {phone: phone.value, documentNumber: documentNumber.value} : null;
    exactCount = 0;
    label(chosen ? 'Cliente cadastrado · dados salvos neste documento' : '');
  });
  document.addEventListener('publigraf:clients-changed', () => {
    loadClients(true).then(showMatches).catch(() => {});
  });
  loadClients().then(showMatches).catch(() => {});
})();
