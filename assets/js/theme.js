/* Executado no <head>, antes dos estilos e da interface: preferência só local. */
(function () {
  'use strict';
  const key = 'inova.theme';
  const root = document.documentElement;
  let toggle;
  let theme = 'light';
  try { theme = localStorage.getItem(key) === 'dark' ? 'dark' : 'light'; } catch (_) {}
  root.dataset.theme = theme;

  function syncToggle() {
    if (!toggle) return;
    const dark = root.dataset.theme === 'dark';
    toggle.setAttribute('aria-checked', String(dark));
    toggle.title = dark ? 'Ativar tema claro' : 'Ativar tema escuro';
    toggle.querySelector('[data-theme-label]').textContent = dark ? 'Escuro' : 'Claro';
  }

  function apply(value, save) {
    root.dataset.theme = value === 'dark' ? 'dark' : 'light';
    if (save) {
      try { localStorage.setItem(key, root.dataset.theme); } catch (_) {}
    }
    syncToggle();
  }

  window.inovaTheme = {
    bindToggle(button) {
      if (!button || button === toggle) return;
      toggle = button;
      syncToggle();
      // <button> já suporta Enter e Espaço, sem interceptar o teclado do sistema.
      toggle.addEventListener('click', () => apply(root.dataset.theme === 'dark' ? 'light' : 'dark', true));
    }
  };
  // Mantém também as abas abertas coerentes com a preferência deste navegador.
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.newValue, false);
  });
})();
