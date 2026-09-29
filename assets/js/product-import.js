/* Importação de catálogo: lê arquivos localmente e envia apenas linhas JSON. */
(() => {
  const view = () => document.getElementById('catalogView');
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);

  function field(row, names) {
    const entries = Object.entries(row || {}).map(([key, value]) => [normalize(key), value]);
    for (const name of names) {
      const found = entries.find(([key]) => key === name);
      if (found) return found[1];
    }
    return '';
  }

  function normalizeRows(rows) {
    return rows.filter(row => Object.values(row || {}).some(value => String(value ?? '').trim())).map(row => ({
      nome: field(row, ['nome', 'produto', 'produto_servico', 'produto_ou_servico']),
      categoria: field(row, ['categoria', 'categoria_nome']),
      descricao: field(row, ['descricao', 'detalhes']),
      unidade_venda: field(row, ['unidade_venda', 'unidade', 'unidade_de_venda']),
      preco_padrao: field(row, ['preco_padrao', 'preco', 'valor', 'valor_padrao']),
      preco_minimo: field(row, ['preco_minimo', 'valor_minimo', 'minimo_do_item', 'minimo_por_peca']),
      permite_medida: field(row, ['permite_medida', 'permite_informar_medidas', 'medidas']),
      ativo: field(row, ['ativo', 'cadastro_ativo']),
    }));
  }

  function parseCsv(text) {
    const rows = []; let row = [], cell = '', quoted = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index], next = text[index + 1];
      if (char === '"' && quoted && next === '"') { cell += char; index += 1; }
      else if (char === '"') quoted = !quoted;
      else if ((char === ';' || char === ',') && !quoted) { row.push(cell); cell = ''; }
      else if ((char === '\n' || char === '\r') && !quoted) { if (char === '\r' && next === '\n') index += 1; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    const [headers = [], ...records] = rows;
    return records.map(record => Object.fromEntries(headers.map((header, index) => [header.replace(/^\uFEFF/, '').trim(), (record[index] || '').trim()])));
  }

  async function excelPayload(file) {
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('Não foi possível ler o arquivo Excel.'));
      reader.readAsDataURL(file);
    });
    return { arquivo_xlsx_base64: encoded };
  }

  async function importPayload(payload) {
    const response = await fetch('/api/produtos/importar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(payload) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 403) throw new Error('A importação de produtos exige acesso de administrador.');
      throw new Error(body?.error?.message || body?.erro?.mensagem || body?.message || 'Não foi possível importar a planilha.');
    }
    return body;
  }

  function mount() {
    const catalogView = view();
    if (!catalogView || catalogView.dataset.resource !== 'produtos' || catalogView.dataset.editing === 'true' || document.getElementById('productImportBox')) return;
    const form = document.getElementById('catalogForm'), card = form?.closest('.catalog-card');
    if (!card) return;
    const box = document.createElement('section');
    box.className = 'product-import'; box.id = 'productImportBox';
    box.innerHTML = `<h3>Importar produtos por planilha</h3><p>Preencha os produtos de preço fixo a partir da linha 2 da aba Produtos. <b>Nome</b> e <b>Categoria</b> são obrigatórios; as outras colunas do modelo podem ficar vazias. Cadastre os produtos por m² manualmente. Envie .xlsx ou .csv com até 500 produtos e 2 MB. A importação exige acesso de administrador.</p><div class="product-import-controls"><input id="productImportFile" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"><button class="mini-btn" type="button" id="productImportButton" disabled>Importar produtos</button></div><div id="productImportResult" aria-live="polite"></div>`;
    card.append(box);
    const input = box.querySelector('#productImportFile'), button = box.querySelector('#productImportButton'), result = box.querySelector('#productImportResult');
    input.addEventListener('change', () => { button.disabled = !input.files?.[0]; result.innerHTML = ''; });
    button.addEventListener('click', async () => {
      const file = input.files?.[0]; if (!file) return;
      button.disabled = true; button.textContent = 'Importando...';
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('Use uma planilha de até 2 MB por importação.');
        const isExcel = file.name.toLowerCase().endsWith('.xlsx');
        if (!isExcel && !file.name.toLowerCase().endsWith('.csv')) throw new Error('Escolha uma planilha .xlsx ou um arquivo .csv.');
        let payload;
        if (isExcel) payload = await excelPayload(file);
        else {
          const rows = normalizeRows(parseCsv(await file.text()));
          if (!rows.length) throw new Error('A planilha está vazia. Preencha pelo menos um produto na aba Produtos, a partir da linha 2, e tente novamente.');
          if (rows.length > 500) throw new Error('Importe no máximo 500 produtos por vez.');
          payload = { linhas: rows };
        }
        const report = await importPayload(payload);
        const errors = (report.erros || []).slice(0, 8).map(error => `<li>Linha ${error.linha}: ${escapeHtml(error.mensagem)}</li>`).join('');
        const status = report.importados || !(report.erros || []).length ? 'success' : 'error';
        result.innerHTML = `<div class="product-import-result ${status}"><b>${report.importados ? `${report.importados} produto(s) importado(s)` : 'Nenhum produto importado'}</b> · ${report.ignorados} repetido(s) ignorado(s).${errors ? `<ul>${errors}</ul>` : ''}${(report.erros || []).length > 8 ? '<small>Há mais erros na planilha; corrija as linhas e importe novamente.</small>' : ''}</div>`;
        if (report.importados) document.getElementById('catalogSearch')?.dispatchEvent(new Event('change'));
      } catch (error) { result.innerHTML = `<div class="product-import-result error">${escapeHtml(error.message || 'Não foi possível importar a planilha.')}</div>`; }
      finally { button.disabled = false; button.textContent = 'Importar produtos'; }
    });
  }

  new MutationObserver(mount).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', mount);
})();
