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

  async function readFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.csv')) return parseCsv(await file.text());
    if (!name.endsWith('.xlsx')) throw new Error('Escolha uma planilha .xlsx ou um arquivo .csv.');
    if (!window.XLSX) throw new Error('Não foi possível carregar o leitor de Excel. Tente novamente ou use CSV.');
    const workbook = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return window.XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '', raw: false });
  }

  async function importRows(rows) {
    const response = await fetch('/api/produtos/importar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ linhas: rows }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body?.erro?.mensagem || body?.message || 'Não foi possível importar a planilha.');
    return body;
  }

  function mount() {
    const catalogView = view();
    if (!catalogView || catalogView.dataset.resource !== 'produtos' || catalogView.dataset.editing === 'true' || document.getElementById('productImportBox')) return;
    const form = document.getElementById('catalogForm'), card = form?.closest('.catalog-card');
    if (!card) return;
    const box = document.createElement('section');
    box.className = 'product-import'; box.id = 'productImportBox';
    box.innerHTML = `<h3>Importar produtos por planilha</h3><p>Envie Excel (.xlsx) ou CSV. Colunas: <b>Nome</b>, <b>Categoria</b>, Descrição, Unidade, Preço padrão (por m² se aplicável), <b>Preço mínimo</b> (obrigatório para produtos por m²), Permite medida e Ativo.</p><div class="product-import-controls"><input id="productImportFile" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"><button class="mini-btn" type="button" id="productImportButton" disabled>Importar produtos</button></div><div id="productImportResult" aria-live="polite"></div>`;
    card.append(box);
    const input = box.querySelector('#productImportFile'), button = box.querySelector('#productImportButton'), result = box.querySelector('#productImportResult');
    input.addEventListener('change', () => { button.disabled = !input.files?.[0]; result.innerHTML = ''; });
    button.addEventListener('click', async () => {
      const file = input.files?.[0]; if (!file) return;
      button.disabled = true; button.textContent = 'Importando...';
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('Use uma planilha de até 2 MB por importação.');
        const report = await importRows(normalizeRows(await readFile(file)));
        const errors = (report.erros || []).slice(0, 8).map(error => `<li>Linha ${error.linha}: ${escapeHtml(error.mensagem)}</li>`).join('');
        result.innerHTML = `<div class="product-import-result success"><b>${report.importados} produto(s) importado(s)</b> · ${report.ignorados} repetido(s) ignorado(s).${errors ? `<ul>${errors}</ul>` : ''}${(report.erros || []).length > 8 ? '<small>Há mais erros na planilha; corrija as linhas e importe novamente.</small>' : ''}</div>`;
        document.getElementById('catalogSearch')?.dispatchEvent(new Event('change'));
      } catch (error) { result.innerHTML = `<div class="product-import-result error">${escapeHtml(error.message || 'Não foi possível importar a planilha.')}</div>`; }
      finally { button.disabled = false; button.textContent = 'Importar produtos'; }
    });
  }

  new MutationObserver(mount).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', mount);
})();
