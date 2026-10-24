# Central de WhatsApp e acompanhamento comercial

## Uso

- Orçamentos: Enviar orçamento e retornos de 1, 3 e 5 dias úteis.
- Pedidos: Informações do pedido e Pedido pronto. O destaque Avisar cliente utiliza o status existente Disponível para Retirada.
- Clientes: somente Mensagem rápida.
- Abrir WhatsApp abre a conversa com o texto editável preenchido. O funcionário confirma Enviar no WhatsApp; o sistema não confirma envio, entrega nem visualização.

Novos orçamentos iniciam o acompanhamento ao abrir Enviar orçamento no WhatsApp. Os anteriores à implantação exigem Iniciar acompanhamento explicitamente. Os prazos são calculados a partir desse início no fuso America/Sao_Paulo, contando segunda a sábado e excluindo domingo. Exemplo: 24/10/2026 → 26/10, 28/10, 30/10. A função central aceita uma lista futura de feriados; não existe calendário de feriados automático nesta versão.

Retornos comerciais aparece no Dashboard, independente dos filtros financeiros. A etapa atual permanece atrasada até receber um resultado. Resultado e observação são obrigatórios. Reagendar exige data, horário e motivo, muda somente a etapa atual e preserva o histórico. Abertura do WhatsApp não conclui a tentativa. Aprovação, recusa, conversão, aprovação no contato, desistência confirmada ou encerramento manual interrompem cobranças. Após três tentativas não há novos retornos automáticos; o status do documento permanece inalterado.

## Dados e proteção

Migração incremental `020_commercial_followup`: cria somente `comercial_novos`, `comercial_acompanhamentos` e `comercial_eventos` e índice de histórico. Não percorre, reescreve ou agenda os documentos antigos. Reversão recusa apagar histórico comercial existente; a versão anterior do aplicativo pode operar com as tabelas novas preservadas.

Usuário e horário vêm do servidor. As ações usam transação, bloqueio do documento no PostgreSQL, versão/etapa esperadas e chave idempotente. Dados financeiros não são modificados. As consultas não criam eventos. O encerramento por alteração do documento ocorre na mesma transação da alteração.

Backup preventivo confirmado no Neon: `snap-sparkling-hall-ayt7ckjy`, criado em 24/10/2026 às 12:49:44 (São Paulo), branch de produção do Inova. Nenhum registro real foi usado para testes.

## Verificações executadas

- 12 testes de acompanhamento via HTTP autenticado em banco SQLite temporário: datas, sábado/domingo, extensão de feriados, virada de dia, orçamento antigo opt-in, autoria do servidor, prazos futuros, validações, sequência atrasada, três tentativas, reagendamento, encerramento/reabertura, aprovação/recusa/conversão, falhas com rollback, duplicidade, concorrência, consultas compartilhadas, sessão inválida/inativa e preservação do financeiro.
- 20 testes de regressão de créditos, diretório de clientes, Kanban e compatibilidade SQL/migrações PostgreSQL.
- Testes JavaScript dos sete modelos, medidas, múltiplos itens, itens de valor zero, pagamentos selecionados, valores quitados/parciais, números com zeros/hífens, telefone brasileiro/internacional, dados ausentes e texto público.
- Playwright com servidor e dados temporários: listas, ficha/edição, Kanbans, teclado/foco, edição da mensagem, link codificado sem envio, erros de telefone, abertura inicial e registro comercial, F5, Dashboard, reagendamento obrigatório, encerramento, retorno atrasado, resultado/observação obrigatórios, passagem para a etapa seguinte, drag-and-drop, telas 1366 e 390 px e temas claro/escuro.
- Sintaxe Python/JavaScript validada. Não houve teste de envio real no aplicativo do WhatsApp ou escrita de dados fictícios em produção. Os testes concorrentes foram executados em SQLite; PostgreSQL recebeu verificação de compatibilidade do adaptador e das instruções SQL.

## Arquivos da alteração

- `backend/commercial_followup.py`
- `backend/migrations/commercial_followup_v020.py`
- `backend/database.py`
- `backend/routes.py`
- `backend/services.py`
- `assets/js/commercial-followup.js`
- `assets/css/commercial-followup.css`
- `assets/js/whatsapp-center.js`
- `assets/js/requested-dashboard.js`
- `assets/js/production-documents.js`
- `orcamento-publigraf.html`
- `tests/test_commercial_followup.py`
- `tests/test_whatsapp_center.cjs`
- `tests/test_whatsapp_center_ui.cjs`
- `tests/run_whatsapp_ui.py`
- `docs/acompanhamento-comercial.md`
