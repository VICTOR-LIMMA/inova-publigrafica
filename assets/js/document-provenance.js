/* Identificação da conversão registrada pelo servidor; nunca inferir autoria pelo atendimento. */
(function () {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  window.publigrafDocumentProvenance = function (doc, compact = false) {
    if (doc.tipo !== 'Pedido' || (!doc.orcamentoOrigemNumero && !doc.convertidoEm)) return '';
    const creator = doc.criadoPor || {}, converter = doc.convertidoPor || {};
    const same = creator.id != null && creator.id !== '' && converter.id != null && String(creator.id) === String(converter.id);
    const name = person => escape(person.nome || 'Não registrado');
    const identity = same
      ? `Orçamento criado e convertido por: ${name(creator)}`
      : `Orçamento criado por: ${name(creator)}${compact ? ' · ' : '<br>'}Convertido em pedido por: ${name(converter)}`;
    if (compact) return `<div class="hist-sub document-provenance">${identity}</div>`;
    const instant = doc.convertidoEm ? new Date(doc.convertidoEm) : null;
    const date = instant && !Number.isNaN(instant.getTime())
      ? instant.toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo'}) : 'Não registrado';
    return `<div class="order-detail-save-note document-provenance">${identity}<br>Orçamento de origem: ${escape(doc.orcamentoOrigemNumero || 'Não registrado')} · Pedido gerado: ${escape(doc.pedidoGeradoNumero || doc.number || doc.numero || 'Não registrado')}<br>Conversão em: ${escape(date)}</div>`;
  };
})();
