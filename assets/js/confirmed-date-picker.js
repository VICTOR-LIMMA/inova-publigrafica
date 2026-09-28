/* Calendário com confirmação explícita para datas e meses, inclusive campos criados depois do carregamento. */
(function () {
  const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  let active = null;
  let panel = null;

  function today() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  function allowed(value) {
    const { input } = active;
    return (!input.min || value >= input.min) && (!input.max || value <= input.max);
  }

  function positionPanel() {
    if (!active || !panel) return;
    const rect = active.wrapper.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    panel.style.left = `${Math.max(10, Math.min(rect.left, window.innerWidth - width - 10))}px`;
    panel.style.top = `${rect.bottom + height + 10 <= window.innerHeight
      ? rect.bottom + 6 : Math.max(10, rect.top - height - 6)}px`;
  }

  function close(restoreFocus = false) {
    const input = active?.input;
    panel?.remove();
    panel = null;
    active = null;
    if (restoreFocus && input?.isConnected) input.focus({ preventScroll: true });
  }

  function move(offset) {
    if (active.monthOnly) {
      active.year += offset;
    } else {
      const next = new Date(active.year, active.month + offset, 1);
      active.year = next.getFullYear();
      active.month = next.getMonth();
    }
    render();
  }

  function render() {
    if (!active || !panel) return;
    const { year, month, draft, monthOnly, input } = active;
    const yearControl = `<input type="number" min="1900" max="2100" value="${year}" data-calendar-year aria-label="Ano do calendário">`;
    const monthControl = `<select data-calendar-month aria-label="Mês do calendário">${months.map((name, index) =>
      `<option value="${index}" ${index === month ? 'selected' : ''}>${name}</option>`).join('')}</select>`;
    let choices;
    if (monthOnly) {
      choices = `<div class="confirmed-date-months">${months.map((name, index) => {
        const value = `${year}-${String(index + 1).padStart(2, '0')}`;
        return `<button type="button" data-calendar-value="${value}" ${allowed(value) ? '' : 'disabled'}
          class="${value === draft ? 'selected' : ''}" aria-pressed="${value === draft}">${name.slice(0, 3)}</button>`;
      }).join('')}</div>`;
    } else {
      const first = (new Date(year, month, 1).getDay() + 6) % 7;
      const days = new Date(year, month + 1, 0).getDate();
      const cells = Array.from({ length: first }, () => '<span aria-hidden="true"></span>');
      for (let day = 1; day <= days; day += 1) {
        const value = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        cells.push(`<button type="button" data-calendar-value="${value}" ${allowed(value) ? '' : 'disabled'}
          class="${value === draft ? 'selected' : ''} ${value === today() ? 'today' : ''}"
          aria-label="${day} de ${months[month]} de ${year}" aria-pressed="${value === draft}">${day}</button>`);
      }
      choices = `<div class="confirmed-date-weekdays">${weekdays.map(day => `<span>${day}</span>`).join('')}</div>
        <div class="confirmed-date-days">${cells.join('')}</div>`;
    }
    panel.innerHTML = `<div class="confirmed-date-header">
      <button type="button" data-calendar-prev aria-label="${monthOnly ? 'Ano anterior' : 'Mês anterior'}">‹</button>
      ${monthOnly ? '<span>Escolha o mês</span>' : monthControl}${yearControl}
      <button type="button" data-calendar-next aria-label="${monthOnly ? 'Próximo ano' : 'Próximo mês'}">›</button>
      </div>${choices}<div class="confirmed-date-actions">
        <button type="button" data-calendar-clear ${input.required ? 'disabled' : ''}>Limpar</button>
        <button type="button" data-calendar-today ${allowed(today().slice(0, monthOnly ? 7 : 10)) ? '' : 'disabled'}>Hoje</button>
        <button type="button" class="confirmed-date-apply" data-calendar-confirm ${draft || !input.required ? '' : 'disabled'}>Confirmar</button>
      </div>`;
    positionPanel();
  }

  function open(input) {
    if (active?.input === input) return;
    close();
    const monthOnly = input.type === 'month';
    const current = input.value || today().slice(0, monthOnly ? 7 : 10);
    const [year, month] = current.split('-').map(Number);
    active = { input, wrapper: input.parentElement, monthOnly, draft: input.value,
      year, month: month - 1 };
    panel = document.createElement('div');
    panel.className = 'confirmed-date-popover';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', monthOnly ? 'Selecionar mês' : 'Selecionar data');
    (input.closest('dialog[open]') || document.body).appendChild(panel);
    render();
  }

  function confirm() {
    if (!active || (active.input.required && !active.draft)) return;
    const { input, draft } = active;
    const changed = input.value !== draft;
    input.value = draft;
    close(true);
    if (changed) {
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  document.addEventListener('click', event => {
    if (!panel || !panel.contains(event.target)) return;
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-calendar-prev')) move(-1);
    else if (button.hasAttribute('data-calendar-next')) move(1);
    else if (button.hasAttribute('data-calendar-value')) {
      active.draft = button.dataset.calendarValue;
      render();
      panel.querySelector(`[data-calendar-value="${active.draft}"]`)?.focus();
    } else if (button.hasAttribute('data-calendar-today')) {
      active.draft = today().slice(0, active.monthOnly ? 7 : 10);
      active.year = Number(active.draft.slice(0, 4));
      active.month = Number(active.draft.slice(5, 7)) - 1;
      render();
    } else if (button.hasAttribute('data-calendar-clear')) {
      active.draft = '';
      render();
    } else if (button.hasAttribute('data-calendar-confirm')) confirm();
  });

  document.addEventListener('change', event => {
    if (!panel || !panel.contains(event.target)) return;
    if (event.target.matches('[data-calendar-month]')) {
      active.month = Number(event.target.value);
      render();
    } else if (event.target.matches('[data-calendar-year]')) {
      const year = Number(event.target.value);
      if (Number.isInteger(year) && year >= 1900 && year <= 2100) {
        active.year = year;
        render();
      }
    }
  });

  document.addEventListener('pointerdown', event => {
    if (active && panel && !panel.contains(event.target) && !active.wrapper.contains(event.target)) close();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      close(true);
    }
  }, true);
  window.addEventListener('resize', positionPanel);
  window.addEventListener('scroll', positionPanel, true);

  function enhance() {
    if (active && !active.input.isConnected) close();
    document.querySelectorAll('input[type="date"], input[type="month"]').forEach(input => {
      if (input.dataset.confirmedDatePicker) return;
      input.dataset.confirmedDatePicker = 'true';
      const wrapper = document.createElement('span');
      wrapper.className = 'confirmed-date-field';
      input.before(wrapper);
      wrapper.appendChild(input);
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'confirmed-date-trigger';
      trigger.setAttribute('aria-label', input.type === 'month' ? 'Abrir seleção do mês' : 'Abrir seleção da data');
      trigger.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>';
      wrapper.appendChild(trigger);
      trigger.addEventListener('click', () => open(input));
      input.addEventListener('pointerdown', event => {
        event.preventDefault();
        input.focus({ preventScroll: true });
        open(input);
      });
      input.addEventListener('click', event => { event.preventDefault(); open(input); });
      input.addEventListener('keydown', event => {
        if (['Enter', ' ', 'ArrowDown'].includes(event.key)) {
          event.preventDefault();
          open(input);
        }
      });
    });
  }

  new MutationObserver(enhance).observe(document.documentElement, { childList: true, subtree: true });
  enhance();
})();
