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

## Etapa 3 — fila SAX → Mercos pela web (19/12/2026)
Decisões aprovadas pelo usuário antes da implementação:
1. **Desktop**: pula só os objetos da etapa 3 das empresas com `PROCESSADO_POR = 'WEB'` (estoque, preço, situação do
   pedido, nota fiscal e título vencido) — no processamento da fila (`u_IntegracaoSAXWeb.pas`, lotes de estoque e preço
   e laço principal), no "Títulos vencidos" (433.15) e em `IntegrarObjeto`/`IntegrarObjetoArray`. Os cadastros
   (produtos, clientes, tabelas, formas de pagamento...) continuam com o desktop até a etapa 4, que amplia a lista.
2. **Títulos**: só os **vencidos e em aberto** dos clientes com código da Mercos na empresa (o desktop mandava também os
   vencidos já pagos). Varredura diária (06:30) e botão "Enviar títulos vencidos" (433.15); o título já enviado que
   foi pago é atualizado na Mercos com a data de pagamento.
3. **Fila**: painel "Fila de envio à Mercos" na tela Integrações > Mercos, como o da Loja Integrada: situação, erro,
   tentativas, reenviar (433.11) e excluir (433.14).
4. **Item "Site"**: mantido como o desktop — com "Somente sincronizar itens com o campo Site" desmarcado nada é
   enviado; marcado, só os itens com "Site". A tela explica isso.

Regras do envio (serviços `services/integracao/mercos/fila.js`, `estoque_preco.js` e `retorno.js`):
- **Fila** na tabela do desktop (`pendencias_integracao`, `API = 'MERCOS'`, mesmas prioridades: título 6, estoque 15,
  preço 16, situação 21, nota 22). A web envia só nas empresas ativas com "SAX Web"; o envio olha o estado atual do
  registro. Erro: novas tentativas em 5, 15, 60 e 240 minutos (até 5; o desktop tentava para sempre), depois espera o
  usuário; erro definitivo (sem código da Mercos, status sem vínculo) vai direto para o usuário; o sino avisa quem
  tem a 433.11 e os supervisores. Rodada a cada 5 minutos, logo depois da leitura dos pedidos (`MERCOS_AGENDADO=S`).
- **Estoque**: `PUT /ajustar_estoque_em_lote` (lotes de "Produtos por envio", 50 sem valor) com a soma dos setores da
  integração em que o produto tem linha, pelo estoque real ou pela fórmula da integração (rotina de estoque da API);
  unidade que não é a padrão de saída multiplica pelo fator de quantidade; duas casas, sem zerar negativo (como o
  desktop). Só vai com a leitura dos pedidos feita há até 15 minutos (o desktop exigia 5), para o saldo já descontar
  os pedidos da Mercos.
- **Preço**: `POST /produtos_tabela_preco_em_lote` em todas as tabelas marcadas "Site" com código da Mercos em que o
  produto tem preço (a chave da fila não guarda a tabela), pelo serviço único de preços (índice do produto indexado),
  com o fator de valor da unidade. O ponto de extensão de preços (`services/precos/extensoes.js`) põe na fila quando a
  tabela gravada é do site.
- **Produto sem código da Mercos**: aguarda se o cadastro do produto ainda está na fila (o desktop o envia); senão,
  erro para o usuário ligar o código (Produtos > Mais ações > Mercos).
- **Situação**: pedido da Mercos cancelado → `POST /pedidos/cancelar/{id}` (não volta para a Mercos o cancelado por
  ela); senão `POST /pedidos/{id}/status` com o código do status na empresa, só status marcado "Site". Vendas põe na
  fila ao cancelar e ao trocar o status (empresa do pedido com a integração ativa).
- **Nota**: `POST /faturamento` (ou `PUT` quando já enviada) com série-número, valor, emissão e produtos; o código vai
  para `pedidos_faturados_mercos`. Só nota autorizada de pedido da Mercos com a transação "Integra faturamento Mercos"
  (as outras aguardam a autorização). A varredura de cada rodada põe na fila as notas autorizadas dos últimos 10 dias
  ainda não enviadas e as canceladas já enviadas (`PUT /faturamento/{id}` `{ excluido: true }`).
- **Título**: `POST /titulos_vencidos` (código gravado em `ct_receb.MERCOS_ID`) ou `PUT /titulos_vencidos/{id}`, corpo
  do desktop (código do título como documento, observação com documento e histórico, valor pago quando agrupado).
- **Endpoints** (`controllers/integracao/mercos_fila.js`): `GET /mercos/empresa/:id/fila` (1014.01, 315.01 ou
  433.11), `POST .../fila/reenviar` e `.../fila/enviar` (433.11), `POST .../fila/titulos` (433.15), `DELETE .../fila`
  (433.14, com log de alteração).
- Sem script de banco nesta etapa (tabelas e colunas do desktop).

## Etapa 4 — cadastros e cargas iniciais pela web (19/12/2026)

Decisões aprovadas pelo usuário:

1. **Cadastros gravados no SAX Web entram na fila em todas as empresas** com a Mercos ativa (web ou desktop), com as
   regras de `InserePendenciaIntegracaoMercos` (`services/integracao/mercos/enfileirar.js`). Antes, o que era gravado
   na web (fora grupo, subgrupo e característica de grade) não chegava à Mercos.
2. **Produto com grade como o desktop**: o desktop tem `integrarProdutoGrade`, mas nunca a chama; o produto com grade
   vai como os demais, e as características de grade vão como variações (`/variacoes`).
3. **Cargas iniciais pela fila, em segundo plano**: cada botão põe na fila os registros da empresa que passam nas regras
   (`POST /mercos/empresa/:id/carga/:tipo`: auxiliares, clientes, produtos, estoques, precos) e a rotina envia aos
   poucos; "Buscar códigos dos produtos" (`/carga/codigos`) lê o catálogo da Mercos e liga pelo SKU, com aviso no sino.
   Permissão 433.11.
4. **O desktop pula os cadastros das empresas da web** (`objetoProcessadoPelaWeb` ampliado; botões de carga do
   `TFrmParametroMercos` avisam que a carga é no SAX Web). Ficam com o desktop até a etapa 5: fotos, preço promocional
   e alteração de pedido.

Regras e detalhes:

- **Quem enfileira na web**: inclusão/alteração/exclusão de clientes (e alteração dinâmica, troca de vendedor da rede),
  produtos, tabelas de preço, fornecedores, formas de pagamento, tipos de recebimento, status e tipos de pedido; marcar
  o registro em Mais ações > Mercos também o põe na fila (melhoria: no desktop era preciso gravar o cadastro de novo).
- **Regras por empresa** (iguais ao desktop): produto com "Somente itens com Site" e "Enviar os produtos" ligados, ativo e
  com "Site"; tabela de preço com "Site"; os demais com "Somente itens com Site" e o registro marcado para a Mercos na
  empresa (`<tipo>_mercos_filial.INTEGRAR_MERCOS`). O envio confere de novo pelo estado atual.
- **Exclusão**: uma pendência por código da Mercos (VALOR = código), só na empresa dona do código (o desktop mandava para
  todas as ativas); os códigos são lidos antes de apagar. Os cadastros cuja tela barra a exclusão por vínculo com a
  Mercos (ex.: status) seguem o caminho de inativar.
- **Vendedor do cliente**: na troca, VALOR = código na Mercos do vendedor anterior (tira o vínculo antigo).
- **Envios** (`cadastros_produto.js` e `cadastros_venda.js`, corpos do desktop): POST cria e grava o código devolvido
  (cabeçalho MeusPedidosID); com código, PUT em cada um; exclusão lê o registro e faz PUT `{ excluido: true }`.
  POST sem código devolvido é erro definitivo (nova tentativa criaria outro registro). Dependência sem código ainda
  (subgrupo sem o grupo, listas do cliente sem o cliente) aguarda quando a dependência está na fila.
- **Carga de estoque**: uma linha de estoque por produto (o envio soma os setores da integração, etapa 3).
- **Rótulo corrigido**: "Não limitar o acesso do vendedor aos clientes" (`ENVIAR_VINCULO_VENDEDOR_CLIENTE`): ligado, o
  vínculo vendedor × cliente não é enviado, como no desktop.
- **Herdado do desktop**: o MERCOS_ID de grupo, subgrupo, tabela de preço e característica é um só para todas as
  empresas; com contas Mercos diferentes por empresa, o envio na segunda conta tende a dar 404.

## Etapa 5 — fotos, promoções e alteração de pedidos (19/12/2026)

1. **Fotos: só as novas ou trocadas.** A tabela `mercos_foto` (por empresa e código do produto na Mercos) guarda o
   hash de cada foto enviada; incluir, reordenar ou remover uma foto em Produtos põe `FOTO_PRODUTO` na fila. A foto
   apagada no SAX continua na Mercos (a exclusão não é documentada pela Mercos): o usuário a apaga lá.
2. **Promoção: envio ligado** (no desktop a rotina existia, mas nada a enfileirava). Depois do preço do produto, entra
   `PRECO_PROMOCIONAL` para cada tabela com "Site" com a promoção marcada ou já criada na Mercos. Promoção desmarcada
   é encerrada (início e fim = ontem) e o controle apagado. O controle (`promocao_produto_mercos`) passa a ser por
   empresa e código da unidade (`EMPRESA_ID`, `PRODUTO_MERCOS_ID`); a linha do desktop (os dois nulos) é adotada na
   primeira vez.
3. **Alteração de pedido como o desktop.** Gravar no SAX Web ou no aplicativo um pedido vindo da Mercos põe
   `ALTERACAO_PEDIDO_VENDA` na fila, com "Enviar à Mercos as alterações do pedido feitas no SAX" ligado. O envio
   compara com a última versão enviada (`JSON_ULTIMA_ALTERACAO`, ou o pedido importado) e manda só o que mudou
   (PUT v2); se a Mercos diz que itens não existem, envia de novo uma vez sem essas exclusões. Pedido cancelado não vai.
4. **O desktop pula tudo das empresas da web** (`objetoProcessadoPelaWeb` com fotos, preço promocional e alteração de
   pedido): para essas empresas a integração fica toda no SAX Web.

Script: `scripts_banco/script_integracao_mercos_fotos_promocao.sql` (versão do desktop 4.4.3.4).

## Código da Mercos por empresa (20/12/2026)

Problema herdado do desktop: grupo, subgrupo, tabela de preço, característica e item da grade e o usuário da Mercos do
colaborador têm **um código só para todas as empresas** (`MERCOS_ID` no cadastro), mas cada empresa pode ter a sua conta
Mercos, com outros números. Na base com contas diferentes, o código de uma conta era enviado à outra. Decisões aprovadas:

1. **Tabela por empresa** (`publico.mercos_codigo_empresa`, OBJETO com enum legível). O código do desktop é adotado na
   primeira vez quando todas as empresas ativas usam a mesma conta (mesmo CompanyToken); com contas diferentes, só depois
   de conferir na Mercos da empresa (GET com o mesmo nome); sem confirmação, o envio cria um registro novo na conta dela.
   Com uma conta só, a web continua gravando a coluna do desktop, que segue vendo o mesmo código.
2. **Colaborador por empresa**: o código do usuário na Mercos e o setor de estoque por tipo de pedido passam a ser por
   empresa (Colaboradores > Mais ações > Mercos mostra um cartão por empresa; o que veio do desktop aparece "do SAX
   desktop"). O setor fica em tabela nova (`publico.mercos_colaborador_setor`) porque a tela do desktop apaga e regrava
   todas as linhas do colaborador ao salvar. Cada empresa só aceita os seus setores.
3. **Item da grade** na mesma tabela nova (e não numa coluna em `item_caracteristica_grade_mercos`), porque o desktop lê
   essa tabela com JOIN e uma linha por empresa duplicaria a grade dele.
4. **Exclusões de produto** (`produtos_mercos_exclusao`) sem coluna nova: só o desktop grava a tabela; a web envia
   essas exclusões apenas quando a base usa uma conta só.
5. Levantamento no 241 em 20/12/2026: nenhuma base tinha duas contas Mercos ativas diferentes (line2015 com 2 empresas e
   o mesmo token), então a adoção automática cobre as bases atuais.

Script: `scripts_banco/script_integracao_mercos_codigos_empresa.sql` (versão do desktop 4.4.3.6, id 3464).
