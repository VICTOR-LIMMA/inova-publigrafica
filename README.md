# Sistema Inova Digital

Sistema local para criar orçamentos e pedidos da Inova Digital. O projeto usa HTML, CSS e JavaScript puro no frontend, um servidor Python baseado em `http.server` e SQLite para persistência.

## Estrutura

```text
.
├── orcamento-publigraf.html  # Tela principal atualmente utilizada
├── script.js                 # JavaScript da versão alternativa do frontend
├── style.css                 # CSS da versão alternativa do frontend
├── server.py                 # Ponto de entrada do servidor HTTP
├── backend/                  # Configuração, banco, rotas e regras da API
├── tests/                    # Testes isolados da API
├── publigraf.db              # Banco local (não versionado)
├── backup_database.py        # Backup seguro do banco
├── backups/                  # Destino dos backups locais
├── img/logo.png              # Logo da empresa
├── requirements.txt          # Dependências de terceiros
└── AGENTS.md                 # Regras de manutenção do projeto
```

## Requisitos

- Python 3.8 ou superior.
- Navegador moderno.
- Nenhuma biblioteca Python externa é necessária.

## Como iniciar localmente

No diretório do projeto, execute:

```powershell
python server.py
```

Depois abra:

<http://127.0.0.1:8000/orcamento-publigraf.html>

Não abra o HTML diretamente por `file://`, pois o histórico usa as rotas da API local.

## Banco de dados e backup

O banco é o arquivo `publigraf.db`. Para criar um backup consistente, execute:

```powershell
python backup_database.py
```

O script usa o mecanismo de backup do SQLite e cria arquivos como `backups/publigraf-AAAAMMDD-HHMMSS.db`, sem sobrescrever cópias anteriores.

Antes de atualizar o sistema, copie a pasta `backups` para outro disco ou serviço de armazenamento seguro.

## Funcionalidades atuais

- Cadastro de orçamento/pedido e dados de cliente.
- Inclusão, edição e remoção de itens.
- Cálculo de subtotal, descontos e total.
- Salvamento, abertura e exclusão de documentos pelo histórico.
- Impressão e geração de PDF pelo navegador.
- API local: `/api/documentos` e `/api/os`.
- Verificação local da API: `/api/health`.
- Numeração centralizada por SQLite para orçamento, pedido e O.S.
- Cadastros de clientes, categorias e produtos/serviços.
- Importação de produtos por planilha `.xlsx` ou CSV em **Produtos e serviços → Importar produtos por planilha** (acesso de administrador). Para produtos de preço fixo, preencha `Nome` e `Categoria` na aba Produtos, a partir da linha 2; as demais colunas do modelo são `Descrição`, `Unidade`, `Preço padrão`, `Permite medida` e `Ativo`. `Unidade` vazia assume unidade, `Preço padrão` vazio assume R$ 0,00, `Permite medida` vazio assume não e `Ativo` vazio assume sim. Até 500 produtos e 2 MB por arquivo. Cadastre produtos por `metro quadrado` manualmente, informando o preço por m² e o preço mínimo do item. O sistema calcula largura × altura × quantidade × preço por m² e aplica o mínimo uma vez ao total do item. Use `unidade`, `metro`, `centímetro`, `pacote` ou `serviço` para produtos de preço fixo.
- Venda rápida permite escolher o atendimento cadastrado em uma janela. O cliente inicia como **Cliente Balcão**; é possível buscar um cliente ativo já cadastrado ou cadastrar um novo pelo nome, sem exigir CPF/CNPJ. A venda conserva o nome usado no lançamento e o vínculo com o cadastro, quando selecionado.
- Dashboard mostra para todos os usuários os pedidos, orçamentos, vendas rápidas e seus indicadores gerais, independentemente de quem fez o lançamento. A lista de pedidos e os detalhes dos indicadores também são compartilhados. A carteira de orçamentos reúne todas as datas. No período selecionado, **Pedidos** soma o valor integral dos pedidos, mesmo sem pagamento; **Total Vendido** e **Pago** somam somente os valores pagos dos pedidos e das vendas rápidas. **Valores a Receber** soma os saldos ainda pendentes de pedidos e vendas rápidas de todas as datas, mesmo fora do período selecionado, e diminui conforme os pagamentos são registrados. O gráfico agrupa os valores pagos pela data do pedido ou da venda rápida.
- A **Meta diária** do dashboard começa em R$ 1.000,00. Todos os usuários a visualizam; apenas o administrador pode usar **Alterar meta**. O valor é compartilhado e permanece salvo no banco após reiniciar o sistema.
- O gráfico de pizza **Vendas por atendimento** divide o **Total Vendido** entre os vendedores, considerando os valores pagos em pedidos e vendas rápidas dentro do período selecionado. Orçamentos e saldos ainda não pagos não entram no gráfico.
- **Converter em pedido** transforma um orçamento salvo no mesmo registro, reserva o número do pedido no servidor e guarda o número original do orçamento para referência. Ele sai da carteira de orçamentos e aparece nos pedidos, sem criar uma cópia.

## Configuração do backend

O servidor mantém `127.0.0.1:8000` e `publigraf.db` como padrões. É possível
ajustar sem editar código pelas variáveis `PUBLIGRAF_HOST`, `PUBLIGRAF_PORT`,
`PUBLIGRAF_DB_PATH`, `PUBLIGRAF_STATIC_DIR` e `PUBLIGRAF_MAX_REQUEST_BYTES`.

Exemplo para utilizar outra porta no PowerShell:

```powershell
$env:PUBLIGRAF_PORT = "8001"
python server.py
```

Orçamentos e pedidos novos recebem o número no servidor ao salvar em
`POST /api/documentos`. A numeração e o registro são confirmados juntos;
abrir ou fechar o formulário não consome números. Clientes antigos ainda podem
enviar um número reservado pelas rotas `POST /api/sequencias/orcamento/proximo`,
`POST /api/sequencias/pedido/proximo` e `POST /api/sequencias/os/proximo`.

Os cadastros usam as rotas paginadas `/api/clientes`, `/api/categorias` e
`/api/produtos`, com `busca`, `pagina` e `por_pagina` como parâmetros de listagem.

## Limitações atuais

- A interface principal ainda possui CSS e JavaScript embutidos; `style.css` e `script.js` pertencem a uma versão alternativa e ainda não são carregados por `orcamento-publigraf.html`.
- O módulo O.S. não está completo na interface principal, embora a rota `/api/os` exista.
- Backups automáticos do PostgreSQL dependem do plano contratado no Render.
- O servidor local de desenvolvimento não deve ser exposto diretamente à internet; em produção, use a entrada WSGI configurada no `render.yaml`.

## Publicação no Render

O arquivo `render.yaml` configura o serviço web Python `inova-publigrafica`,
executado com Waitress. Ele exige um PostgreSQL já criado e conectado pela
variável `DATABASE_URL` no painel do Render; o banco não é criado pelo blueprint.

Para publicar:

1. Envie este projeto para um repositório Git.
2. No painel do Render, escolha **New → Blueprint**.
3. Crie o PostgreSQL e configure `DATABASE_URL` para o serviço web.
4. Conecte o repositório e confirme a aplicação do `render.yaml`.
5. Aguarde o banco e o serviço web ficarem disponíveis.
6. Abra a URL `onrender.com` fornecida pelo Render.
7. No primeiro acesso, cadastre o administrador inicial pela própria tela do sistema.
8. Confirme que `/api/health` responde com `status: ok` e `database: postgresql`.

O plano gratuito é adequado para homologação, mas o PostgreSQL gratuito expira
30 dias após a criação e não possui backups gerenciados. Para uso contínuo da loja,
atualize o banco para um plano pago antes do vencimento.

### Importação opcional do banco local

Antes de importar, crie um backup e libere temporariamente o acesso externo ao
PostgreSQL no painel do Render. Depois execute:

```powershell
python backup_database.py
python migrate_sqlite_to_postgres.py --database-url "$env:DATABASE_URL"
```

Revise o `migration-report.json` e volte a restringir o acesso externo ao banco.
O script de migração não apaga nem altera o SQLite original.

Em planos com acesso às ferramentas PostgreSQL, use `pg_dump` e `pg_restore` para
backup e restauração. Antes de cada atualização que afete dados, confirme a
existência de um backup válido.
