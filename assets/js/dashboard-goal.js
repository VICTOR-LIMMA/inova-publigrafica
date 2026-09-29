/* Escala visual do gráfico baseada na meta diária compartilhada. */
(function () {
  function applyGoalScale() {
    if (!window.Chart?.defaults?.scales?.linear) return;
    window.Chart.defaults.scales.linear.suggestedMax = Number(window.publigrafDailyGoal) || 1000;
  }
  function prepareBarTooltips() {
    document.querySelectorAll('#dashContent .dash-bar[title]').forEach(bar => {
      bar.dataset.tooltip = bar.getAttribute('title') || '';
    });
  }
  applyGoalScale();
  document.addEventListener('publigraf:dashboard-data', applyGoalScale);
  document.addEventListener('DOMContentLoaded', () => {
    applyGoalScale();
    new MutationObserver(prepareBarTooltips).observe(document.documentElement, { childList: true, subtree: true });
    prepareBarTooltips();
  });
})();
