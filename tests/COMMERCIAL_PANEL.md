# Testes do painel comercial

Todos os dados de teste ficam em SQLite temporário e servidor HTTP em 127.0.0.1. Os testes não usam o banco de produção.

```sh
python -m unittest tests.test_commercial_followup -q
node tests/test_whatsapp_center.cjs
# Dependência apenas para testes DOM; instalar fora do projeto:
npm install --prefix /tmp/inova-dom-tests jsdom
NODE_PATH=/tmp/inova-dom-tests/node_modules python -m tests.run_commercial_panel_dom
```

O teste DOM executa os scripts reais e as APIs locais: filtros, indicadores, detalhes, preservação do estado do quadro, WhatsApp, resultado, reagendamento, observação, encerramento, foco e registro correto. A abertura externa é interceptada, sem enviar mensagens.

Limite: jsdom não faz renderização visual nem simula integralmente o comportamento de diálogos nativos, toque e arraste. Conferir visualmente em navegador real, nos dois temas e no celular, antes de considerar essa verificação concluída.
