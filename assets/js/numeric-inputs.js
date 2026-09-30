/* A roda do mouse não pode alterar campos de quantidade, medida ou dinheiro. */
document.addEventListener('wheel', event => {
  const field = event.target;
  if (field instanceof HTMLInputElement && field.type === 'number' && document.activeElement === field) {
    event.preventDefault();
  }
}, {capture: true, passive: false});
document.addEventListener('keydown', event => {
  const field = event.target;
  if (field instanceof HTMLInputElement && field.type === 'number' &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault();
  }
}, true);
