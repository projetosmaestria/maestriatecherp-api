# Integração Loja Integrada — levantamento do desktop (17/12/2026)

Situação: levantamento feito antes da implementação no SAX Web (decisões em `decisoes.md`). Nenhuma loja real foi chamada.
Fontes lidas: `newsax/Forms And Units/_Shared/integracoes/lojaIntegrada/` (todos os 15 arquivos `.pas`/`.dfm`,
`uIntegracaoLojaIntegrada.pas` inteiro), os chamadores em `Forms And Units`, `ServiceIntegracao/uPrincipal.pas`,
`Resources/Permissoes/PERMISSOES.xml`, a API (`api/`) e o banco local `engepad_*` (MySQL 127.0.0.1:3307, só
`SHOW CREATE`/`SELECT`).

Convenção: `uILI` = `_Shared/integracoes/lojaIntegrada/uIntegracaoLojaIntegrada.pas`; `uPar` =
`…/lojaIntegrada/uParametroIntegracaoLojaIntegrada.pas`; `uFrmPar` = `…/lojaIntegrada/uFrmParametroLojaIntegrada.pas`;
`uFI` = `_Shared/integracoes/uFuncoesIntegracoes.pas`. Números de linha do arquivo original.

---

## 1. Visão geral

A integração é **por empresa (filial)**, tabela própria `principal.integracao_lojaintegrada`. Foi escrita copiando
outras integrações (Wapstore/AnyMarket/Precode): sobram mensagens "WAPSTORE" (`uILI:273`, `:856`, `:903`), campos
`partnerId`/`priceFactor`/`skus` do AnyMarket e `SkuPrecode` no relatório (`uILI:1558`).

Na prática **só funcionam quatro fluxos**: importação de pedidos (loja → SAX), estoque, preço e status/nota/rastreio
(SAX → loja). Todo o envio de catálogo (produto, grade, foto, marca, grupo, subgrupo, setor) está **comentado** em
`IntegrarObjeto` (`uILI:2887-2967`) e devolve "INTEGRACAO DO OBJETO NÃO IMPLEMENTADA" (`uILI:2970`); além disso nada
no desktop enfileira esses objetos para a Loja Integrada. O vínculo produto SAX × produto da loja é **manual**
(códigos digitados na tela "Produto Loja Integrada").

| Fluxo | Sentido | Situação | Gatilho / frequência |
|---|---|---|---|
| Pedidos e orçamentos | Loja → SAX | ativo | botão "Sincronizar pedidos" da tela Integrações SAX (433.66, `u_IntegracaoSAXWeb.pas:3764`) ou serviço do Windows (`ServiceIntegracao/uPrincipal.pas:2423-2489`, timer `TimerIntegracaoAutomatica` de 375.000 ms = 6,25 min, `uPrincipal.dfm:19-22`) quando alguma empresa tem `INTEGRACAO_AUTOMATICA_ATIVA = 'S'` |
| Clientes | Loja → SAX | ativo (dentro do pedido) | cria o cliente pelo CPF/CNPJ ou **sobrescreve o endereço** do existente (`uILI:757-908`) |
| Estoque (`ESTOQUE_PRODUTO`) | SAX → loja | ativo | fila `pendencias_integracao` (API `LOJA_INTEGRADA`), processada pelo botão "Integrar objetos" (433.65, `u_IntegracaoSAXWeb.pas:1916`) ou pelo serviço; enfileirado a cada mudança de saldo (ver 1.1) |
| Preço (`PRECO_PRODUTO`) | SAX → loja | ativo | fila; enfileirado no cadastro de produto, reajuste de preços, grade (ver 1.1) |
| Status do pedido (`STATUS_PEDIDO`) | SAX → loja | ativo | fila; cancelamento do pedido (`pedido_cancelado`) e orçamento convertido em pedido (`pedido_pago`) |
| Nota fiscal (`NOTA_FISCAL`) | SAX → loja | ativo | fila; ao autorizar/faturar a NF-e de pedido da loja; envia a chave e muda o status para `em_producao` |
| Rastreio (`RASTREIO_TRANSPORTADORA`) | SAX → loja | ativo | fila; cadastro do código de rastreio ou, com "Atualizar pedido para ENVIADO ao faturar", na emissão da nota (rastreio em branco); status `pedido_enviado` ou `pedido_entregue` |
| Cupom → vendedor | Loja → SAX | ativo | `cupom_desconto.codigo` do pedido define o vendedor (aba Vendedores) e, sem intermediador, também é tentado como intermediador |
| Produto / grade (variações) / foto / marca / categorias (grupo, subgrupo) / setor (local de estoque) | SAX → loja | **desativado** (código comentado, corpo e rotas do AnyMarket `/v2/...`) | nenhum (`uILI:2887-2967`) |
| Padronizado (kit) | Loja → SAX | só na importação: item do pedido que é um padronizado vira os itens do padronizado (`uILI:1071-1162`) | — |
| Consulta de produtos da loja | Loja → SAX (leitura) | tela existe mas **ninguém a abre** e usa `/v2/products` sem chave | — |

### 1.1 Quem gera pendências `LOJA_INTEGRADA`

Função única `InserePendenciaIntegracaoLojaIntegrada` (`uFI:4514-4700`): uma pendência para **cada empresa** com
`integracao_lojaintegrada.ATIVO = 'S'` (o parâmetro `AEmpresaID` é ignorado), com filtros por objeto e prioridade pela
posição na lista (`uFI:4676`):

| Objeto (prioridade) | Filtro (uFI) | Onde nasce no desktop |
|---|---|---|
| `ESTOQUE_PRODUTO` (7), `ID_OBJETO` = linha de `prod_setor` | setor em `integracao_lojaintegrada_set_es` **comparando `INTEGRACAO_LOJAINTEGRADA_ID` com o `EMPRESA_ID`** (defeito, `uFI:4548-4550`) e produto com `produto_lojaintegrada_filial.INTEGRAR_LOJAINTEGRADA = 'S'` (`uProduto.pas:984`) | `FuncoesProdutos.pas:1606` (`AjustEstSetor`, toda mudança de saldo), `CadProdutos.pas:6950`, `u_cadastroGrade.pas:9647`, `BALANCOS.pas:1509/2306`, `u_cadastroCorretorEstoque.pas:1228/1576` |
| `PRECO_PRODUTO` (8), `ID_OBJETO` = produto | produto marcado na filial | `CadProdutos.pas:7338/16440`, `ReajustePrecos.pas:827/987`, `DADOS.pas:14806`, `u_dm_grade.pas:1265` |
| `STATUS_PEDIDO` (10) | pedido com `COD_EXTERNO <> 0` e `LOJA_INTEGRADA = 'S'` | `ORCAMENTOS.pas:9166` (cancelamento → `pedido_cancelado`), `uFuncoesGenericasOrcamento.pas:2015` (orçamento convertido em pedido → `pedido_pago`) |
| `NOTA_FISCAL` (11) | nota com pedido da loja (`COD_EXTERNO <> 0`); com `ATUALIZA_PEDIDO_ENVIADO_FATURAR = 'S'` cria rastreio vazio (`CodigoRastreio = ' '`, histórico "Integração Loja Integrada") e enfileira `RASTREIO_TRANSPORTADORA` (`uFI:4588-4636`) | `FuncoesVendas.pas:673/10085`, `NFe.pas:1611`, `uFaturamentoUtils.pas:7192` |
| `RASTREIO_TRANSPORTADORA` (12) | nota do rastreio com pedido da loja | `CodigoRastreamento.pas:287`, `uFI:4632` |
| `GRUPO`(1), `SUBGRUPO`(2), `CARACTERISTICA_GRADE`(3), `MARCA`(4), `GRADE`(5), `PRODUTO`(6), `FOTO_PRODUTO`(9) | — | **nenhum lugar** (e o envio está comentado) |

Processamento (`u_IntegracaoSAXWeb.pas:1916-1990`): percorre as pendências `LOJA_INTEGRADA` (selecionadas ou todas),
chama `IntegrarObjeto` (`uILI:2820`, `Sleep(100)` "10 req/s"); "OK" apaga a pendência; senão grava `RESULTADO`,
`DATA_INTEGRACAO`, `ID_USUARIO` e tenta de novo em toda rodada, **sem limite**. Exclusão manual: 433.67
(`u_IntegracaoSAXWeb.pas:2883`).

### 1.2 Disparo e telas

| O quê | Onde |
|---|---|
| Flag de "integração ativa" no login | `u_login.pas:4407` (`integracaoAtivaLogin := isIntegracaoAtiva()` = existe linha com `ATIVO = 'S'`, `uILI:3719`) |
| Parâmetros | Supervisor > Empresas > botão direito > Integrações > **Loja Integrada** (`Empresas.pas:472-490`, `Empresas.dfm:420`) → `TFrmParametroLojaIntegrada` |
| Produto/grade/padronizado por filial | botão direito > Integrações > **Loja Integrada** em Produtos (`Produtos.pas:6556`, visível com a flag, `:2241`), Grades (`Grades.pas:630`, `:605`) e Serviços padronizados (`VENDAS/Padronizados.pas:295`, `:202`) → `TFrmProdutoFilialLojaIntegrada` |
| Integrações SAX | painel Loja Integrada visível com integração ativa (`u_IntegracaoSAXWeb.pas:6802`): "Integrar objetos" 433.65, "Sincronizar pedidos" 433.66, "Excluir pendências" 433.67 (`PERMISSOES.xml:2601-2603`) |
| Serviço do Windows | `ServiceIntegracao/uPrincipal.pas:2423-2489`: registra a rodada em `integracao_automatica` (API `LOJA_INTEGRADA`), clica `btnDadosLojaIntegrada` num `TFRM_IntegracaoSAXWeb` criado na hora (só se houver pendência) e chama `sincronizarPedidos(0, nil, true)` sempre |
| Fornecedor (transportadora) | aba "Loja Integrada" do cadastro de fornecedor (`u_cadastrofornecedor.pas:227`, visível com a flag `:3374`): código da forma de envio (`cad_forn.LOJAINTEGRADA_ID`, `:1897-1902`) e estados atendidos (`fornecedor_lojaintegrada_estado`, `:1207-1232`) |
| Filtros por canal | Produtos/RelProdutos ("tem código Loja Integrada", `Produtos.pas:2488/2584/2586`, `RelProdutos.pas:1816/1889`), impressão de pedidos em lote (`u_impressaoPedidoLote.pas:1443/1633`) |
| `TFrmConsultaProdutoLojaIntegrada` | **não é aberta por nenhum form** (só listada no `Sax_desenvolvimento.dpr:2075`) |

---

## 2. API da Loja Integrada usada

URL base = `integracao_lojaintegrada.URL` (`uILI:268-274`, erro "URL DE INTEGRAÇÃO WAPSTORE NÃO CONFIGURADA!").
Autenticação: **query string** `format=json&chave_api=<CHAVE_API>&chave_aplicacao=<CHAVE_APLICACAO>` montada em
`inicializaHttp` (`uILI:1699-1721`; recusa se uma das chaves estiver vazia), header `Content-Type: application/json`,
TLS 1.2 (`uILI:137-145`). **Só três chamadas anexam a chave** (busca/leitura de pedido, estoque e preço); as demais
ficam sem autenticação (ver defeitos).

### 2.1 Endpoints da Loja Integrada (`/v1`)

| Uso | Método e URL (como o código monta) | Parâmetros / corpo | Resposta lida |
|---|---|---|---|
| Lista de pedidos | `GET {URL}/v1/pedido/search/?{chaves}&offset={pág×20}&limit=20[&since_atualizado=AAAA-MM-DDThh%3Ann%3Ass]` (`uILI:536-540`) | paginação por `offset`/`limit` 20 até `objects` vazio; `since_atualizado` = `DATA_HORA_ULTIMO_PEDIDO` (omitido se 0) | `objects[].numero`, `objects[].situacao.codigo` (`uILI:570-589`) |
| Pedido | `GET {URL}/v1/pedido/{numero}?{chaves}` (`uILI:596-597`) | — | ver 2.3 |
| Estoque | `PUT {URL}/v1/produto_estoque/{id_loja}?{chaves}` (`uILI:1958`) | `{"situacao_em_estoque": <PRAZO_ADICIONAL>, "gerenciado": true, "quantidade": <trunc(saldo≥0)>}` (`uILI:1920-1926`) | 200/201 ou corpo vazio = OK |
| Preço | `PUT {URL}/v1/produto_preco/{id_loja}?{chaves}` com `TACBrHTTP` (`uILI:3112`) | `{"cheio": preço da tabela, "custo": custo médio, "promocional": …}` (lkJSON, `uILI:3056-3073`) | 200/201 ou vazio |
| Situação do pedido | `PUT {URL}/v1/situacao/pedido//{numero}` (**barra dupla, sem chave**, `uILI:1744/1763`, `:1792/1820`, `:3547/3566`) | `{"codigo": "pedido_pago" \| "pedido_cancelado" \| "em_producao" \| "pedido_enviado" \| "pedido_entregue"}` | 200/201 |
| Rastreio | `PUT {URL}v1/pedido_envio//{LOJA_INTEGRADA_ENVIO_ID}` (**sem a barra inicial, barra dupla, sem chave**, `uILI:3423/3446`) | `{"objeto": "<código de rastreio>"}` | 200/201 → manda a situação |
| Nota fiscal | `POST {URL}/v1/integration/pedido/nf` multipart (`uILI:2761-2790`) | `account_key` = CHAVE_API, `access_key` = chave da NF-e, `sale_number` = nº do pedido na loja, `url` = portal da NF-e fixo, `date`, `invoice_number`, `serie` | 200/201 → manda situação `em_producao` |

Limite de requisições: se a mensagem da exceção contém "633", espera 31 s e tenta uma vez mais
(`uILI:545-559`, `:602-616`). Não há outro tratamento de 429.

### 2.2 Endpoints `/v2` (formato AnyMarket — não são da Loja Integrada)

Usados só pelo código desativado e pela consulta de produtos; nenhum anexa a chave: `GET/POST/PUT /v2/products`
(`uILI:1383-1418`, `:2550-2577`, `:3316-3356`), `PUT /v2/products/{grade}/skus/{sku}` (`:3351`),
`GET/DELETE/POST /v2/products/{id}/images` (`:180`, `:243`, `:2158`), `POST/PUT /v2/categories` (`:2636`, `:3608`),
`POST/PUT /v2/brands` (`:2702`), `POST/PUT /v2/stocks/locals` (`:3488`), `PUT /v2/orders/{id}` (conclusão, `:1860`),
`PUT /v2/orders/{id}/nfe` (XML, `:3667`), `PUT /v2/orders/feeds/{id}` (`removerPedidoFeed`, `:3768`, **nunca chamado**).
Corpos com `title`, `description`, `nbm.id`, `brand`, `category`, `warrantyTime`, `weight/height/width/length`,
`priceFactor`, `calculatedPrice`, `definitionPriceScope`, `skus[{price, amount, ean, partnerId, title, variations}]`,
fotos por FTP (`uILI:1993-2272`).

### 2.3 Campos lidos do JSON do pedido (`GET /v1/pedido/{numero}`)

| Campo | Uso (uILI) |
|---|---|
| `numero` | `cad_orca.ID_INTERNA` e `COD_EXTERNO` = só números (`:669`, `:718-719`) |
| `data_modificacao` (ou `data_criacao`) | `DATA_ATUALIZACAO_INTEGRACAO` e avanço de `DATA_HORA_ULTIMO_PEDIDO` (`:673-686`, `:722`) |
| `data_criacao` | data/hora de cadastro (`:754-755`) |
| `valor_envio`, `valor_total`, `valor_desconto`, `valor_subtotal` | frete, total geral, desconto, total de produtos (`:724-728`) |
| `cliente.cpf` / `cliente.cnpj`, `nome`, `sexo`, `razao_social`, `data_nascimento`, `telefone_principal`, `telefone_celular` | cliente (`:758-819`); e-mail **não lido** |
| `endereco_entrega.cep`, `endereco`, `numero`, `bairro`, `complemento`, `cidade`, `estado`, `referencia` (`promisedShippingTime` se houver) | endereço do cliente e do pedido; cidade → IBGE por ACBr (`:821-852`, `:865-901`, `:948-979`) |
| `id_anymarket`, `id_externo`, `cupom_desconto.codigo` | intermediador (`fornecedor_marketplaces_ids`, `:912-934`) |
| `cupom_desconto.codigo` | vendedor (`:1243-1261`) |
| `envios[0].prazo`, `envios[0].id`, `envios[0].forma_envio.code` | previsão de entrega, `LOJA_INTEGRADA_ENVIO_ID`, transportadora (`:996-1027`) |
| `itens[].produto` (URI; usa o trecho após a última `/`), `nome`, `quantidade`, `preco_venda`, `preco_cheio` | itens (`:1030-1209`); `preco_cheio` só soma um total que não é usado |
| `pagamento[]` | **bloco comentado** (`:1228-1240`) — pagamento real ignorado |

---

## 3. Tabelas do banco

Estrutura conferida na `engepad` (`SHOW CREATE TABLE`). **Todas vazias** na engepad e na demo; nenhum pedido
`LOJA_INTEGRADA = 'S'` (0 de 2.859), nenhuma pendência `LOJA_INTEGRADA`, nenhum `fornecedor_marketplaces_ids` do canal.

| Banco | Tabela | Chaves / índices | Lida / gravada por |
|---|---|---|---|
| principal | `integracao_lojaintegrada` | PK `ID`; **sem índice/unicidade em `EMPRESA_ID`** | `uPar` (lê tudo `:164-206`, grava `:276-437`, `DATA_HORA_ULTIMO_PEDIDO` `:439-463`) |
| principal | `integracao_lojaintegrada_set_es` (`ID`, `INTEGRACAO_LOJAINTEGRADA_ID`, `SETOR_ESTOQUE_ID`) | FKs para `setores` e `integracao_lojaintegrada` `ON DELETE CASCADE`; índice `UNQ_…` **não único** | `uParametrosIntegracaoLojaIntegradaSetorEstoque.pas`; soma do estoque `uILI:285-288`; filtro da fila `uFI:4548` |
| principal | `vendedores_sax_lojaintegrada` (`ID`, `USUARIO_ID`, `LOJAINTEGRADA_ID varchar(20)` = código do cupom, `INTEGRACAO_LOJAINTEGRADA_ID`) | PK só; sem FK, sem índice em `LOJAINTEGRADA_ID` | `uVendedoresSaxLojaIntegrada.pas`; busca **sem filtrar a integração/empresa** em `uUsuario.pas:725-737`. `uVendedoresCupomSaxLojaIntegrada.pas` é cópia (mesma tabela, `LOJAINTEGRADA_ID` como inteiro) e **não é usada** |
| publico | `produto_lojaintegrada_filial` (`PRODUTO_ID`, `EMPRESA_ID`, `INTEGRAR_LOJAINTEGRADA` S/N, `PRAZO_ADICIONAL int(3)`) | PK só; **sem unicidade (produto, empresa)** | `uProdutoFilialLojaIntegrada.pas`; `uProduto.pas:984` (fila); `uILI:1349` (prazo → `situacao_em_estoque`) |
| publico | `produto_lojaintegrada_ids` (`PRODUTO_ID`, `LOJAINTEGRADA_ID varchar(20)`, `EMPRESA_ID`) | único (`PRODUTO_ID`, `LOJAINTEGRADA_ID`, `EMPRESA_ID`); **sem índice por `LOJAINTEGRADA_ID`+empresa** (busca do item do pedido) | tela Produto Loja Integrada (`uFrmProdutoFilial…:476-495`); `uILI:1367` (item do pedido), `:3025` (envio), `:2295/3366` (código desativado) |
| publico | `grade_lojaintegrada_filial` | **não existe na engepad** — a tela "Integrações > Loja Integrada" de Grades quebra ao abrir | `uGradeFilialLojaIntegrada.pas` |
| publico | `grade_lojaintegrada_ids` | único (`GRADE_ID`, `LOJAINTEGRADA_ID`, `EMPRESA_ID`) | tela (`:499-518`); `uILI:2991` (fotos/código desativado) |
| publico | `padronizado_lojaintegrada_filial` | PK só | tela (padronizado) |
| publico | `padronizado_lojaintegrada_ids` | único (`PADRONIZADO_ID`, `LOJAINTEGRADA_ID`, `EMPRESA_ID`) | tela (`:522-541`); item do pedido `uILI:1331` |
| publico | `fornecedor_lojaintegrada_estado` (`FORNECEDOR_ID`, `ESTADO char(2)`) | FK `cad_forn` (sem `ON DELETE`) | transportadora por UF (`uFornecedor.pas:587-601`) |
| publico | `cad_forn.LOJAINTEGRADA_ID varchar(100)` | — | transportadora pela forma de envio (`uFornecedor.pas:671-685`); global (uma loja só) |
| publico | `fornecedor_marketplaces_ids` (`MARKETPLACE = 'LOJA_INTEGRADA'`, `MARKETPLACE_ID`) | — | intermediador (`uFornecedor.pas:467-483`) |
| publico | `cad_pmar`, `cad_pgru`, `subgrupos` `.LOJAINTEGRADA_ID int`; principal `setores.LOJAINTEGRADA_ID int` | — | só no código desativado (`salvarLojaIntegrada`) |
| principal | `cad_orca.LOJA_INTEGRADA enum('S','N')`, `LOJA_INTEGRADA_ENVIO_ID int`, `ID_INTERNA`, `COD_EXTERNO`, `DATA_ATUALIZACAO_INTEGRACAO`, `MARKETPLACE`, `MARKETPLACE_INTERMEDIADOR_ID` | `ID_INTERNA` não único | `uPedido.pas:1056/1063/2335/2352`; duplicidade por `ID_INTERNA` sem canal (`uPedido.pas:1305-1322`) |
| principal | `pro_orca`, `par_orca` (itens e parcelas) | — | `uILI:3922-3945` |
| principal | `pendencias_integracao` (`API = 'LOJA_INTEGRADA'`) e `integracao_automatica` | enum já tem `LOJA_INTEGRADA` nas duas | fila e registro das rodadas |

### 3.1 Colunas de `integracao_lojaintegrada` × tela "Parâmetros LojaIntegrada"

| Coluna | Aba / rótulo na tela (`uFrmParametroLojaIntegrada.dfm`) | Para que serve / usada? |
|---|---|---|
| `EMPRESA_ID` | (empresa da linha clicada) | filial da integração |
| `ATIVO` | Dados / "Integração Ativa" | liga tudo (menus, fila, pedidos) |
| `INTEGRACAO_AUTOMATICA_ATIVA` | Dados / "Integração Automática" | serviço do Windows roda a integração (`uILI:3737`) |
| `URL` | Dados / "URL de acesso:" | URL base da API |
| `CHAVE_API` | Dados / "Chave API:" | `chave_api` (texto puro, campo sem máscara) |
| `CHAVE_APLICACAO` | Dados / "Chave Aplicação:" | `chave_aplicacao` (texto puro) |
| `TABELA_PRECO_PRODUTO_ID` | Dados > Preços / "Tabela de preço do produto:" | preço enviado (`cheio`/promoção) |
| `CARACTERISTICA_LARGURA_ID` / `_ALTURA_ID` / `_COMPRIMENTO_ID` | Dados > Características / "Largura:", "Altura:", "Comprimento:" | dimensões — **só no código desativado** |
| `SINCRONIZAR_ESTOQUE` (`ESTOQUE_REAL`/`ESTOQUE_ATUAL`/`ESTOQUE_CUSTOMIZADO`) | Estoques / "Sincronizar Estoque:" | regra do saldo; "Estoque Atual" cai na fórmula customizada (defeito, `uILI:298-321`) |
| `FORMULA_ESTOQUE` | Estoques / "Estoque Customizado:" (10 opções: (+) Estoque Geral, (+) Pedido de Compra, (+) Montagem (Produto Acabado), (−) Pedido de Venda, (−) Ordem de Serviço Aprovada, (+/−) Transferência, (−) Empenho (Produção), (−) Lotes de Montagem (SubProduto), (−) Pedido de Montagem (SubProduto), (−) Orçamento de Venda) | fórmula montada em `uFrmPar:896-914` |
| (tabela `_set_es`) | Estoques / "Setores de estoque:" (Item, Setor, Descrição) | setores somados; só setores da própria empresa (`uFrmPar:614`) |
| `TABELA_PRECO_PEDIDO_ID` | Pedidos / "Tabela de preço:" | `cad_orca.TABELA` |
| `FORMA_PAGAMENTO_PEDIDO_ID` | Pedidos / "Forma de Pagamento Padrão" | forma do pedido e dias da 1ª parcela |
| `TIPO_RECEBIMENTO_PEDIDO_ID` | Pedidos / "Tipo de Recebimento Padrão" | tipo da parcela única |
| `VENDEDOR_PADRAO_ID` | Pedidos / "Vendedor Padrão:" | vendedor sem cupom (obrigatório: sem ele o pedido é recusado) |
| `SEPARAR_PRODUTOS_PEDIDO` | Pedidos / "Separar Produtos Automaticamente" | quantidade separada = quantidade |
| `ATUALIZA_PEDIDO_ENVIADO_FATURAR` | Pedidos / "Atualizar pedido para ENVIADO ao faturar" | cria rastreio vazio na nota → status `pedido_enviado` (`uFI:4601`) |
| `INTEGRA_ESTOQUE_SINCRONIZAR_PED` | Pedidos / "Integrar Estoque ao sincronizar pedidos/orçamentos" | **não usado** |
| `SINCRONIZAR_ORCAMENTOS` | Pedidos / "Sincronizar Orçamentos" | importa `aguardando_pagamento` como orçamento `EA` |
| `SINCRONIZAR_PEDIDOS` + `SINCRONIZAR_PEDIDOS_ORCAMENTOS` (`ORCAMENTO`/`PEDIDO`) | Pedidos / "Sincronizar Pedidos" + caixa ORCAMENTOS/PEDIDOS ao lado | importa `pedido_pago`; entra como `AI` (PEDIDO) ou `EA` (ORCAMENTO) |
| `SINCRONIZAR_CANCELADOS` | Pedidos / "Sincronizar Cancelados" | **não usado** (cancelados são pulados, `uILI:587-589`) |
| `INTEGRA_TRANSPORTADORA_ESTADO` | Pedidos / "Integrar Transportadora por Estado/Região" | transportadora pela UF de entrega |
| `ATUALIZAR_PEDIDO_CONEMB` / `ATUALIZAR_PEDIDO_OCORREN` | Pedidos / "Atualizar Pedido ao processar arquivo CONEMB/OCORREN" | **não usados** |
| `REMOVER_PEDIDO_FILA` | Pedidos / "Remover Pedidos da Fila (FEED)" | só em `removerPedidoFeed`, **nunca chamado** |
| (tabela `vendedores_sax_lojaintegrada`) | Vendedores / "Vinculo dos Vendedores SAX:" (Item, Código, Nome, Loja Integrada ID) | cupom → vendedor |
| `SERVIDOR_FTP`, `USUARIO_SERVIDOR_FTP`, `SENHA_SERVIDOR_FTP`, `TLS_SERVIDOR_FTP`, `SSL_SERVIDOR_FTP`, `URL_IMAGENS_FTP` | FTP / "Servidor:", "Usuário", "Senha" (máscara `*`), "Utilizar TLS", "Utilizar SSL", "URL Imagens:" | fotos — **só no código desativado**; senha em texto puro |
| `TABELA_PRECO_ID` | (sem campo na tela) | **não lido nem gravado** |
| `DATA_HORA_ULTIMO_PEDIDO` | (sem campo na tela; regravado ao salvar a tela) | filtro `since_atualizado` |

---

## 4. Pedido: como vira registro no SAX

`sincronizarPedidos` (`uILI:3812-4014`) percorre as `integracao_lojaintegrada` ativas (`:3843`); para cada uma lê
orçamentos (se `SINCRONIZAR_ORCAMENTOS`) e depois pedidos (se `SINCRONIZAR_PEDIDOS`) — **duas varreduras completas**
da busca, cada uma com um `GET` por pedido (`getListaPedidosOrcamentos`, `uILI:336-1325`). O `ADataDesde` recebido é
ignorado (`dataConsulta` nem é inicializada, `:3867/3884`); vale `DATA_HORA_ULTIMO_PEDIDO`.

| Item | Regra (uILI) |
|---|---|
| Situações importadas | `aguardando_pagamento` → orçamento; `pedido_pago` → pedido; `pedido_cancelado` e **todas as outras** (`pagamento_em_analise`, `pedido_em_separacao`, `pedido_enviado`…) são ignoradas (`:579-589`) |
| Tabela / tipo | `cad_orca` (tipo padrão 1 do `TPedido`, `uPedido.pas:684`), itens em `pro_orca`, parcelas em `par_orca` |
| Situação | novo: `EA` se veio da busca de orçamentos ou o modo é `ORCAMENTO`; senão `AI` com data/hora de pedido e aprovação = agora (`:734-748`). Existente `EA` na busca de pedidos e com `data_modificacao` diferente → vira `AI` "ORCAMENTO ATUALIZADO PARA PEDIDO" (`:689-701`); demais existentes → "pedido já importado anteriormente" |
| Duplicidade | `cad_orca.ID_INTERNA = numero` **sem filtrar empresa nem canal** (`uPedido.pas:1305-1322`; de novo em `verificarPedidoImportado`, `:4038-4052`) |
| Identificação | `ID_INTERNA` = `numero`; `COD_EXTERNO` = dígitos do `numero`; `LOJA_INTEGRADA = 'S'`, `MARKETPLACE = 'S'`, indicador de presença 2, `FILIAL` = empresa da integração (`:714-719`) |
| Fixos | `SETOR = 1` ("Fixo 15/10/2018"), frete `C` (CIF) fixo (`:720-721`), `QuantidadeVolumes = 1`, percentual manipulado 100 |
| Valores | frete = `valor_envio`, total = `valor_total`, desconto = `valor_desconto`, produtos = `valor_subtotal`; desconto de cada item proporcional ao subtotal; frete rateado pelo valor líquido, o último item leva a sobra; peso pelo cadastro (gramas → kg com `ZCAD_PARADEFINICAO_KILO_GRAMA = 2`) |
| Itens | id do produto da loja = trecho final de `itens[].produto` → `produto_lojaintegrada_ids` (empresa); se não achar → `padronizado_lojaintegrada_ids` → itens do padronizado (preço do item do padronizado, desconto se o preço da loja for menor, **recusa se for maior**); sem nenhum → "produto/padronizado … não encontrado!" (`:1065-1208`); unidade de saída padrão do produto |
| Cliente | `TCliente.CreateCNPJ` pelo CPF (ou CNPJ) formatado (`:760-765`). Novo: nome, CPF/CNPJ, RG `0`/`ISENTO`, sexo, apelido = razão social, nascimento, 3 telefones (vazio vira `(00)00000-0000`), endereço = entrega, IBGE, entrega = mesmo endereço; **sem e-mail**. Existente: **endereço principal e de entrega sobrescritos** pelo de entrega do pedido + data de recadastro. Pedido sem CEP/endereço é recusado |
| Endereço de entrega do pedido | `endereco_entrega` (`:948-979`) |
| Transportadora | com "por Estado/Região": `fornecedor_lojaintegrada_estado` pela UF (recusa se não achar); senão `envios[0].forma_envio.code` = `cad_forn.LOJAINTEGRADA_ID` (recusa se não achar) (`:981-1027`) |
| Previsão de entrega | `DATA_ATUALIZACAO_INTEGRACAO + envios[0].prazo` dias (`:1000-1001`) |
| Envio | `envios[0].id` → `LOJA_INTEGRADA_ENVIO_ID` (usado no rastreio) |
| Intermediador | `fornecedor_marketplaces_ids` por `id_anymarket`, depois `id_externo`, depois código do cupom (`:912-934`); a recusa quando não acha está comentada |
| Vendedor | com cupom: `vendedores_sax_lojaintegrada.LOJAINTEGRADA_ID = código do cupom` (recusa se não achar); sem cupom: `VENDEDOR_PADRAO_ID` (recusa se 0) (`:1243-1261`) |
| Cupom | não há registro do cupom no pedido; só serve para vendedor/intermediador (o desconto vem em `valor_desconto`) |
| Pagamento / parcelas | **uma parcela** com o total geral, vencimento = hoje + dias da 1ª parcela da forma padrão, tipo de recebimento padrão, `TipReceVende = 0`; forma = parâmetro (`:1263-1296`) |
| Tabela de preço | `TABELA_PRECO_PEDIDO_ID` |
| Transação (CFOP/natureza) | **não encontrado** — a integração não define |
| Impostos / reserva de estoque | **não calculados / não feitos** |
| Gravação | `pedido.salvar`, depois `ExcluirProdutos` + grava itens, `excluirParcelas` + grava parcelas (erro `INDEX_PAROCA` engolido), **fora de transação** (`:3913-3945`); pendência CorpEM se for pedido; log "PEDIDO CADASTRADO PELA IMPORTAÇÃO…" |
| Volta à loja | nada ao importar (status só quando o SAX converte orçamento em pedido ou cancela) |
| Avanço da data | `DATA_HORA_ULTIMO_PEDIDO` = maior `data_modificacao` gravada, **só se nenhum pedido falhou** por outro motivo que não "já importado" (`:3950-3989`) |
| Resultado | manual: relatório em tela (`imprimirDetalheResultadoSincronizacao`, `:1455-1697`); automático: `doSaveLog` |

---

## 5. Parâmetros do sistema e da empresa lidos

| Parâmetro | Onde | Uso |
|---|---|---|
| `ZCAD_PARADEFINICAO_KILO_GRAMA` | `uILI:1215` | peso em gramas → kg no pedido |
| `ZCAD_PARAGRAVAR_FOTO`, `ZCAD_PARAFOTOS` | `uILI:2120-2130` | local das fotos (só no envio de fotos desativado) |
| `ZCAD_EMPRRAZAO_SOCIAL` | `uILI:1491` | cabeçalho do relatório da sincronização (empresa do login) |
| `ZCAD_EMPRULTIMA_SINCRONIZACAO_PRECODE` | `u_IntegracaoSAXWeb.pas:3779` | passado como "data desde" e **ignorado** |

Nenhum `ZCAD_PARA*`/`ZCAD_EMPR*` próprio da Loja Integrada: todas as regras estão em `integracao_lojaintegrada`.
Parâmetros de outras entidades usados indiretamente: dias da 1ª parcela da forma de pagamento, unidade de saída
padrão do produto, `ConsumidorFinal` do cliente.

---

## 6. Defeitos e riscos do desktop (a não copiar)

1. **Chave ausente em várias chamadas**: situação do pedido, nota (`account_key` só), rastreio e todo o `/v2` não
   anexam `chave_api`/`chave_aplicacao` (`uILI:1763`, `:1820`, `:3566`, `:3446`, `:1418`). Situação, rastreio e
   entregue tendem a responder 401.
2. URLs malformadas: `/v1/situacao/pedido//{n}` (`:1744`+`:1763`) e `{URL}v1/pedido_envio//{id}` (`:3423`+`:3446`).
3. Situação `em_producao` enviada ao **emitir a nota** (`:3560`); com "ENVIADO ao faturar" o rastreio é criado com
   código `' '` e a loja recebe `objeto: ""` + `pedido_enviado` (`uFI:4603-4632`).
4. Preço promocional envia o **preço cheio** em `promocional` (`:3066`); no produto/grade (desativado) a promoção só vale
   sem validade (`:3182`, `:2364`).
5. Estoque: "Estoque Atual" cai na fórmula customizada (condição repetida, `:298-321`); `situacao_em_estoque` recebe o
   prazo adicional em dias (`:1918-1922`); saldo truncado; o mesmo saldo vai para todos os códigos vinculados.
6. Fila de estoque compara `INTEGRACAO_LOJAINTEGRADA_ID` com o código da empresa (`uFI:4548-4550`) — só funciona se o
   `ID` da integração coincidir com o da empresa (a API já trata do jeito certo, `services/estoque/integracoes.js:14`).
7. `InserePendenciaIntegracaoLojaIntegrada` ignora `AEmpresaID` e enfileira para todas as empresas ativas.
8. Duplicidade por `ID_INTERNA` **sem empresa nem canal** (`uPedido.pas:1310`): número de pedido da loja igual ao de
   outro canal (ou de outra loja/empresa) é tratado como "já importado" — colisão real com `ID_INTERNA` usado por outros
   canais.
9. Gravação do pedido **sem transação** (cabeçalho, itens, parcelas; `:3913-3945`), erro de índice de parcela engolido.
10. Exceção que não seja `EExceptionLojaIntegrada` num pedido (JSON sem `envios`, `id_anymarket`, `cnpj`, divisão por
    zero com subtotal 0 em `:1119`/`:1170`) **aborta a empresa inteira** (`:1317-1323`); e um pedido com erro
    permanente (produto sem vínculo) impede o avanço de `DATA_HORA_ULTIMO_PEDIDO`, fazendo tudo desde então ser
    relido a cada 6,25 min.
11. Varredura dupla (orçamentos e pedidos) com `GET` por pedido, filtrando a situação no cliente; situações
    intermediárias nunca importadas; cancelamento na loja **não tratado** (`SINCRONIZAR_CANCELADOS` não lido).
12. Pagamento real ignorado (bloco comentado), uma parcela fixa; setor 1 e frete CIF fixos; sem transação/CFOP, sem
    impostos, sem reserva de estoque.
13. Cliente existente tem o endereço principal **sobrescrito** pelo de entrega; e-mail não importado; telefone de
    preenchimento `(00)00000-0000`; datas por `StrToDate` dependente da configuração regional do Windows (`:340-356`).
14. `TPedido` criado e logo substituído (vazamento, `:665`/`:671`); listas de setores/vendedores não liberadas
    (`uPar:227-242`); `removerPedidoFeed`, `integrarConclusaoPedido`, `integrarXMLNotaFiscal`, `integrarSetorEstoque`
    nunca chamados; `gerarTodasParcelas` não inicializado.
15. Pendência com erro tentada **para sempre**, sem contador nem log de chamadas; mensagens copiadas ("WAPSTORE",
    `SkuPrecode`).
16. `CHAVE_API`, `CHAVE_APLICACAO` e `SENHA_SERVIDOR_FTP` em **texto puro**; chaves exibidas sem máscara na tela.
17. Sem unicidade de `integracao_lojaintegrada.EMPRESA_ID` (`CreateEmpresa` pega a primeira, `uPar:213-225`), de
    `produto_/padronizado_lojaintegrada_filial` (produto, empresa) nem índice por `LOJAINTEGRADA_ID`.
18. Vendedor por cupom busca em `vendedores_sax_lojaintegrada` **sem filtrar a integração** (`uUsuario.pas:731`);
    `cad_forn.LOJAINTEGRADA_ID` e `fornecedor_lojaintegrada_estado` globais (uma loja por base).
19. `grade_lojaintegrada_filial` não existe na engepad: Grades > Integrações > Loja Integrada quebra.
20. Tela Produto Loja Integrada: "Gravar" apaga os códigos do produto/grade/padronizado em **todas** as empresas e
    regrava só as que têm integração ativa (`uFrmProdutoFilial…:476`, `:499`, `:522`) — perde códigos de empresa com a
    integração desligada; sem transação; `atualizarProdutosGrade` nunca é chamado (os produtos da grade não herdam a
    marcação).
21. Cadastro de fornecedor confere estado repetido na lista do **AnyMarket** em vez da Loja Integrada
    (`u_cadastrofornecedor.pas:1221-1225`).
22. Serviço do Windows aciona `btnDadosLojaIntegrada.Click`, que confere a permissão 433.65 do usuário do serviço
    (`u_IntegracaoSAXWeb.pas:1924`) — a conferir se o serviço tem esse usuário.
23. Limite de requisições tratado por "633" na mensagem e uma única espera de 31 s (`uILI:545-559`).
24. Consulta de produtos usa `/v2/products` (AnyMarket) sem chave e busca **todos os produtos uma vez por código**
    vinculado (`uFrmConsultaProdutoLojaIntegrada.pas:342-345`); a tela não é aberta por ninguém.

---

## 7. Telas do desktop

### 7.1 `TFrmParametroLojaIntegrada` — "Parâmetros LojaIntegrada"

Aberta por Empresas (botão direito > Integrações > Loja Integrada), recebe a empresa (`uFrmPar:216`). Abas:

- **Dados**: Integração Ativa, Integração Automática, URL de acesso, Chave API, Chave Aplicação; grupo **Preços**
  (Tabela de preço do produto, F8); grupo **Características** (Largura, Altura, Comprimento, F8 — busca de
  característica, rótulo "NÃO ENCONTRADA!!!").
- **Estoques**: grade "Setores de estoque" (Item, Setor, Descrição — digitação Item/Setor/Enter, Enter com setor vazio
  exclui após confirmação, recusa setor repetido e setor de outra filial); "Sincronizar Estoque" (Estoque Real / Atual /
  Customizado); lista "Estoque Customizado" (10 componentes da fórmula).
- **Pedidos**: Tabela de preço, Forma de Pagamento Padrão, Tipo de Recebimento Padrão, Vendedor Padrão (todos com F8);
  caixas Separar Produtos Automaticamente, Atualizar pedido para ENVIADO ao faturar, Integrar Estoque ao sincronizar
  pedidos/orçamentos, Sincronizar Pedidos + combo ORCAMENTOS/PEDIDOS, Sincronizar Orçamentos, Sincronizar Cancelados,
  Integrar Transportadora por Estado/Região, Atualizar Pedido ao processar arquivo CONEMB, … OCORREN, Remover Pedidos da
  Fila (FEED).
- **Vendedores**: "Vinculo dos Vendedores SAX" (Item, Código, Nome, Loja Integrada ID) — vendedor × código do cupom.
- **FTP**: Servidor, Usuário, Senha, Utilizar SSL, Utilizar TLS, URL Imagens.
- Rodapé: **Gravar** (`setLojaIntegrada`: grava a linha, apaga e regrava setores e vendedores, `uFrmPar:848-951`) e
  **Cancelar**. Sem validação de obrigatórios, sem teste de conexão, sem log de alteração.

### 7.2 `TFrmProdutoFilialLojaIntegrada` — "Produto Loja Integrada"

Construtores `CreateProduto`/`CreateGrade`/`CreatePadronizado` (título "Configuração Loja Integrada do Produto/da
Grade/do Padronizado: …"). Campos: **Filial** (combo com as empresas de integração ativa; trocar guarda o que foi
digitado na memória), **Ativo** (`INTEGRAR_LOJAINTEGRADA`), **Cross-Docking > Prazo Adicional** (`PRAZO_ADICIONAL`),
**Códigos** (lista "Código Loja Integrada" com "Informe um Código Loja Integrada:" + Adicionar, Excluir, Apagar Lista;
recusa vazio e repetido). Gravar = `salvarFilial` + `salvarTodos` (ver defeito 20); Cancelar.

### 7.3 `TFrmConsultaProdutoLojaIntegrada` — "Consultar Produtos LojaIntegrada"

Filial (empresas ativas), Produto ou Grade (F8), botão Consultar, grade "Produto/Grade" (ID, Título) e "SKUS" (ID,
Título, Partner ID, EAN) filtrada pelo produto selecionado, "Texto para pesquisa" (Enter filtra por ID/título), botão
Excel (exporta as duas grades em `produtosGradesLojaIntegrada.xlsx` e `skusLojaIntegrada.xlsx`), Fechar. Lê
`/v2/products` (formato AnyMarket). **Nenhum form abre esta tela.**

---

## 8. Situação na API e no SAX Web hoje

| Item | Situação |
|---|---|
| Loja de integrações | `utils/integracoes_catalogo.js:56` — `lojaintegrada`, bloco "Lojas virtuais", `desktop(...)` (só aviso de configuração no desktop) |
| Fila de estoque | `services/estoque/integracoes.js:152-158` já enfileira `ESTOQUE_PRODUTO` (prioridade 7, `ID_OBJETO` = linha de `prod_setor`) com o filtro correto pela integração |
| Proteção de exclusão | `forma_pagamento.js:337`, `tipo_recebimento.js:74`, `compra/setor.js:48`, `services/compras/fornecedor.js:339` |
| Padronizado | `services/vendas/padronizado/consulta.js:172`, `gravacao.js:136/142` (limpa vínculos) |
| Filtros por canal | `impressao_pedido_lote/tabelas.js:47`, `estoque/relatorio_produtos.js:66` |
| Envio/importação | **não existe** (nenhum cliente HTTP, nenhuma importação de pedido); preço/status/nota/rastreio não são enfileirados pela web |

---

## 9. Perguntas em aberto

1. Quem usa a Loja Integrada hoje (bases com `integracao_lojaintegrada.ATIVO = 'S'`)? A engepad e a demo estão vazias.
2. O catálogo é mantido na loja (vínculo manual de códigos, como hoje) ou o SAX deve passar a criar produtos/variações?
3. A situação/rastreio funcionam em produção apesar da falta da chave na URL (algum proxy ou versão antiga da API)?
4. Pedido entra como orçamento ou aprovado? Quais situações da loja devem ser importadas (ex.: `pagamento_em_analise`)?
5. Formas de pagamento da loja (parcelas, PIX, boleto) → tipos de recebimento/parcelas no SAX?
6. Cupom = vendedor continua sendo a regra? E o intermediador por `id_anymarket`/`id_externo`?
7. O endereço do cliente existente pode continuar sendo sobrescrito ou só o endereço de entrega do pedido?
