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

## Etapa 2 — importação dos pedidos (19/12/2026)
Decisões aprovadas pelo usuário antes da implementação:
1. **Desktop**: ajuste pequeno no SAX desktop (`uIntegracaoMercos.pas`, PR no `newsax`), como na Plug4Market: a
   importação de pedidos do desktop (`sincronizarPedidos` e `getQuantidadePedidosParaIntegrar`) pula as empresas com
   `PROCESSADO_POR = 'WEB'`. Nesta etapa a web importa os pedidos e o **desktop continua enviando a fila SAX → Mercos**
   (estoque, preço, situação, nota, títulos) até a etapa 3; por isso "SAX Web" **não desliga mais**
   `INTEGRACAO_AUTOMATICA_MERCOS` e o token digitado continua indo também para as colunas do desktop. Com um desktop
   antigo, o pedido gravado pela web não é importado de novo (o desktop procura `cad_orca.COD_EXTERNO`).
2. **Colaboradores**: "Mais ações > Mercos" no cadastro de colaboradores (só com a integração ativa): código do
   colaborador na Mercos (`cad_vend.MERCOS_ID`, um só, com chave única no banco) e o setor de estoque por tipo de pedido
   (`publico.setor_estoque_tipo_pedid_mercos`), como a aba Mercos do desktop.
3. **Pedido de compra** (tipo de pedido da Mercos igual a `TIPO_PEDIDO_COMPRA_ID`): já nesta etapa, como o desktop —
   o cliente vira fornecedor (o ligado em `cad_clie.FORNECEDOR_COPIA_ID`, o de mesmo CPF/CNPJ ou um novo copiado do
   cliente), o pedido entra como pedido de compra em aberto (`cad_comp`, `MERCOS = 'S'`, `CODIGO_EXTERNO`) com os produtos
   e as parcelas, e o JSON vai para `pedido_compra_mercos`.
4. **Tela "Pedidos da Mercos"** no padrão completo (como "Pedidos da Loja Integrada"): filtros, colunas escolhidas,
   filtro avançado, filtros salvos, exportação, seleção múltipla, Sincronizar agora, Reprocessar, Descartar,
   histórico e post na wiki.

Regras da importação (decisões 2 a 9 da etapa 1, mais o que o levantamento mostrou):
- **Leitura**: `GET /v2/pedidos?alterado_apos=<última leitura − 10 min>` com todas as páginas (o desktop lia só a
  primeira, até 50 pedidos por rodada). A data só avança depois de ler todas as páginas; pedido com erro não trava o
  avanço: fica na tabela de controle com novas tentativas em 5, 15, 60 e 240 minutos (até 5). Rotina a cada 5 minutos
  (`MERCOS_AGENDADO=S`), "Sincronizar agora" na tela (433.13, a mesma função do desktop).
- **Controle**: tabela nova `principal.pedido_mercos_importacao` (uma linha por empresa + id do pedido na Mercos,
  situação `AGUARDANDO`, `IMPORTADO`, `COM_ERRO`, `DESCARTADO`, `CANCELADO`). O JSON do pedido continua indo para
  `pedido_mercos` (o desktop usa ao enviar alterações do pedido).
- **Pedido já existente**: procurado por `cad_orca.COD_EXTERNO` com `MERCOS = 'S'` (o desktop não olhava o canal; outros
  canais usam a mesma coluna). Faturado (FI/FP): nada muda. Orçamento (EA) que virou pedido na Mercos: aprovado com
  "Aprovar no SAX o orçamento que virou pedido", com o status de conversão da empresa. Cancelado na Mercos: cancelado no
  SAX com "Cancelar no SAX", se não foi faturado nem separado; senão, pendência.
- **Situação do pedido novo**: status 1 (orçamento) → EA; status 2 (pedido) → AI, ou EA com "Pedidos entram como
  orçamento"; status 0 (cancelado) não entra.
- **Cliente**: pelo código da Mercos da empresa (`cliente_mercos_ids`), depois pelo CPF/CNPJ; novo é cadastrado com os
  dados de `GET /v1/clientes/{id}` (inativo com "Cliente novo entra inativo", observação do cliente novo, vendedor de
  quem o cadastrou com a opção) e ligado à empresa (`cliente_mercos_ids` + `cliente_mercos_filial` com o segmento).
  Existente: "Atualizar o cadastro do cliente" atualiza; sem ela, só os campos vazios (decisão 8).
- **Vendedor**: o do cliente ("Vendedor do pedido = vendedor do cliente") ou o criador do pedido na Mercos
  (`cad_vend.MERCOS_ID`); sem vendedor: pendência. **Setor**: vendedor × tipo de pedido, senão o setor padrão.
  **Status**: o do tipo de pedido (`mercos_tipo_pedido`), senão o status inicial.
- **Itens**: produto pela unidade ligada ao código da Mercos (`produto_mercos_ids` com `UNIDADE_ID`); produto sem
  vínculo: pedido com erro (não grava). Desconto explícito: preço de tabela + desconto, como o desktop. Tabela de preço
  do item pelo vínculo da Mercos, senão a padrão da integração.
- **Pagamento**: condição de pagamento → forma de pagamento (`forma_pagamento_mercos_ids`), forma de pagamento →
  tipo de recebimento (`tipo_recebimento_mercos_ids`); sem vínculo, os padrões da integração + pendência (decisão 6).
  Parcelas pela forma de pagamento do SAX (como a gravação do pedido de venda).
- **Frete** importado (`valor_frete`, decisão 7); CIF/FOB pelo campo extra com a opção. Transportadora: a do cliente
  (com a opção) ou o vínculo da Mercos; sem vínculo, sem transportadora + pendência (decisão 6).
- **Impostos** pela gravação única do pedido (`pedido_venda_gravacao`, decisão 9).
- **Depois de gravar**: pendência STATUS_PEDIDO para o desktop mandar a situação à Mercos (como ele fazia), estoque
  dos itens com "Reenviar o estoque" e solicitação de compra do item sem estoque com a opção.

Diferenças conscientes em relação ao desktop (etapa 2):
- **Orçamento que virou pedido**: a web só **aprova** o orçamento (situação AI e o status de conversão da empresa), e
  só se ninguém o alterou no SAX depois da importação (versão do pedido); o desktop regravava o pedido inteiro com os
  itens da Mercos. A alteração de pedidos já importados fica para a etapa 5.
- **Pedido novo com status 2** só entra com "Importar os pedidos" marcado (o desktop também importava quando só
  "Atualizar orçamento" estava marcado).
- **Sem vínculo** de tipo de pedido, condição, forma de pagamento ou transportadora: o pedido entra com os padrões e um
  aviso (o desktop parava com erro). Continuam bloqueando: cliente não achado, cliente novo sem CPF/CNPJ (o desktop
  gravava 000.000.000-00), sem vendedor, sem setor, sem tipo de recebimento, produto sem vínculo (ou o código em dois
  produtos) e produto bloqueado para recálculo de preço — o pedido fica "com pendência" até o ajuste no cadastro e é
  lido de novo nas tentativas seguintes ou pelo "Reprocessar".
- **Cliente achado pelo CPF/CNPJ** é ligado ao código da Mercos da empresa; telefone vazio fica vazio (sem o
  "(00)0000-0000").
- **Solicitação de compra** gerada pela importação: `GERACAO = 'A'` (automática), situação aguardando.
- **Resumo da sincronização**: "com pendência de cadastro" (aguarda o ajuste), "com erro" (falha ao gravar) e
  "importado com aviso" (usou um padrão ou o total difere do da Mercos) contados à parte.
- **Colaborador** (Mais ações > Mercos, `GET/PUT /mercos/colaborador/:id`): o código na Mercos é único na base (o
  desktop já tinha a chave `unq_usuario_mercos_id`; a web responde 422 com o colaborador que já o usa) e a lista de
  setores por tipo de pedido mostra e troca só os setores das empresas liberadas ao usuário (as linhas de outras
  empresas ficam).
- **Script**: `scripts_banco/script_integracao_mercos_pedidos.sql`, versão do desktop 4.4.3.1 (id 3459).
