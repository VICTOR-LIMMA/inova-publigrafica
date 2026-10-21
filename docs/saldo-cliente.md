# Saldo por cliente

Saldo = crédito manual disponível − soma das pendências dos pedidos vinculados pelo ID do cliente. Cada pendência é limitada a zero: total − recebimentos válidos − crédito utilizado. Orçamentos, pedidos cancelados e registros sem ID confiável não entram. Não há vínculo por nome nem conversão de diferenças históricas em crédito.

## Operações

Em Clientes, `Saldo / extrato` mostra dívida, crédito disponível e saldo consolidado separadamente. Administradores podem adicionar crédito e lançar ajustes positivos/negativos, com motivo obrigatório e referência opcional. Usuários autenticados com acesso ao registro de pagamentos podem utilizar explicitamente crédito em um pedido do mesmo cliente. Nenhuma compensação automática é feita.

GET `/api/clientes/{id}/saldo` consulta o saldo, pedidos e extrato. POST recebe `tipo` (adicao, ajuste, uso), `valor`, `motivo`, `chave` de idempotência e, opcionalmente, `origem` (documento/pedido) e `pedido_id`. Uso exige referência. Repetir a mesma chave e os mesmos dados não duplica o lançamento; reutilizá-la com outros dados é recusado. A interface conserva a chave em tentativas após falha de rede.

Créditos são um extrato em centavos inteiros, com responsável e horário obtidos pelo servidor. Valores não são editáveis diretamente. Ajustes preservam os lançamentos anteriores. Cancelar/excluir pedido ou estornar um pagamento não devolve crédito automaticamente; eventual restituição exige novo lançamento manual administrativo com motivo.

## Integridade e financeiro

Migração incremental 019: tabela `cliente_creditos`, índices e coluna `pedidos.credito_utilizado` com padrão zero. Documentos mantêm `creditoUtilizado` e `valorRestante`, recalculados e protegidos pelo servidor. Não existe backfill de crédito nem recálculo de valores históricos. Downgrade é permitido apenas enquanto não houver lançamentos.

Uso bloqueia o pedido e o cliente, valida o disponível dentro da transação e atualiza pedido/extrato atomicamente. PostgreSQL usa FOR UPDATE; SQLite BEGIN IMMEDIATE. Salvamento e recebimento em dinheiro também bloqueiam o pedido. Os lançamentos em `pagamentos` e os normalizadores de dinheiro recebido não recebem movimentações de crédito. Financeiro reduz a pendência, preservando o total de recebimentos.

A listagem calcula os saldos em lote. As consultas de saldo usam uma visão consistente da transação. F5 e troca de sessão consultam o servidor. Histórico de cliente com movimentação é preservado pela inativação em vez da exclusão.

## Validação

Testes Python de API/serviços em SQLite temporário: exemplos 300/150/150 e 200/100/100, múltiplos pedidos, orçamento excluído, excedente histórico, ausência de vínculo por nome, crédito/ajuste, uso parcial/integral, preservação após edição, cancelamento/estorno, permissões e usuário inativo, idempotência, disputas entre pedidos e entre dinheiro/crédito, falha simulada com rollback, migração e reversão sem perda.

Navegador com API isolada: adicionar/utilizar crédito, saldo/listagem, F5, troca de usuário, controles administrativos, reabertura do pedido, celular/computador e temas claro/escuro. Nenhum registro real criado para testes.

Executar `python -m unittest discover -s tests`. Para navegador, instalar Playwright/Chromium e executar `python -m tests.run_client_credit_ui`; `CHROME_BIN` pode indicar o executável.

Limitações: pedidos antigos sem ID de cliente confiável precisam ser vinculados pelo fluxo existente; não são associados por nome. Pagamentos continuam consultados no pedido original; o extrato de crédito não os duplica. Não há restauração automática de crédito em cancelamentos. A concorrência foi executada em SQLite isolado; não foi possível instalar PostgreSQL no ambiente de teste. A autorização no ambiente real deve ser conferida com contas existentes sem lançar dados fictícios.
