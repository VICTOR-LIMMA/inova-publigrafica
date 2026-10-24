# Central rápida do WhatsApp

Um modal reutilizável atende orçamentos, pedidos, ambos os Kanbans e Clientes (listagem, edição e saldo/extrato). O botão Avisar cliente usa exclusivamente o status salvo Disponível para Retirada; não usa a coluna agrupada Pronto como evidência.

## Mensagens

`assets/js/whatsapp-center.js` centraliza telefone, cálculo/exibição pública dos itens, os cinco modelos e abertura de `wa.me`. Os dados são consultados ao abrir, sem cache, usando as APIs autenticadas existentes. A seleção de registros usa exclusivamente o identificador do cliente, inclusive revalidando o vínculo depois de escolher. Documentos sem vínculo continuam utilizáveis no seu próprio contexto, mas não podem buscar registros pelo nome.

O orçamento omite itens com valor zero e usa o total salvo. Pedido pronto não inclui preços, pagamentos, custos ou observações internas. A numeração com hífens permanece intacta; números exclusivamente numéricos seguem o preenchimento de seis posições da interface existente. Medidas de metro linear usam faixa e comprimento, sem cálculo adicional de área.

A interface valida formato e comprimento do telefone, sem garantir que exista uma conta WhatsApp nesse número. Telefones brasileiros com DDD recebem 55; internacionais explícitos com + ou 00 preservam o país. Números internacionais de 10/11 dígitos sem indicação de país são ambíguos: cadastre com + para distingui-los de números brasileiros.

Abrir WhatsApp apenas abre uma aba com `encodeURIComponent` e `noopener,noreferrer`. O funcionário revisa e envia no WhatsApp. Nenhuma marcação de enviado, mudança de status ou gravação é realizada por essa ação.

## Limitação da versão base

A versão 8e0066a9 não contém o módulo Dados da empresa, serviço correspondente ou configuração persistida de nome fantasia. Portanto, não há assinatura inventada nem reutilização do nome fixo do cabeçalho. O modal informa essa ausência e permite acrescentar o nome ao texto. Há um ponto único de integração `window.publigrafWhatsAppCompany`, função opcional que deverá retornar o nome fantasia de uma fonte real quando esse cadastro existir. O teste do provedor usa apenas dados fictícios isolados; não representa uma configuração disponível em produção.

## Arquivos

- assets/js/whatsapp-center.js (novo componente e funções compartilhadas)
- assets/css/whatsapp-center.css (novo estilo restrito ao componente)
- orcamento-publigraf.html (carregamento, histórico, editor, reaproveitamento do cálculo de itens)
- assets/js/production-documents.js (ambos os Kanbans e detalhe de pedido estruturado)
- assets/js/order-detail.js (detalhe do pedido)
- assets/js/client-directory.js (lista e edição de cliente)
- assets/js/client-credit.js (ação na ficha de saldo/extrato, sem mudar cálculos)
- tests/test_whatsapp_center.cjs
- tests/test_whatsapp_center_ui.cjs
- tests/run_whatsapp_ui.py
- docs/whatsapp-center.md

## Validação

- `node tests/test_whatsapp_center.cjs`: cinco modelos, um/vários itens, zero omitido no orçamento, medidas e subtotal salvo, número 000-115, descrição ausente, telefone nacional/internacional, ausência de informações internas/financeiras em Pedido pronto, nome fantasia preenchido/vazio e encoding.
- `CHROME_BIN=/caminho/chromium python -m tests.run_whatsapp_ui`: servidor local e SQLite temporário; seleção por ID exclui outros clientes; edição manual preservada no link; telefone ausente/inválido bloqueado; temas claro/escuro, 390 e 1366 px; teclado, retorno do foco, entradas nas listas/edição/detalhe/Kanbans; drag-and-drop de orçamento persiste o status. Confere ausência de escritas ao usar a central antes do movimento intencional de teste.
- `python -m unittest tests.test_budget_kanban tests.test_client_directory tests.test_client_credit -q`: 13 testes aprovados, incluindo falha financeira injetada deliberadamente para validar integridade.
- Verificação de sintaxe JavaScript dos arquivos alterados e scripts inline.

Nenhum banco, API, permissão ou regra financeira foi alterado. Nenhum dado real foi usado para testes. O aplicativo WhatsApp e o envio real não são executados pelos testes: a abertura externa é interceptada para verificar o URL, texto e opções sem enviar mensagens.
