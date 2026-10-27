/* Multiplicação decimal exata; arredondamento monetário apenas no subtotal. */
(function () {
  window.linearMeterMeasures = item => `Metro linear · faixa ${Number(item.largura)*100} × ${Number(item.altura)*100} cm · ${Number(item.valor_unitario).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} /m linear`;
  window.squareUnitMeasures = item => `Metro quadrado por unidade · ${Number(item.largura)*100} × ${Number(item.altura)*100} cm · ${Number(item.preco_m2).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} /m² · mínimo por unidade ${Number(item.preco_minimo).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} · valor unitário ${Number(item.valor_unitario).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}`;
  function decimal(value) {
    const text = String(value).toLowerCase();
    const [mantissa, exponent = '0'] = text.split('e');
    const parts = mantissa.split('.');
    const scale = (parts[1] || '').length - Number(exponent);
    return {number: BigInt(parts.join('')), scale};
  }
  window.linearMeterTotal = function (lengthCm, quantity, rate) {
    if (![lengthCm, quantity, rate].every(value => Number.isFinite(Number(value))) ||
        Number(lengthCm) <= 0 || Number(quantity) <= 0 || Number(rate) < 0) return 0;
    const values = [lengthCm, quantity, rate].map(value => decimal(Number(value)));
    let result = values.reduce((total, value) => total * value.number, 1n);
    const scale = values.reduce((total, value) => total + value.scale, 0);
    // cm / 100 para metros e * 100 para centavos se cancelam.
    if (scale > 0) { const divisor = 10n ** BigInt(scale); result = (result * 2n + divisor) / (2n * divisor); }
    else result *= 10n ** BigInt(-scale);
    return Number(result) / 100;
  };
})();
