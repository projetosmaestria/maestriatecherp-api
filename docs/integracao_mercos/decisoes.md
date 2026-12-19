# Integração Mercos — decisões (19/12/2026)

Levantamento: `levantamento.md`. Alteração sem chamado: "Melhoria interna: integração Mercos no SAX Web (como no
desktop)". As 12 decisões abaixo foram aprovadas como recomendadas; na etapa 1 foi aprovado também usar a permissão
1014 (Parâmetros das integrações) em vez de um código novo.

## Etapas
1. **Parâmetros e vínculos** (19/12/2026): revisão do banco (`scripts_banco/script_integracao_mercos.sql`, versão do
   desktop 4.4.2.8), tela Integrações > Mercos com os parâmetros da tela "Integração MERCOS" do desktop e o
   "Mais ações > Mercos" nos 7 cadastros ligados (clientes, fornecedores/transportadoras, produtos, formas de
   pagamento, tipos de recebimento, status e tipos de pedido).
2. Importação dos pedidos pela API com rotina agendada.
3. Fila SAX → Mercos: estoque, preço, situação/cancelamento, nota fiscal e títulos vencidos do contas a receber.
4. Envio dos cadastros, cargas iniciais e o painel da fila.
5. Alteração de pedidos, pedidos de compra, promoções e fotos.

## Decisões
1. Entrega nas 5 etapas acima; a importação pelo SAX Web só é liberada na etapa 2 (`tabelas.WEB_DISPONIVEL`). Até lá a
   tela grava os parâmetros que o desktop usa e "Quem processa" fica no SAX desktop.
2. **Quem processa**: `PROCESSADO_POR = 'WEB'` faz a API processar a empresa e desliga
   `INTEGRACAO_AUTOMATICA_MERCOS` (o desktop para de importar). Pedidos já importados pelo desktop são adotados
   (reconhecidos pelo código da Mercos), não importados de novo.
3. **Tokens** cifrados em `CREDENCIAIS_WEB` (AES-256-GCM, chave `MERCOS_CHAVE_CRIPTOGRAFIA` ou a das integrações
   de marketplace, contexto `MERCOS:<empresa>`). Enquanto o desktop processa, o token digitado também vai para
   `APPLICATION_TOKEN_MERCOS` / `COMPANY_TOKEN_MERCOS`, que o desktop lê em texto. Os tokens nunca voltam para a tela.
4. Chamadas reais à Mercos só com `MERCOS_LIBERADO` (e a rotina com `MERCOS_AGENDADO`); testes e demo usam o
   simulador `demo/mercos_simulado.js`.
5. Leitura paginada pelo `alterado_apos` (50 por chamada, cabeçalho `MEUSPEDIDOS_LIMITOU_REGISTROS`) com 10 minutos de
   margem; `429` respeita `tempo_ate_permitir_novamente`. Falhas da fila: novas tentativas em 5, 15, 60 e 240 minutos,
   até 5.
6. Forma ou condição de pagamento sem de-para: entra com o tipo de recebimento / forma de pagamento padrão da integração
   (colunas novas) e o pedido fica com a pendência. Transportadora sem de-para: o pedido entra sem transportadora.
7. O frete do pedido da Mercos é importado.
8. Cliente já cadastrado: com "Atualizar o cadastro do cliente" (coluna do desktop) os dados são atualizados; sem ela,
   só os campos vazios são preenchidos.
9. Impostos do pedido pelo cálculo da API (`POST /fiscal/impostos`), não por regra própria.
10. Permissões: 1014 - Parâmetros das integrações (.01 consultar, .03 alterar, .06 testar), ou 315 na transição;
    ações da 433 - Integrações SAX: 433.11 Integrar Objetos MERCOS (vínculos e envios), 433.13 e 433.15 nas etapas
    seguintes.
11. Fora da tela: as colunas antigas da Mercos em `empresas` e a marca "Integrar" de `produto_mercos_filial` (o motor
    do desktop não as lê; o produto vai pela marca "Site" e pelos parâmetros). A aba "Mercos" do cadastro de
    fornecedores (tabela `transportadora_mercos`) também não é lida pelo motor e continua como está.
12. Post na wiki "SAX Web: Integração Mercos" e novidade a cada etapa entregue.

## Regras técnicas (etapa 1)
- Parâmetros: catálogo `CAMPOS` em `services/integracao/mercos/configuracao.js` (campo da tela → coluna do desktop,
  tipo e padrão). A fórmula do estoque customizado é gravada no formato do desktop (`+funEstoqueGeral-funProdVenda...`)
  a partir dos componentes marcados; `COR_PEDIDO` é o TColor do Delphi (BGR) convertido de/para `#rrggbb`.
- "Pedidos entram como": orçamento quando `TIPO_PEDIDO_MERCOS = 'ORCAMENTOS'` ou
  `SINCRONIZAR_PEDIDOS_ORCAMENTOS = 'ORCAMENTO'` (o desktop lê as duas); a tela grava as duas.
- Setores de estoque, tabelas de preço (uma padrão) e status por tipo de pedido são trocados inteiros ao salvar.
- Vínculos (`services/integracao/mercos/vinculos.js`): códigos só numéricos; produto com um código por unidade de medida
  (`UNIDADE_ID` = `cad_unid.CODIGO`); um código da Mercos aponta para um só registro na empresa (422 com `usados`
  ao gravar um código novo já usado); códigos repetidos gravados antes pelo desktop aparecem como conflito na janela.
- Log: parâmetros em `log_alteracao` com a tabela `integracao_mercos` (registro = empresa); vínculos no log do próprio
  cadastro (`cad_clie`, `cad_forn`, `cad_prod`, `cad_fpgt`, `tip_rece`, `cad_status`, `tipos_pedidos`).
