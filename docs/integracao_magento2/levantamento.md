# Integração Magento 2 — levantamento e proposta (19/11/2026)

Situação: **só levantamento**. Nada foi alterado em código, banco ou desktop; nenhuma loja Magento foi chamada.
Fontes lidas: `newsax` (ramo de trabalho `tarefa/separacao-trava`, sem diferença do `develop` nos arquivos do Magento 2;
último ajuste no desktop em 03/11/2026, chamado 52074 "erro no envio de grade"), `api`, `saxweb3.0`, bancos locais
`engepad_*` e `demo_*` (MySQL 127.0.0.1:3307, só SELECT/SHOW) e a documentação pública do Adobe Commerce.

---

## 1. Resumo

O Magento 2 no desktop é uma integração **REST** (`/rest/V1`, token Bearer) por empresa (filial), escrita a partir da
integração Wapstore (sobraram trechos dela). Ela tem duas metades:

| Sentido | Como roda | O que faz |
|---|---|---|
| SAX → Magento ("dados") | fila `pendencias_integracao` (API `MAGENTO2`), processada pelo botão "Sincronizar dados Magento2" (433.68) da tela Integrações SAX ou pelo serviço do Windows (`ServiceIntegracao`, timer de 6,25 min) | marcas, produtos simples, grades (configuráveis), serviços padronizados (bundle), preço, estoque, fotos, comentário de "faturado" e rastreio |
| Magento → SAX ("pedidos") | consulta direta (`GET /orders` por status), pelo botão "Sincronizar pedidos Magento2" (433.69) ou pelo mesmo serviço do Windows | cria cliente (ou atualiza o endereço), cria orçamento (`EA`) ou pedido aprovado (`AI`) em `cad_orca`/`pro_orca`, com uma parcela |

**Ninguém usa hoje nas bases locais**: `integracao_magento2` está vazia na engepad e no demo, nenhum pedido com
`MAGENTO2 = 'S'`, nenhum código Magento em produtos, grades, grupos, marcas ou fornecedores, nenhuma pendência `MAGENTO2`.
O último chamado (52074, out–nov/2026) indica que há **pelo menos um cliente em produção** — a identificar.

---

## 2. Desktop

### 2.1 Arquivos

| Arquivo (`newsax/Forms And Units/_Shared/integracoes/…`) | Papel |
|---|---|
| `magento2/uIntegracaoMagento2.pas` (5.679 linhas) | toda a integração: HTTP, envio de cada objeto, importação de pedidos |
| `magento2/uParametroIntegracaoMagento2.pas` + `uFrmParametroMagento2.pas/.dfm` | parâmetros por empresa (`integracao_magento2`) — aberto em **Supervisor > Empresas > botão direito > Integrações > Magento 2** (`_Shared/Empresas.pas:493`) |
| `uParametrosIntegracaoMagento2Lojas`, `…SetorEstoque`, `uTabelaPrecoMagento2`, `uVendedoresSaxMagento2` | listas filhas dos parâmetros (lojas/websites, setores de estoque, tabelas de preço × grupo de cliente, vendedores) |
| `uLojaMagento2.pas` + `uFrmConsultaLojaMagento2`/`uFrmCadastroLojaMagento2` | cadastro de lojas (websites) — menu Vendas > Integração Magento 2 > Loja Magento 2 (`u_menuvendas.pas:1603`) |
| `uFrmProdutoFilialMagento2.pas/.dfm` + `uProdutoFilialMagento2`, `uProdutoLojaMagento2`, `uGrade*Magento2`, `uPadronizado*Magento2` | "Integrações > Magento 2" no menu de contexto de Produtos (`_Shared/Produtos.pas:4438`), Grades (`Grades.pas:656`) e Serviços padronizados (`VENDAS/Padronizados.pas:308`): integrar S/N, ativo no painel, visibilidade, prazo adicional (cross-docking), lojas e códigos (SKU) por filial |
| `uFuncoesIntegracoes.pas:2442` `InserePendenciaIntegracaoMagento2` | regra de quem entra na fila |
| `uIntegracaoAutomatica.pas`, `uEnumApiIntegracaoAutomatica.pas` | registro de cada rodada automática (`integracao_automatica`: DADOS/PEDIDOS = INTEGRADO, FALHA_AO_INTEGRAR, NADA_A_INTEGRAR) |
| `_Shared/u_IntegracaoSAXWeb.pas:2006/2911/3790` | tela Integrações SAX: Sincronizar dados (433.68), Excluir pendências (433.70), Sincronizar pedidos (433.69) |
| `ServiceIntegracao/uPrincipal.pas:2307` | serviço automático (`TimerIntegracaoAutomatica`, 375.000 ms) quando `INTEGRACAO_AUTOMATICA = 'S'` em alguma empresa |
| `magento/` (versão 1) | **SOAP v2** (`uWSDLMagento.pas`, 20 mil linhas geradas do WSDL), sessão por login/senha, parâmetros em colunas de `empresas` (`INTEGRACAO_MAGENTO_ATIVA`…); tinha clientes pendentes, carrinho abandonado, e-mail de status. Nada é reaproveitável para o Magento 2 além das regras de negócio. |

### 2.2 Quem gera pendências `MAGENTO2`

| Objeto (prioridade) | Onde nasce no desktop |
|---|---|
| `MARCA_PRODUTO` (1) | `CADPRODMARCAS.pas:156` (só marca "No site") |
| `GRUPO_PRODUTO` (2) / `SUBGRUPO_PRODUTO` (3) | **nenhum lugar** (o envio existe, mas nada enfileira) |
| `PRODUTO` (5) — também enfileira a `GRADE` | `CadProdutos.pas:7300` |
| `PRECO_PRODUTO` (6) | `CadProdutos.pas:7335`, `ReajustePrecos.pas:822/983` (só com `INTEGRAR_PRECO = 'S'`) |
| `FOTO_PRODUTO` (7) | `CadProdutos.pas:7321` |
| `ESTOQUE_PRODUTO` (8) | `FuncoesProdutos.pas:1607` (`AjustEstSetor`, toda mudança de saldo), `CadProdutos.pas:6951/7337`, `u_cadastroGrade.pas:9648` (só com `INTEGRAR_ESTOQUE = 'S'`) |
| `PADRONIZADO` (9) / `FOTO_PADRONIZADO` (10) | `CadPadronizado.pas:2572/2578`, `uPadronizadoUtils.pas:100` |
| `GRADE` (11) | `u_cadastroGrade.pas:1739`, `uFrmProdutoFilialMagento2.pas:736` |
| `NOTA_FISCAL` (13) | `NF.pas:31099`, `FuncoesVendas.pas:6671`, `uFaturamentoUtils.pas:4252` (pedido com `MAGENTO2 = 'S'`); com `ATUALIZA_PEDIDO_ENVIADO_FATURAR` também cria/atualiza o rastreio (código = número da nota) e enfileira `RASTREIO_TRANSPORTADORA` |
| `RASTREIO_TRANSPORTADORA_ENTREGUE` (0 — fora da lista de prioridades) | `uFrmImportacaoArquivoOcorren.pas:202` (arquivo OCORREN, com `ATUALIZAR_PEDIDO_OCORREN`) |
| `STATUS_PEDIDO` (15) — cancelamento | **nenhum lugar** (o envio existe, mas nada enfileira) |
| `XML_NOTA_FISCAL` | **nenhum lugar** (o envio usa endpoint da Wapstore) |

Regra comum: uma pendência por empresa com `integracao_magento2.ATIVO = 'S'` em que o produto/grade/padronizado está
marcado (`*_magento2_filial.INTEGRAR_MAGENTO2 = 'S'`). O processamento (`IntegrarObjeto`) apaga a pendência no
sucesso ("OK") ou grava `RESULTADO`, `DATA_INTEGRACAO`, `ID_USUARIO`; não há contador de tentativas — a pendência com
erro é tentada de novo a cada rodada, para sempre, até alguém excluir (433.70). `Sleep(100)` entre objetos.

### 2.3 O que é enviado (SAX → Magento)

Autenticação: `Authorization: Bearer <integracao_magento2.TOKEN>`; URL base em `integracao_magento2.URL` (já com
`/rest/V1` ou `/rest/<store>/V1`). `USUARIO`/`SENHA` ficam na tabela mas **não são usados** (não pede token de admin).

| Objeto | Endpoint REST | Conteúdo / regra |
|---|---|---|
| Marca | `GET /products/attributes/manufacturer`; `POST`/`PUT /products/attributes/manufacturer/options[/id]` | opção do atributo `manufacturer`; grava `cad_pmar.MAGENTO2_ID` (global, não por empresa) |
| Grupo / subgrupo | `POST /categories` ou `PUT /categories/{id}` | **corpo da Wapstore** (`name`, `priceFactor`, `partnerId`), não o do Magento (`{"category":{…}}`) — provavelmente não funciona; grava `cad_pgru/subgrupos.MAGENTO2_ID` (global) |
| Produto simples | `POST /products` (novo) ou `PUT /products/{sku}` | `sku` = Nº original (fora de grade) ou Nº do fabricante / Nº original + valores da grade (variação); `name` = descrição e-commerce; `attribute_set_id` **fixo 4**; `status` pelo "ativo no painel"; `visibility` (1 na variação de grade, senão a do produto na filial); `weight` × fator de peso; `price` = 1ª tabela de preço sem grupo (promoção sem validade ganha do preço) — enviado se `INTEGRAR_PRECO` ou produto novo (preço zerado = erro); `website_ids` = lojas do produto na filial; `category_links` = grupo/subgrupo; `custom_attributes`: `description` (HTML), `manufacturer`, `category_ids` vazio, `correios_depth`, `correios_width`, `codigo_de_barras` (Nº do fabricante), atributos da variação. **`correios_height` é montado e não é enviado** (defeito). Grava `produto_magento2_ids` (PRODUTO_ID, EMPRESA_ID, MAGENTO2_ID = **sku**) |
| Grade (configurável) | variações como simples (acima) + `POST`/`PUT /products` do pai (`type_id = configurable`, SKU = Nº original da grade ou `GRADE-<código>`); `GET /products/attributes?searchCriteria…` (atributo pelo rótulo ou código = nome da característica); `POST /products/attributes/{code}/options` (cria valor que falta); `GET/POST/PUT /configurable-products/{sku}/options[/all]`; `GET /configurable-products/{sku}/children`; `POST /configurable-products/{sku}/child` | grava `grade_magento2_ids`; atributos precisam existir na loja (lista suspensa, escopo global) |
| Serviço padronizado | `POST`/`PUT /products` com `type_id = bundle` e `bundle_product_options` (itens pelo Nº original) | preço 0 no pai, preço do item no link; grava `padronizado_magento2_ids` |
| Preço | `PUT /products/tier-prices` (tabelas ligadas a um grupo de cliente: `customer_group`, `website_id 0`, `quantity 1`) e `PUT /products/{sku}` com `price` + `special_price`/`special_from_date` (agora)/`special_to_date` (validade) | tabelas em `integracao_magento2_tabela_preco` (`GRUPO_MAGENTO_ID` vazio = preço base). `PUT tier-prices` **substitui** todos os preços por quantidade do SKU |
| Estoque | `GET /stockItems/{sku}` (item_id) + `PUT /products/{sku}/stockItems/{itemId}` com `qty` e **`is_in_stock: true` sempre** | soma dos setores de `integracao_magento2_setor_est` pela fórmula (`SINCRONIZAR_ESTOQUE`); negativo vira 0. API de estoque legada (sem MSI/`source-items`) |
| Fotos | `GET`/`DELETE /products/{sku}/media` (apaga todas) e `POST /products/{sku}/media` em base64 | a 1ª foto vira `image/small_image/thumbnail`; versão por FTP comentada; foto de grade = vazia |
| Nota fiscal | `POST /orders/{increment_id}/comments` com `statusHistory.status = 'faturado'` | usa o **increment_id** onde o Magento espera o `entity_id`; status "faturado" é personalizado da loja |
| Rastreio | `POST /order/{entity_id}/ship` com `tracks` (`carrier_code: custom`, título = transportadora) e `notify: true` | código = rastreio (ou número da nota) |
| Entregue | `POST /orders/{increment_id}/comments` com `status = complete` | mesmo problema de id |
| XML da nota | `PUT /orders/{increment_id}/nfe` (content-type XML) | endpoint da Wapstore, não existe no Magento |
| Cancelamento | `PUT /orders/{increment_id}` com `{order_id, status: canceled}` | não existe no Magento (o certo é `POST /orders/{entity_id}/cancel`); de qualquer forma nada enfileira |

### 2.4 O que é recebido (Magento → SAX)

`sincronizarPedidos` percorre cada `integracao_magento2` ativa:

1. `GET /orders?searchCriteria…status=processing OR aprovado_clearsale` (pedidos) e/ou `status=pending` (orçamentos),
   conforme `SINCRONIZAR_PEDIDOS`/`SINCRONIZAR_ORCAMENTOS`. **Sem paginação, sem filtro de data** (a data "desde" nem é
   usada) — o Magento devolve a 1ª página (padrão do servidor), e pedidos antigos nesses status voltam toda rodada.
2. Para cada pedido (`increment_id`): procura `cad_orca.ID_INTERNA = increment_id` **sem filtrar empresa nem canal**.
   Já existe: se era orçamento `EA` e mudou `updated_at`, vira pedido `AI`; senão "já importado".
3. Cabeçalho: `MAGENTO2 = 'S'`, `MARKETPLACE = 'S'`, indicador de presença 2, filial da integração, `MAGENTO2_ID = entity_id`,
   `SETOR = 1` fixo, frete CIF fixo, frete = `shipping_amount`, outras despesas = `tax_amount`, total = `grand_total`,
   tabela = `TABELA_PRECO_PEDIDO_ID`, intermediador = fornecedor marketplace (`fornecedor_marketplaces_ids`, por
   `store_name` ou `store_id`), vendedor = `vendedores_sax_magento2.MAGENTO2_ID = store_name`, transportadora por
   `cad_forn.MAGENTO2_ID = shipping method` ou por estado (`fornecedor_magento2_estados`, **tabela que não existe na
   engepad**), endereço de entrega do `shipping_assignments`.
4. Cliente: `GET /customers/{customer_id}` (**pedido de visitante, sem customer_id, quebra**), CPF/CNPJ de
   `customer_taxvat` ou do atributo `cpf`; cria o cliente (nome, telefone, 1º endereço da conta, RG 0/ISENTO, sexo pelo
   `gender`) ou atualiza o endereço do cliente existente com o **1º endereço da conta** (não o do pedido).
5. Itens: só `product_type = simple` (o filho do configurável), produto por `produto_magento2_ids.MAGENTO2_ID = sku` e
   empresa; preço, desconto, total (`row_total_incl_tax`), unidade de saída padrão, rateio de frete e outras despesas,
   peso; "separar automaticamente" marca a quantidade separada.
6. Pagamento: **uma parcela** com o total, forma e tipo de recebimento fixos dos parâmetros, vencimento = hoje + dias
   da 1ª parcela. Pagamento real do Magento (`payment`, parcelas, bandeira, NSU) é ignorado.
7. Gravação: `pedido.salvar`, depois apaga e regrava itens e parcelas **fora de transação**; enfileira CorpEM; chama
   `removerPedidoFeed` (sobra da Wapstore, `PUT /orders/feeds/{id}`, erro engolido). **Não avisa o Magento** de que o
   pedido foi importado (status/comentário), nem calcula impostos, nem reserva estoque.
8. Resumo em tela (manual) ou log em arquivo (automático).

Cancelamento no Magento, alteração de pedido, devolução (credit memo) e pagamento: **não tratados**
(`SINCRONIZAR_CANCELADOS` é gravado e nunca lido).

### 2.5 Parâmetros

Tela "Parâmetros Magento2" (nível empresa, tabela própria `integracao_magento2`, não `principal.empresas`):

| Aba | Campo (coluna) | Usado? |
|---|---|---|
| Dados | URL, Usuário, Senha, Token, Integração ativa, Integração automática ativa | Usuário/Senha não |
| Dados | Características Largura/Altura/Comprimento (`CARACTERISTICA_*_ID`), Fator de peso (`FATOR_PESO_PRODUTO`) | altura não chega ao Magento |
| Estoques | Setores (`integracao_magento2_setor_est`), Sincronizar estoque (Real/Atual/Customizado), Fórmula, Integrar estoque | "Atual" cai na fórmula customizada (condição repetida no código) |
| Preços | Tabelas × grupo Magento (`integracao_magento2_tabela_preco`), Integrar preços | — |
| Pedidos | Tabela do pedido, Forma de pagamento, Tipo de recebimento, Separar automaticamente, Atualizar para ENVIADO ao faturar, Integrar estoque ao sincronizar, Sincronizar orçamentos / pedidos / cancelados, Transportadora por estado, Atualizar com CONEMB / OCORREN, Modo (ORCAMENTO/PEDIDO) | não usados: cancelados, integrar estoque ao sincronizar, CONEMB, remover da fila, `TABELA_PRECO_ID`, `TABELA_PRECO_PRODUTO_ID` |
| Vendedores | `vendedores_sax_magento2` (vendedor × nome da loja) | — |
| FTP | servidor, usuário, senha, TLS/SSL, URL das imagens | não (envio por FTP comentado) |
| Lojas | `integracao_magento2_lojas` | não lido pela integração (as lojas vêm do produto) |

Parâmetros do sistema lidos: `ZCAD_PARADEFINICAO_KILO_GRAMA` (peso em gramas → kg), `ZCAD_PARAGRAVAR_FOTO` e
`ZCAD_PARAFOTOS` (onde estão as fotos). Nenhum `ZCAD_EMPR*` específico do Magento 2.

### 2.6 Permissões (desktop)

433 - Integrações SAX: **.68** Sincronizar Dados Magento2, **.69** Sincronizar Pedidos Magento2, **.70** Excluir
Pendências Magento2 (conferido em `Resources/Permissoes/PERMISSOES.xml`). Parâmetros: acesso ao cadastro de empresas.
"Integrações > Magento 2" nos cadastros de produto/grade/padronizado aparece só com a integração ativa.

---

## 3. Banco (engepad e demo, MySQL local)

Todas as tabelas existem nas duas bases, **todas vazias**. Estrutura:

| Banco | Tabela | Chaves | Observação |
|---|---|---|---|
| principal | `integracao_magento2` | PK `ID` | sem índice/unicidade em `EMPRESA_ID` (pode haver duas linhas por empresa); `TOKEN`, `SENHA`, `SENHA_SERVIDOR_FTP` em texto puro; enum `SINCRONIZAR_ESTOQUE` padrão `ESTOQUE_ATUAL` |
| principal | `integracao_magento2_lojas` | PK | sem FK nem índice |
| principal | `integracao_magento2_setor_est` | FK setor e integração `ON DELETE CASCADE` | índice chamado `UNQ_` mas **não é único** |
| principal | `integracao_magento2_tabela_preco` | FK tabela e integração `CASCADE` | `GRUPO_MAGENTO_ID varchar` padrão `'0'` (o código trata vazio como "sem grupo": '0' vira grupo 0 = NOT LOGGED IN) |
| principal | `loja_magento2` | PK | `LOJA_MAGENTO2_ID` = website_id, sem unicidade |
| principal | `vendedores_sax_magento2` | PK | sem FK, sem índice em `MAGENTO2_ID` |
| publico | `produto_magento2_ids`, `grade_magento2_ids` | PK | **sem índice** em `PRODUTO_ID`/`GRADE_ID`/`MAGENTO2_ID`, sem unicidade (produto, empresa) — consulta de pedido faz busca por SKU sem índice |
| principal | `padronizado_magento2_ids` | PK | idem; `MAGENTO2_ID varchar(20)` (SKU longo é cortado) |
| publico | `produto_magento2_filial`, `grade_magento2_filial`; principal `padronizado_magento2_filial` | PK | sem unicidade (produto/grade, empresa); `VISIBILIDADE enum('1','4')` |
| principal | `produto_magento2_lojas`, `grade_magento2_lojas`, `padronizado_magento2_lojas` | FKs `CASCADE` | estão no **principal** enquanto `*_filial`/`*_ids` de produto e grade estão no **publico** |
| principal | `cad_orca.MAGENTO2` (S/N), `cad_orca.MAGENTO2_ID` (entity_id), `ID_INTERNA` (increment_id), `DATA_ATUALIZACAO_INTEGRACAO` | índice em `ID_INTERNA` (não único) | `ID_INTERNA` é usado por outros canais: 2.799 de 2.859 pedidos da engepad têm valor, 7 repetidos, 65 com 10 caracteres começando com "100" — formato de increment_id do Magento → **colisão real** com a busca sem filtro |
| publico | `cad_pmar`, `cad_pgru`, `subgrupos`, `grades` `.MAGENTO2_ID` (int), `cad_forn.MAGENTO2_ID` (varchar 50) | — | código global (uma loja só); `fornecedor_magento2_estados` não existe na engepad |
| principal | `pendencias_integracao` | única (OBJETO, ID_OBJETO, EMPRESA_ID, VALOR, tabela_preco_id, API) | enums já têm `MAGENTO2` e todos os objetos usados |
| principal | `integracao_automatica` | — | enum `API` já tem `MAGENTO2` |

Órfãos: nenhum (tabelas vazias). Bancos locais com a tabela: só engepad e demo.

---

## 4. SAX Web e API hoje

| Item | Situação |
|---|---|
| Loja de integrações | `utils/integracoes_catalogo.js:58` — `magento2`, bloco "Lojas virtuais", `web: 'a_refatorar'`, flag `integracao_magento2.ATIVO = 'S'`; o botão só avisa "configurada no desktop". Permissões 1013 (Loja) e 1014 (parâmetros das integrações). Refeitas até hoje: Conciliadora, XKEYchat, ProJuris |
| Pendências | estoque (`services/estoque/integracoes.js:129`, `ESTOQUE_PRODUTO` prioridade 8, igual ao desktop), serviços padronizados (`services/vendas/padronizado/integracoes.js:53`, `PADRONIZADO`/`FOTO_PADRONIZADO` 9/10), marcas/grupos/categorias (`services/geral/cadastro_integracoes.js:44/64`, só `MARCA_PRODUTO` para o Magento 2) |
| Faltam na web | produto (cadastro web e Alteração dinâmica não enfileiram `PRODUTO`/`FOTO_PRODUTO` para `MAGENTO2` — `produto_alteracao/integracoes.js` só tem o Magento 1), grade, preço (`services/precos/extensoes.js` vazio), nota fiscal/rastreio |
| Tela de pendências | `controllers/geral/pendencias_integracao.js` lista todas as APIs; reprocessar/excluir só ProJuris e módulos (`utils/modulos_pendencias.js`) |
| Referências de cadastros | `forma_pagamento.js:338`, `tipo_recebimento.js:75`, `setor.js:48` já protegem a exclusão de registros usados pela `integracao_magento2`; `padronizado/gravacao.js:137/143` limpa os vínculos do padronizado |
| Envio/recebimento | **não existe nada** (nenhum cliente HTTP do Magento, nenhuma importação de pedido) |
| Front | nenhuma tela; "Integrações > Magento 2" no cadastro de produto/grade/padronizado não existe na web |

Arquitetura já usada pelas integrações refeitas (molde a seguir):

- **Cliente HTTP** próprio com trava de servidor: chamadas fora de `localhost` só com `<NOME>_LIBERADO=S`
  (`services/financeiro/projuris/cliente_http.js:51`, `services/integracao/xkeychat.js:50`);
- **Rotinas agendadas** com `node-cron`, ligadas só com `<NOME>_AGENDADO=S` e nunca com `SAX_SEM_CRON`
  (`services/financeiro/projuris/cron.js`), uma execução por vez, `bancoEmpresa.paraCadaEmpresa`;
- **Fila** em `pendencias_integracao` no mesmo formato do desktop (os dois enxergam), tentativas limitadas
  (ProJuris: 5 automáticas), envio pelo **estado atual** do registro;
- **Simulador** no demo (`demo/projuris_simulado.js`, `xkeychat_simulado.js`, `conciliadora_simulada.js`);
- Segredos cifrados (`services/marketplace/mercado_livre/cripto.js`, `MARKETPLACE_CHAVE_CRIPTOGRAFIA`);
- Pedido externo gravado pela peça interna da gravação única (`controllers/vendas/pedido_venda_gravacao.js`
  `module.exports.interno`, usada pelo iFood em `saxweb-modulos/food/api/services/pedido.js`).

Serviços únicos que a integração deve usar: pedido (`pedido_venda_gravacao.interno` — transação, totais, parcelas,
auditoria, `log_status`), impostos (`services/fiscal/tributacao` via `calcularImpostos`), preços (`services/precos`,
leitura de `prod_tabprecos`; gancho `extensoes.aoGravarPreco` para enfileirar), estoque (`services/estoque/movimento.js`
`quantidadeNoSetor` + fórmula de estoque real de `services/compras/setor.js`; gancho de aviso já existe), clientes
(gravação da tela de clientes, com a busca por documento sem diferenciar formatação).

---

## 5. Documentação do Magento 2 conferida

- REST `/rest/<store_code>/V1/…`, `searchCriteria[filter_groups][i][filters][j][field|value|condition_type]`,
  `searchCriteria[pageSize]`/`[currentPage]`.
- Token de integração como Bearer: **desde a 2.4.4 vem desligado** (token sem validade); volta com
  `bin/magento config:set oauth/consumer/enable_integration_as_bearer 1` (Stores > Configuration > Services > OAuth >
  Consumer Settings). Alternativas: OAuth 1.0a com as 4 chaves da integração, ou token de admin (`POST
  /V1/integration/admin/token`, expira em horas). No Adobe Commerce as a Cloud Service (SaaS) os tokens tradicionais não
  existem (IMS). Fontes: [autenticação por token](https://developer.adobe.com/commerce/webapi/get-started/authentication/gs-authentication-token),
  [notas da 2.4.4](https://experienceleague.adobe.com/en/docs/commerce-operations/release/notes/adobe-commerce/2-4-4),
  [OAuth](https://developer.adobe.com/commerce/webapi/get-started/authentication/gs-authentication-oauth/).
- Pedidos: `GET /V1/orders` (filtro por `updated_at`, `status`, `store_id`), `POST /V1/orders/{entity_id}/comments`,
  `POST /V1/orders/{entity_id}/cancel`, `POST /V1/order/{entity_id}/invoice`, `POST /V1/order/{entity_id}/ship`
  (a conferir no `webapi.xml` da versão do cliente; ver [Sales](https://dshevtsov.github.io/devdocs/2.2/guides/v2.2/mrg/ce/Sales.html)).
- Preços em lote: `POST /V1/products/base-prices`, `/special-price`, `/tier-prices` (POST acrescenta; PUT substitui).
- Estoque: com MSI (2.3+), `POST /V1/inventory/source-items` por fonte; `stockItems` é a API legada (fonte padrão).
- Envio em massa assíncrono: `/async/bulk/V1/products` (fila RabbitMQ/cron da loja).

---

## 6. Defeitos e riscos do desktop a **não** copiar

1. Pedido sem paginação nem filtro de data: perde pedidos além da 1ª página e reprocessa os antigos a cada rodada.
2. "Já importado" por `ID_INTERNA` sem empresa nem canal — colide com outros canais (formato igual em 65 pedidos da engepad).
3. Gravação do pedido fora de transação (cabeçalho, itens e parcelas separados); erro no meio deixa pedido pela metade.
4. Pedido sem impostos calculados, setor fixo 1, frete CIF fixo, uma parcela fixa, pagamento do Magento ignorado.
5. Cliente atualizado com o 1º endereço da conta (não o do pedido); pedido de visitante quebra; e-mail não importado.
6. Nada volta ao Magento após importar; cancelamento e XML usam endpoints que não existem; comentários usam
   `increment_id` no lugar de `entity_id`; cancelamento/grupo/subgrupo nunca são enfileirados; corpo de categoria da Wapstore.
7. Estoque: `is_in_stock` sempre verdadeiro; "Estoque atual" cai na fórmula customizada; sem MSI.
8. `correios_height` não enviado; `attribute_set_id` fixo 4; códigos de atributos da loja fixos (`correios_*`,
   `codigo_de_barras`).
9. Preço: produto envia a promoção como preço; preço envia `special_price` com `special_from_date = agora` a cada envio;
   `PUT tier-prices` apaga outros preços por quantidade.
10. Fotos: apaga todas e reenvia todas em base64 a cada alteração.
11. Pendência com erro tentada para sempre; sem log de chamadas; mensagens copiadas ("WAPSTORE").
12. Token, senha e senha de FTP em texto puro; códigos de marca/grupo/subgrupo/transportadora globais (uma loja só).
13. SKU do item do bundle pelo Nº original, diferente do SKU da variação de grade (Nº do fabricante).
14. Tabela `fornecedor_magento2_estados` ausente na base de teste (a opção quebraria).
15. Parâmetros gravados que nada lê (lista na seção 2.5).

---

## 7. Proposta de decisões (recomendada em **negrito**)

1. **Arquitetura**: módulo `services/integracao/magento2/` na API (cliente HTTP, envio por objeto, importação de pedidos,
   fila, cron), no molde do ProJuris/XKEYchat — **sim** (alternativa: módulo privado; não recomendado, é integração comum).
2. **Convivência com o desktop**: a API passa a processar a fila `MAGENTO2` e a importar pedidos; o desktop deixa de
   fazê-lo na empresa migrada. **Trava por empresa** (`integracao_magento2.PROCESSADO_POR = 'WEB'`, coluna nova) que o
   serviço do Windows respeita (ajuste mínimo no desktop) — evita importar o mesmo pedido duas vezes.
3. **Autenticação**: **token de integração (Bearer) com a opção da 2.4.4 ligada, e OAuth 1.0a (4 chaves) como
   alternativa** para lojas que não liguem a opção; token de admin não (expira). Segredos **cifrados** na base.
4. **Rotina automática × manual**: **automática** (fila a cada 1 min, pedidos a cada 5 min, conferência noturna de
   estoque/preço), com `MAGENTO2_AGENDADO=S` e `MAGENTO2_LIBERADO=S`; botões manuais "Enviar agora" e "Buscar pedidos agora".
5. **Ordem dos fluxos**: **(a) importar pedidos → (b) estoque → (c) preço → (d) status de volta (faturado/rastreio/
   cancelado) → (e) catálogo (produto, grade, fotos, marca, categorias) → (f) padronizado (bundle)**. Pedido primeiro
   porque é o que dá dinheiro e é onde o desktop mais erra; catálogo por último porque costuma ser mantido na loja.
6. **Importação incremental**: `updated_at >= última leitura − margem`, paginado, por `store_id`/website da empresa;
   vínculo **pela tabela própria** (`pedido_magento2`: empresa, entity_id, increment_id, código do pedido SAX, status,
   updated_at) com unicidade (empresa, entity_id) — nunca por `ID_INTERNA`.
7. **Pedido**: gravado pela **gravação única** (`interno`): impostos pelo serviço fiscal, setor/transação/vendedor/
   transportadora pelos parâmetros com de-para, parcelas pelo pagamento do Magento (método → tipo de recebimento),
   endereço de entrega do pedido; status do pedido SAX = parâmetro (orçamento ou aprovado).
8. **Cliente**: por CPF/CNPJ (`taxvat` ou atributo configurável); **não sobrescrever** o cadastro existente — só
   preencher vazios e usar o endereço do pedido como entrega; visitante aceito.
9. **Volta ao Magento**: ao importar, comentário "importado no SAX nº X"; ao faturar, **invoice** (opcional) ou
   comentário + status configurável; rastreio por `ship` com `entity_id`; cancelamento no SAX → `POST /orders/{id}/cancel`;
   pedido cancelado no Magento → aviso (notificação) e cancelamento no SAX só se não faturado.
10. **Estoque**: soma dos setores da integração pela fórmula de estoque real, `is_in_stock` pelo saldo; **MSI
    (`source-items`) quando a loja tiver, `stockItems` senão** (parâmetro "fonte" por empresa).
11. **Preço**: preço da tabela base pelo serviço de preços; promoção como `special_price` com as datas reais; grupos
    de cliente por `tier-prices` com **POST** (não substituir); envio em lote (`base-prices`).
12. **Catálogo**: conjunto de atributos e códigos dos atributos (dimensões, código de barras, marca) **configuráveis**
    nos parâmetros; altura corrigida; fotos só as alteradas (hash); IDs de marca/categoria por empresa (tabela de vínculo).
13. **Configuração**: tela própria na **Loja de integrações** (`web: 'refeita'`) com abas Conexão (URL, autenticação,
    testar conexão), Pedidos, Estoque, Preços, Catálogo, De-para (lojas/websites, vendedores, transportadoras, métodos de
    pagamento), e "Integrações > Magento 2" no cadastro de produto/grade/padronizado na web.
14. **Permissões**: reaproveitar **433.68/.69/.70** (dados/pedidos/excluir) e **1014** (parâmetros das integrações);
    código novo só se faltar função (ex.: "Reprocessar pedido") — reservar em `saxweb-ia/registro/permissoes.md`.
15. **Pendências e log**: a tela de Pendências de integração passa a reprocessar/excluir `MAGENTO2` (433.68/.70);
    **log de chamadas** novo (`${DB_PREFIX}_xlog`, método, rota, status, duração, resumo) com retenção; tentativas
    limitadas (5) e notificação ao responsável quando esgotar; painel "Pedidos do Magento" (importados, com erro, ignorados).
16. **Testes**: **simulador `demo/magento2_simulado.js`** (REST com orders, customers, products, stockItems,
    configurable-products, tier-prices, comments/ship/cancel/invoice, paginação e erros 401/404/429/500), testes jest por
    conversão e um dourado no demo; nunca chamar loja real em teste.
17. **Revisão do banco** (script em `api/scripts_banco/`): índices em `*_magento2_ids` (produto/grade + empresa, SKU),
    unicidade (produto, empresa) em `*_filial` e `*_ids`, unicidade em `integracao_magento2.EMPRESA_ID`, colunas novas
    (autenticação, trava WEB, última leitura de pedidos, status de volta), tabela `pedido_magento2` e log. Sem FK nos
    campos que o desktop grava com 0.
18. **Desktop**: só o indispensável — respeitar a trava WEB no serviço do Windows e na tela Integrações SAX; nada de
    corrigir os defeitos lá.
19. **Wiki**: post "SAX Web: integração Magento 2" (configuração, de-para, pendências), prints no demo com o simulador.

---

## 8. Etapas e estimativa relativa (P = pequena, M = média, G = grande)

| # | Etapa | Tamanho |
|---|---|---|
| 0 | Confirmar clientes, versão do Magento, autenticação e módulos da loja (MSI, CPF, status personalizados) | P |
| 1 | Revisão do banco + script + cliente HTTP (travas, autenticação, log) + simulador + tela de parâmetros (Conexão, Pedidos, De-para) na Loja | M |
| 2 | Importação de pedidos (incremental, cliente, gravação única, impostos, parcelas, comentário de volta) + painel de pedidos | G |
| 3 | Fila na API (processar/reprocessar/excluir `MAGENTO2`, tentativas, notificação) + estoque (MSI/legado) + trava no desktop | M |
| 4 | Preço (base, promoção, grupos) + gancho em `services/precos/extensoes.js` | M |
| 5 | Status de volta: faturado/invoice, rastreio, entregue, cancelamento nos dois sentidos | M |
| 6 | Catálogo: produto simples, grade configurável, fotos, marca/categorias, "Integrações > Magento 2" no cadastro web | G |
| 7 | Padronizado (bundle), wiki, testes de tela, artefato | M |

---

## 9. Perguntas em aberto

1. Quais clientes usam o Magento 2 hoje (o chamado 52074 é de quem?) e em que base está a configuração? Algum ainda no Magento 1?
2. Versão do Magento/Adobe Commerce de cada um (2.4.4+? Cloud Service?), se a opção "token como Bearer" está ligada e se
   aceitam OAuth 1.0a.
3. A loja usa MSI (várias fontes) ou estoque padrão? Uma loja (website) por empresa ou várias?
4. Onde o CPF/CNPJ fica na loja (`taxvat`, atributo `cpf`, módulo de terceiros) e quais status personalizados existem
   (`aprovado_clearsale`, `faturado`)?
5. O catálogo é mantido no SAX ou na loja? (define se a etapa 6 é necessária)
6. Pedido importado entra como orçamento ou aprovado? Quem fatura, e o Magento deve receber invoice ou só status?
7. Formas de pagamento da loja (gateway, parcelas, PIX) e como devem virar parcelas/tipos de recebimento no SAX.
8. Frete: o método de envio da loja corresponde a transportadoras do SAX? Usam a regra por estado?
9. Pode-se mexer no desktop (trava WEB) ou a migração por empresa é "desliga lá, liga aqui" manual?
10. Base de teste com dados reais do cliente (cópia) para conferir o de-para antes do piloto?
