/* Pesquisa visual compartilhada, sem alterar registros ou permissões. */
(function () {
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function matches(term, client, number) {
    const query = normalize(term);
    if (!query) return true;
    const numeric = query.replace(/^#\s*/, '');
    return normalize(client).includes(query) || /^\d+$/.test(numeric) && (
      String(number ?? '').padStart(6, '0').includes(numeric) ||
      String(number ?? '').replace(/^0+/, '') === numeric.replace(/^0+/, '')
    );
  }
  function mount(host, {id, label, hint, onChange}) {
    host.innerHTML = `<form class="record-search" role="search"><label for="${escape(id)}">${escape(label)}</label><div><input type="search" id="${escape(id)}" placeholder="Nome do cliente ou número" autocomplete="off" maxlength="100"><button type="submit" class="mini-btn">Buscar</button><button type="button" class="mini-btn" data-search-clear hidden>Limpar</button></div><small>${escape(hint)}</small></form>`;
    const form = host.querySelector('form'), input = form.querySelector('input'), clear = form.querySelector('[data-search-clear]');
    let timer;
    const apply = () => { clearTimeout(timer); if (!form.isConnected) return; clear.hidden = !input.value; onChange(input.value.trim()); };
    const reset = () => { input.value = ''; apply(); };
    form.onsubmit = event => { event.preventDefault(); apply(); };
    input.oninput = () => { clearTimeout(timer); clear.hidden = !input.value; if (!input.value.trim()) apply(); else timer = setTimeout(apply, 250); };
    clear.onclick = () => { reset(); input.focus(); };
    return {reset};
  }
  window.publigrafRecordSearch = {matches, mount};
})();
