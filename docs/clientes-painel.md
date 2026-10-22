# Lista de clientes

A tela de Clientes usa largura integral, resumo dos resultados, consulta antes da paginação e cadastro/edição em `dialog` nativo. A organização segue a referência enviada em 22/10/2026, mantendo menu e cabeçalho existentes. Em telas pequenas, cada linha vira um cartão com rótulos.

`GET /api/clientes?painel=1` ativa a consulta da tela. Sem esse parâmetro, o contrato de listagem utilizado pelos outros módulos permanece igual. Parâmetros: busca, cadastro (todos/ativos/inativos), situacao (todos/pendencias/credito/zerado), ordenar (nome_asc/nome_desc/pendencia_asc/pendencia_desc/credito_desc), valor_por (pendencias/credito_disponivel/saldo), minimo, maximo, pagina e por_pagina (10/25/50).

Filtros, ordenação e resumo são aplicados a todos os clientes encontrados antes do recorte da página. Limites inclusivos; saldo aceita negativos. Os valores são obtidos de `ClientCreditService.summaries`, sem outra regra de dívida/crédito. Consulta não grava registros. Sem migração ou alteração de estrutura de banco.

Cadastro reutiliza os campos atuais; edição carrega o registro completo e mantém endereço e outros campos ocultos. Estado da consulta é preservado ao salvar/cancelar, inativar ou movimentar crédito. O formulário permanece aberto em erros e bloqueia envio duplo. Foco, Escape e contenção de teclado usam o dialog nativo. Menu oferece apenas edição e inativação, com confirmação existente. Saldos não são apresentados como zero em falha de consulta.

## Validação isolada

- Testes de API cobrem totais entre páginas, 10/25/50 registros, dívida e crédito simultâneos, saldo zero com dívida compensada informativamente, limites inclusivos/negativos, validação de faixas, cadastro inativo, ordenação estável e leitura compartilhada autenticada sem mutação.
- Integração Playwright com 60 clientes temporários cobre busca sem blur, filtros, modal, cancelamento, erro preservando texto, duplo clique, edição preservando endereço, crédito/extrato e atualização, inativação, erro/retry, F5, troca de usuário, temas e larguras 1546/1100/390, foco e acesso ao menu com apenas um resultado.
- Regressão dos catálogos Produtos/Categorias e suíte financeira existente.

Testes usam SQLite temporário e contas locais; nenhum exemplo é cadastrado em produção. A conferência pós-publicação pode validar saúde, versão e autenticação pública, mas não substitui navegação autenticada com contas reais. A consulta usa a leitura em lote já existente, incluindo pedidos históricos; cadastros sem vínculo confiável continuam sujeitos às regras anteriores de saldo.
