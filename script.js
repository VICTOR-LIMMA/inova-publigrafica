document.addEventListener("DOMContentLoaded", () => {
  const $ = (selector) => document.querySelector(selector);
  const corpoTabela = $("#corpoTabela");
  const chaveRascunho = "publigraf-rascunho";
  const chaveHistorico = "publigraf-historico";
  const chaveHistoricoOs = "publigraf-historico-os";
  let idDocumentoAtual = null;
  let idOsAtual = null;
  let imagemOsAtual = "";
  let historicoDocumentos = [];
  let historicoOs = [];
  let totalAtual = 0;

  const campos = {
    numero: $("#numeroOrcamento"), data: $("#data"), tipo: $("#tipoDocumento"),
    status: $("#statusDocumento"), titulo: $("#tituloDocumento"), tituloItens: $("#tituloItens"),
    nome: $("#clienteNome"), telefone: $("#clienteTelefone"), vendedor: $("#vendedor"),
    documento: $("#clienteDocumento"),
    campoDocumento: $("#campoDocumentoCliente"),
    desconto: $("#desconto"), descontoPercentual: $("#descontoPercentual"),
    subtotal: $("#subtotal"), total: $("#totalGeral"), pagamento: $("#pagamento"),
    parcelas: $("#numeroParcelas"), vencimento: $("#vencimentoPagamento"), valorPago: $("#valorPago"),
    valorRestante: $("#valorRestante"), prazo: $("#prazoEntrega"), validade: $("#validadeOrcamento"),
    observacoes: $("#observacoes"), listaHistorico: $("#listaHistorico")
  };

  const hoje = () => new Date().toISOString().slice(0, 10);
  const paraNumero = (valor) => Number.parseFloat(String(valor ?? "").replace(",", ".")) || 0;
  const moeda = (valor) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(valor);
  const novoId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  async function requisicaoApi(url, opcoes = {}) {
    const resposta = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...opcoes,
    });
    if (!resposta.ok) throw new Error("Não foi possível acessar o banco de dados.");
    return resposta.json();
  }

  async function carregarHistoricosDoBanco() {
    try {
      [historicoDocumentos, historicoOs] = await Promise.all([
        requisicaoApi("/api/documentos"),
        requisicaoApi("/api/os"),
      ]);
      renderizarHistorico();
      renderizarHistoricoOs();
    } catch (erro) {
      console.warn(erro);
      alert("Banco de dados indisponível. Abra o sistema em http://localhost:8000 após iniciar o servidor.");
    }
  }

  async function proximoNumero(tipoDocumento = "Orçamento") {
    const tipo = tipoDocumento === "Pedido" ? "pedido" : "orcamento";
    const resposta = await requisicaoApi(`/api/sequencias/${tipo}/proximo`, {
      method: "POST", body: JSON.stringify({})
    });
    return resposta.numero;
  }

  async function proximoNumeroOs() {
    const resposta = await requisicaoApi("/api/sequencias/os/proximo", {
      method: "POST", body: JSON.stringify({})
    });
    return resposta.numero;
  }

  function atualizarTipoDocumento() {
    const pedido = campos.tipo.value === "Pedido";
    campos.titulo.textContent = campos.tipo.value.toUpperCase();
    campos.tituloItens.textContent = `Itens do ${campos.tipo.value}`;
    document.body.classList.toggle("tipo-orcamento", !pedido);
    document.body.classList.toggle("tipo-pedido", pedido);
  }

  function atualizarSaldo() {
    campos.valorRestante.value = moeda(Math.max(0, totalAtual - paraNumero(campos.valorPago.value)));
  }

  function prepararImpressao() {
    campos.campoDocumento.classList.toggle("ocultar-na-impressao", !campos.documento.value.trim());
  }

  function recalcular() {
    let subtotal = 0;
    corpoTabela.querySelectorAll("tr").forEach((linha) => {
      const itemTotal = paraNumero(linha.querySelector(".quantidade").value) * paraNumero(linha.querySelector(".valor-unitario").value);
      linha.querySelector(".total-item").textContent = moeda(itemTotal);
      subtotal += itemTotal;
    });
    const descontoTotal = paraNumero(campos.desconto.value) + subtotal * paraNumero(campos.descontoPercentual.value) / 100;
    totalAtual = Math.max(0, subtotal - descontoTotal);
    campos.subtotal.value = moeda(subtotal);
    campos.total.value = moeda(totalAtual);
    atualizarSaldo();
  }

  function adicionarItem(item = {}) {
    const linha = document.createElement("tr");
    linha.innerHTML = `
      <td><input class="descricao" type="text" placeholder="Descrição" value="${item.descricao || ""}"></td>
      <td><input class="quantidade" type="number" min="0" step="1" value="${item.quantidade ?? 1}"></td>
      <td><input class="valor-unitario" type="number" min="0" step="0.01" placeholder="R$" value="${item.valorUnitario ?? ""}"></td>
      <td class="total-item">R$ 0,00</td>
      <td><button class="remover-item" type="button" aria-label="Remover item">×</button></td>`;
    linha.querySelectorAll("input").forEach((input) => input.addEventListener("input", recalcular));
    linha.querySelector(".remover-item").addEventListener("click", () => { linha.remove(); recalcular(); });
    corpoTabela.appendChild(linha);
  }

  function obterDados() {
    return {
      id: idDocumentoAtual || novoId(), atualizadoEm: new Date().toISOString(),
      numero: campos.numero.value, data: campos.data.value, tipoDocumento: campos.tipo.value, status: campos.status.value,
      clienteNome: campos.nome.value, clienteTelefone: campos.telefone.value, vendedor: campos.vendedor.value,
      clienteDocumento: campos.documento.value,
      desconto: campos.desconto.value, descontoPercentual: campos.descontoPercentual.value,
      pagamento: campos.pagamento.value, numeroParcelas: campos.parcelas.value, vencimentoPagamento: campos.vencimento.value,
      valorPago: campos.valorPago.value, prazoEntrega: campos.prazo.value, validadeOrcamento: campos.validade.value,
      observacoes: campos.observacoes.value,
      itens: [...corpoTabela.querySelectorAll("tr")].map((linha) => ({
        descricao: linha.querySelector(".descricao").value,
        quantidade: linha.querySelector(".quantidade").value,
        valorUnitario: linha.querySelector(".valor-unitario").value
      }))
    };
  }

  function preencherDados(dados) {
    idDocumentoAtual = dados.id || null;
    const mapa = {
      numero: campos.numero, data: campos.data, tipoDocumento: campos.tipo, status: campos.status,
      clienteNome: campos.nome, clienteTelefone: campos.telefone, vendedor: campos.vendedor,
      clienteDocumento: campos.documento, desconto: campos.desconto,
      descontoPercentual: campos.descontoPercentual, pagamento: campos.pagamento,
      numeroParcelas: campos.parcelas, vencimentoPagamento: campos.vencimento, valorPago: campos.valorPago,
      prazoEntrega: campos.prazo, validadeOrcamento: campos.validade, observacoes: campos.observacoes
    };
    Object.entries(mapa).forEach(([chave, elemento]) => { if (dados[chave] !== undefined) elemento.value = dados[chave]; });
    corpoTabela.innerHTML = "";
    (dados.itens || []).forEach(adicionarItem);
    if (!corpoTabela.children.length) adicionarItem();
    atualizarTipoDocumento();
    recalcular();
  }

  async function novoDocumento(tipo = "Orçamento") {
    idDocumentoAtual = null;
    document.querySelectorAll("#abaDocumentos .card input:not([readonly]), #abaDocumentos .card textarea").forEach((input) => { input.value = ""; });
    campos.data.value = hoje();
    campos.tipo.value = tipo;
    campos.numero.value = await proximoNumero(tipo);
    campos.status.value = "Rascunho";
    campos.parcelas.value = 1;
    campos.validade.value = "10 dias";
    corpoTabela.innerHTML = "";
    adicionarItem();
    atualizarTipoDocumento();
    recalcular();
  }

  function lerHistorico() {
    return historicoDocumentos;
  }

  function salvarHistorico(dados) {
    const indice = historicoDocumentos.findIndex((documento) => documento.id === dados.id);
    if (indice >= 0) historicoDocumentos[indice] = dados; else historicoDocumentos.unshift(dados);
  }

  function renderizarHistorico() {
    const historico = lerHistorico();
    campos.listaHistorico.innerHTML = "";
    if (!historico.length) {
      campos.listaHistorico.textContent = "Nenhum documento salvo ainda.";
      return;
    }
    historico.forEach((documento) => {
      const linha = document.createElement("div");
      linha.className = "historico-item";
      linha.innerHTML = `<span><strong>${documento.tipoDocumento} Nº ${documento.numero}</strong><br>${documento.clienteNome || "Sem cliente"} · ${documento.status || "Rascunho"}</span><span>${documento.atualizadoEm ? new Date(documento.atualizadoEm).toLocaleDateString("pt-BR") : ""}</span>`;
      const botoes = document.createElement("div");
      const abrir = document.createElement("button"); abrir.type = "button"; abrir.textContent = "Abrir";
      abrir.addEventListener("click", () => { preencherDados(documento); window.scrollTo({ top: 0, behavior: "smooth" }); });
      const excluir = document.createElement("button"); excluir.type = "button"; excluir.className = "btn-excluir"; excluir.textContent = "Excluir";
      excluir.addEventListener("click", async () => {
        if (!confirm(`Excluir o documento Nº ${documento.numero}?`)) return;
        try {
          await requisicaoApi(`/api/documentos/${encodeURIComponent(documento.id)}`, { method: "DELETE" });
          historicoDocumentos = historicoDocumentos.filter((item) => item.id !== documento.id);
          renderizarHistorico();
        } catch { alert("Não foi possível excluir o documento do banco de dados."); }
      });
      botoes.append(abrir, excluir); linha.append(botoes); campos.listaHistorico.append(linha);
    });
  }

  const osCampos = {
    numero: $("#osNumero"), data: $("#osData"), cliente: $("#osCliente"), responsavel: $("#osResponsavel"),
    arquivo: $("#osArquivo"), status: $("#osStatus"), pagamento: $("#osPagamento"), valorTotal: $("#osValorTotal"), valorPago: $("#osValorPago"), valorRestante: $("#osValorRestante"), descricao: $("#osDescricao"), imagem: $("#osImagem"),
    nomeImagem: $("#osNomeImagem"), previa: $("#osPreviaImagem"), lista: $("#listaOs")
  };

  function atualizarPreviaOs() {
    osCampos.previa.hidden = !imagemOsAtual;
    osCampos.previa.src = imagemOsAtual || "";
    if (!imagemOsAtual) osCampos.nomeImagem.textContent = "Nenhuma imagem anexada.";
  }

  function atualizarSaldoOs() {
    const restante = Math.max(0, paraNumero(osCampos.valorTotal.value) - paraNumero(osCampos.valorPago.value));
    osCampos.valorRestante.value = moeda(restante);
  }

  async function novoOs() {
    idOsAtual = null;
    imagemOsAtual = "";
    osCampos.numero.value = await proximoNumeroOs();
    osCampos.data.value = hoje();
    osCampos.cliente.value = "";
    osCampos.responsavel.value = "";
    osCampos.arquivo.value = "";
    osCampos.status.value = "Aguardando aprovação";
    osCampos.pagamento.value = "PIX";
    osCampos.valorTotal.value = "";
    osCampos.valorPago.value = "";
    osCampos.descricao.value = "";
    osCampos.imagem.value = "";
    atualizarPreviaOs();
    atualizarSaldoOs();
  }

  function obterDadosOs() {
    return {
      id: idOsAtual || novoId(), atualizadoEm: new Date().toISOString(), numero: osCampos.numero.value,
      data: osCampos.data.value, cliente: osCampos.cliente.value, responsavel: osCampos.responsavel.value,
      arquivo: osCampos.arquivo.value, status: osCampos.status.value, pagamento: osCampos.pagamento.value,
      valorTotal: osCampos.valorTotal.value, valorPago: osCampos.valorPago.value, descricao: osCampos.descricao.value,
      imagem: imagemOsAtual, nomeImagem: osCampos.nomeImagem.textContent
    };
  }

  function preencherOs(dados) {
    idOsAtual = dados.id;
    osCampos.numero.value = dados.numero || "";
    osCampos.data.value = dados.data || hoje();
    osCampos.cliente.value = dados.cliente || "";
    osCampos.responsavel.value = dados.responsavel || "";
    osCampos.arquivo.value = dados.arquivo || "";
    osCampos.status.value = dados.status || "Aguardando aprovação";
    osCampos.pagamento.value = dados.pagamento || "PIX";
    osCampos.valorTotal.value = dados.valorTotal || "";
    osCampos.valorPago.value = dados.valorPago || "";
    osCampos.descricao.value = dados.descricao || "";
    imagemOsAtual = dados.imagem || "";
    osCampos.nomeImagem.textContent = dados.nomeImagem || (imagemOsAtual ? "Imagem anexada." : "Nenhuma imagem anexada.");
    osCampos.imagem.value = "";
    atualizarPreviaOs();
    atualizarSaldoOs();
  }

  function lerHistoricoOs() {
    return historicoOs;
  }

  function renderizarHistoricoOs() {
    const historico = lerHistoricoOs();
    osCampos.lista.innerHTML = "";
    if (!historico.length) { osCampos.lista.textContent = "Nenhuma O.S. salva ainda."; return; }
    historico.forEach((ordem) => {
      const linha = document.createElement("div");
      linha.className = "historico-item";
      const detalhes = document.createElement("span");
      const titulo = document.createElement("strong"); titulo.textContent = `O.S. Nº ${ordem.numero} — ${ordem.cliente || "Sem cliente"}`;
      detalhes.append(titulo, document.createElement("br"));
      const saldo = Math.max(0, paraNumero(ordem.valorTotal) - paraNumero(ordem.valorPago));
      detalhes.append(`${ordem.arquivo || "Sem arquivo informado"} · ${ordem.status || ""} · Saldo: ${moeda(saldo)}`);
      if (ordem.imagem) { const miniatura = document.createElement("img"); miniatura.src = ordem.imagem; miniatura.alt = "Layout aprovado"; miniatura.className = "os-miniatura"; detalhes.prepend(miniatura); }
      const botoes = document.createElement("div");
      const abrir = document.createElement("button"); abrir.type = "button"; abrir.textContent = "Abrir";
      abrir.addEventListener("click", () => { preencherOs(ordem); document.querySelector('[data-aba="os"]').click(); window.scrollTo({ top: 0, behavior: "smooth" }); });
      const excluir = document.createElement("button"); excluir.type = "button"; excluir.className = "btn-excluir"; excluir.textContent = "Excluir";
      excluir.addEventListener("click", async () => {
        if (!confirm(`Excluir a O.S. Nº ${ordem.numero}?`)) return;
        try {
          await requisicaoApi(`/api/os/${encodeURIComponent(ordem.id)}`, { method: "DELETE" });
          historicoOs = historicoOs.filter((item) => item.id !== ordem.id);
          renderizarHistoricoOs();
        } catch { alert("Não foi possível excluir a O.S. do banco de dados."); }
      });
      botoes.append(abrir, excluir); linha.append(detalhes, botoes); osCampos.lista.append(linha);
    });
  }

  $("#btnAdicionar").addEventListener("click", () => { adicionarItem(); recalcular(); });
  [campos.desconto, campos.descontoPercentual].forEach((input) => input.addEventListener("input", recalcular));
  campos.valorPago.addEventListener("input", atualizarSaldo);
  campos.tipo.addEventListener("change", async () => {
    atualizarTipoDocumento();
    if (!idDocumentoAtual) campos.numero.value = await proximoNumero(campos.tipo.value);
  });
  document.querySelectorAll(".aba-botao").forEach((botao) => botao.addEventListener("click", () => {
    const aba = botao.dataset.aba;
    document.querySelectorAll(".aba-botao").forEach((item) => item.classList.toggle("ativa", item === botao));
    $("#abaDocumentos").classList.toggle("ativa", aba === "documentos");
    $("#abaOs").classList.toggle("ativa", aba === "os");
  }));
  osCampos.imagem.addEventListener("change", () => {
    const arquivo = osCampos.imagem.files[0];
    if (!arquivo) return;
    if (!arquivo.type.startsWith("image/")) { alert("Escolha uma imagem válida."); osCampos.imagem.value = ""; return; }
    if (arquivo.size > 2 * 1024 * 1024) { alert("Use uma imagem de até 2 MB para salvar no navegador."); osCampos.imagem.value = ""; return; }
    const leitor = new FileReader();
    leitor.addEventListener("load", () => { imagemOsAtual = leitor.result; osCampos.nomeImagem.textContent = arquivo.name; atualizarPreviaOs(); });
    leitor.readAsDataURL(arquivo);
  });
  [osCampos.valorTotal, osCampos.valorPago].forEach((input) => input.addEventListener("input", atualizarSaldoOs));
  $("#osNovo").addEventListener("click", novoOs);
  $("#osImprimir").addEventListener("click", () => window.print());
  $("#osImprimirTopo").addEventListener("click", () => window.print());
  $("#osSalvar").addEventListener("click", async () => {
    if (!osCampos.cliente.value.trim() || !osCampos.arquivo.value.trim()) { alert("Informe o cliente e o nome do arquivo/arte antes de salvar."); return; }
    if (!idOsAtual && !osCampos.numero.value) osCampos.numero.value = await proximoNumeroOs();
    const dados = obterDadosOs();
    try {
      const salva = await requisicaoApi("/api/os", { method: "POST", body: JSON.stringify(dados) });
      const indice = historicoOs.findIndex((item) => item.id === salva.id);
      if (indice >= 0) historicoOs[indice] = salva; else historicoOs.unshift(salva);
      idOsAtual = salva.id; renderizarHistoricoOs();
      alert("O.S. salva no banco de dados.");
    } catch { alert("Não foi possível salvar no banco. Verifique se o servidor está aberto."); }
  });
  $("#novo").addEventListener("click", () => {
    if (confirm("Criar um novo documento? Os dados não salvos serão perdidos.")) novoDocumento();
  });
  $("#duplicarPedido").addEventListener("click", async () => {
    if (!confirm("Duplicar os dados atuais como um novo pedido?")) return;
    idDocumentoAtual = null; campos.tipo.value = "Pedido"; campos.numero.value = await proximoNumero("Pedido"); campos.status.value = "Rascunho";
    campos.valorPago.value = ""; campos.parcelas.value = 1; campos.vencimento.value = "";
    atualizarTipoDocumento(); recalcular();
  });
  $("#salvar").addEventListener("click", async () => {
    if (!idDocumentoAtual && !campos.numero.value) campos.numero.value = await proximoNumero(campos.tipo.value);
    const dados = obterDados();
    try {
      const salvo = await requisicaoApi("/api/documentos", { method: "POST", body: JSON.stringify(dados) });
      idDocumentoAtual = salvo.id; localStorage.setItem(chaveRascunho, JSON.stringify(salvo)); salvarHistorico(salvo); renderizarHistorico();
      alert("Documento salvo no banco de dados.");
    } catch { alert("Não foi possível salvar no banco. Verifique se o servidor está aberto."); }
  });
  $("#imprimir").addEventListener("click", () => { prepararImpressao(); window.print(); });
  $("#pdf").addEventListener("click", () => { prepararImpressao(); alert("Na próxima janela, selecione 'Salvar como PDF'."); window.print(); });
  window.addEventListener("beforeprint", prepararImpressao);

  try {
    const rascunho = JSON.parse(localStorage.getItem(chaveRascunho));
    if (rascunho) preencherDados(rascunho); else novoDocumento();
  } catch { novoDocumento(); }
  novoOs();
  carregarHistoricosDoBanco();
});
