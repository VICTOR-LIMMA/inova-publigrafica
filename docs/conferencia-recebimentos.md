# Conferência de recebimentos

O botão **Mais detalhes** dos indicadores associados a `recebido` abre uma consulta diária de pagamentos. O clique original do card continua abrindo o detalhamento anterior.

`GET /api/dashboard/recebimentos?dia=AAAA-MM-DD` exige sessão ativa e usa o detalhamento existente, com o mesmo escopo financeiro de loja, atendimento e status do Dashboard. Não limita a consulta ao usuário conectado. Cada pagamento ocupa uma linha; totais, quantidade e resumo por forma referem-se ao dia. Filtros locais produzem um subtotal separado. O dia inicial é o dia único selecionado ou hoje em America/Sao_Paulo.

Não há migração de esquema, regravação de registros antigos nem alteração dos cálculos do Dashboard ou Financeiro. O acesso compartilhado ao GET de pagamentos de vendas rápidas não muda as regras de recebimento ou cancelamento.

## Horário e responsável

- Documentos: `registradoEm` e `registradoPor` são preenchidos no servidor para novos pagamentos. A identidade vem da sessão, e os metadados persistidos prevalecem sobre o formulário nas edições.
- Pagamentos estruturados e vendas rápidas: a consulta utiliza `criado_em` e `recebido_por`, com nomes resolvidos no cadastro de usuários. A data financeira permanece a usada pelo indicador.
- Quando data financeira e data local de registro diferem, a linha apresenta ambas.
- Ausência de horário ou responsável é explícita, sem atribuição ao vendedor ou ao usuário da consulta.
- Migrações antigas de vendas rápidas com forma `Não informado` copiaram a criação e o autor da venda: esses campos não são tratados como prova do registro do pagamento.
- Pagamentos estruturados com timestamp idêntico ao da criação do pedido podem ser recomposições antigas do saldo. Sem identificação confiável, a conferência também omite horário/responsável. Novos pagamentos registrados na criação recebem observação gerada pelo servidor para distingui-los. Nenhum registro antigo é modificado.
- Ao recompor pagamentos antigos sem detalhamento em uma edição futura, mantém-se a data financeira anterior sem fabricar horário ou responsável.

## Validação isolada

- `python -m unittest discover -s tests`: 97 testes aprovados, incluindo pagamentos mistos, parciais, autoria entre contas, edição, cancelamento, fuso/meia-noite, retroatividade, compatibilidade financeira e acesso sem sessão/inativo.
- `node tests/test_dashboard_receipts_ui.cjs`: navegador com APIs simuladas e bloqueio de gravações, incluindo 180 lançamentos, larguras 390/768/1440, temas claro/escuro, filtros, ordenação, subtotais, clique/teclado sem consulta duplicada, F5, erro 401 e fluxos de abertura de pedidos/vendas.
- Execução de backend em SQLite temporário. PostgreSQL real e produção ainda não foram usados para esta validação.

## Publicação pendente

Antes de atualizar `main`, confirmar backup válido do banco de produção, conforme `AGENTS.md`. Nenhum banco PostgreSQL gerenciado foi encontrado no workspace Render autorizado; o acesso disponível não comprova o backup do banco externo.

Após essa confirmação: atualizar a branch com eventuais mudanças recentes de main, publicar, acompanhar o auto-deploy no serviço Inova `srv-d9qd1s3m8hqs738883g0` e conferir o indicador e a tabela com o mesmo dia/filtros em uma sessão autorizada, sem criar ou alterar registros reais. Os testes de navegador podem ser repetidos sobre os recursos estáticos publicados com `THEME_TEST_URL`, mantendo as APIs simuladas; isso não substitui a conferência autenticada dos valores reais.
