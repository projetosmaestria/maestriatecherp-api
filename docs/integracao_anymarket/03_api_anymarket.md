# API ANYMARKET (API Backoffice / Hub): levantamento para a migração da integração do ERP

Levantamento de 20/12/2026, feito na documentação pública atual (portal Docusaurus em https://developers.anymarket.com.br e contratos OpenAPI publicados em https://developers.anymarket.com.br/specs).

**Fontes principais**
- Portal: https://developers.anymarket.com.br/
- Referência interativa: https://developers.anymarket.com.br/reference/backoffice
- **Spec API (OpenAPI público, sem token, sempre atualizado)**: https://developers.anymarket.com.br/more/spec_api
  - Índice: https://developers.anymarket.com.br/specs/index.json
  - v2: https://developers.anymarket.com.br/specs/backoffice.pt-BR.json (161 operações)
  - v3: https://developers.anymarket.com.br/specs/backoffice-v3.pt-BR.json (162 operações)
  - Uma operação já resolvida (sem `$ref`): `https://developers.anymarket.com.br/specs/backoffice/pt-BR/operations/<operationId>.json`. A lista com os `href` está em `/specs/backoffice/pt-BR/operations.json`.
- Não abriram: https://api.anymarket.com.br/v2/swagger (o portal substituiu essa página). Pelo WebFetch, as páginas `/integration_guides/flow/feed` e `/knowing_anymarket/intro/main_intro` vieram sem conteúdo (são páginas montadas no navegador). Por isso baixei as páginas do `sitemap.xml` com curl, e o HTML delas vem renderizado no servidor.
- Não usei o Apiary nem a coleção do Postman: o portal e o Spec API são a fonte oficial atual.

---

## 1. Ambientes, autenticação e limites

### URLs base
| Ambiente | v2 (gumgaToken) | v3 (OAuth2) | Tela da conta |
|---|---|---|---|
| Produção | `https://api.anymarket.com.br/v2` | `https://api.anymarket.com.br/v3` | — |
| Sandbox | `https://sandbox-api.anymarket.com.br/v2` | `https://sandbox-api.anymarket.com.br/v3` | `https://sandbox.anymarket.com.br` |

Fontes: https://developers.anymarket.com.br/knowing_anymarket/first_steps/sandbox · https://developers.anymarket.com.br/integration_guides/auth/authentication

Os tokens de sandbox e de produção são separados: um não funciona no outro ambiente (o servidor responde 401).

### Autenticação
**v2 (modelo antigo, ainda documentado e em vigor)**
- Header `gumgaToken: <token da conta do seller>`. O token é fixo, não expira e é fornecido pelo time de API ou pelo Gerente de Projeto da ANYMARKET.
- Header `platform: <NOME DO ERP/PLATAFORMA>` em toda chamada. Ele identifica o backoffice que faz as requisições e é obrigatório.
- Fonte: https://developers.anymarket.com.br/knowing_anymarket/first_steps/sandbox

**v3 (modelo novo: OAuth2 client credentials)**
- `POST https://api.anymarket.com.br/v3/oauth2/token` (sandbox: `https://sandbox-api.anymarket.com.br/v3/oauth2/token`), com corpo JSON:
  ```json
  { "grant_type": "client_credentials", "scope": "anymarket-api",
    "client_id": "...", "client_secret": "..." }
  ```
  Resposta: `{ "token_type": "bearer", "access_token": "...", "expires_in": 7200 }`, ou seja, 2 horas. Renove o token antes de expirar.
- Headers: `Authorization: Bearer <access_token>`, `platform: <ERP>` e `Content-Type: application/json`.
- O `client_id` e o `client_secret` (um par para o sandbox e outro para a produção) também são pedidos ao Gerente de Projeto.
- A descrição do spec v3 diz: "Os mesmos endpoints da v2 funcionam nesta versão; a única diferença é a autenticação". Comparei os dois specs, e a v3 só acrescenta `POST /oauth2/token`. Todos os caminhos e payloads são iguais.
- A página de autenticação chama o header fixo de "modelo antigo". Não encontrei data de desligamento do `gumgaToken`: confirme com a ANYMARKET.
- Fontes: https://developers.anymarket.com.br/integration_guides/auth/authentication e o `info.description` de `/specs/backoffice-v3.pt-BR.json`.
- Não existe "appId" na API Backoffice. A identificação do parceiro é o header `platform`. O "oi" (Organization Instance) identifica a conta do seller e chega nas notificações (`content.oi`).

### Limites e regras gerais
- Excesso de chamadas responde **429**. Os headers de controle são `ratelimit-limit`, `ratelimit-remaining` (no minuto corrente) e `ratelimit-reset` (segundos até o limite renovar). O limite varia por endpoint, e a página não mostra os números: o texto termina em "Você tem um limite de:" com a tabela vazia.
- A API Marketplace, que é outro produto, fala em "10 requisições por segundo por token". Não vale para o Backoffice.
- Paginação: `offset` (começa em 0), `limit` (padrão 20, máximo 100) e `sort`/`sortDirection`. A resposta vem como `{ links:[{rel:"prev"|"next",href}], content:[...], page:{size,totalElements,totalPages,number} }`.
- Datas sempre com fuso, no formato `2018-03-08T10:00:00-03:00`. Regras de data do pedido: `invoice.date` ≥ `createdAt` e > `paymentDate`; `tracking.date` ≥ `invoice.date`; `deliveredDate` ≥ data de envio.
- SKU (`partnerId`) só aceita letras, números, `-`, `_` e `.`.
- Fontes: https://developers.anymarket.com.br/knowing_anymarket/first_steps/rules_api · https://developers.anymarket.com.br/more/faq · https://developers.anymarket.com.br/marketplace/introducao

---

## 2. Pedidos

### 2.1 Feed de pedidos (consulta periódica)
Fonte: https://developers.anymarket.com.br/integration_guides/notifications/feed e o spec (`get-orders-feeds`, `put-orders-feeds-id`, `put-orders-feeds-batch`).

| Ação | Endpoint |
|---|---|
| Listar o que não foi lido | `GET /v2/orders/feeds?limit=N` (máximo 100; sem `limit`, devolve 100 itens em ordem aleatória) |
| Marcar como lido | `PUT /v2/orders/feeds/{id}` com corpo `{ "token": "<token do feed>" }`. Opcional: `?status=<status lido>` marca como lido só aquele status |
| Marcar em lote | `PUT /v2/orders/feeds/batch` com corpo `[ { "id", "token", "status"?, "type"? } ]` |

- Cada item vem como `{ "id": 123456, "token": "uuid" }`, e o `id` é o ID do pedido na ANYMARKET. O item não traz `fulfillment`.
- Fluxo: listar → `GET /v2/orders/{id}` → processar de forma idempotente pelo `id` → confirmar com PUT. Item sem confirmação volta nas próximas consultas.
- O feed só traz os status que o seller configurou na regra de notificação.
- O mesmo pedido pode voltar várias vezes. Isso acontece quando o marketplace muda dados sem mudar o status, quando alguém usa "Sincronizar com ERP" na tela, ou em instabilidades.
- Retenção: o item lido fica 30 dias a partir da leitura; o não lido, 30 dias a partir da criação ou da última alteração.
- Outros feeds no mesmo formato: `/v2/transmissions/feeds` (anúncios, id = SKU), `/v2/transmissions-price/feeds` (preço de anúncios) e `/v2/reservations/feeds` (reservas de estoque).

### 2.2 Webhook (callbacks)
Fonte: https://developers.anymarket.com.br/integration_guides/notifications/webhook e o spec (`post-callbacks-rules`).

- **Cadastro por API: `/v2/callbacks/rules`** (GET, POST, GET/PUT/DELETE `/{id}`). **Os endpoints antigos `/v2/callbacks` (POST/GET/PUT/DELETE) estão DEPRECIADOS** e "serão descontinuados".
- Corpo da regra (`CallbackRuleResource`):
  - `name`
  - `notificationEngine`: `PUSH` (envia à URL) ou `FEED`
  - `urlNotification`: até 255 caracteres, começa com `http://` ou `https://`
  - `notifications[]`: `{ notificationType, eventTypes[], fulfillment:boolean }`
  - `authentication`: `{ type: NONE|HEADER|QUERY_PARAM, name, token }`
  - `origin`: `AUTOMATIC` ou `MANUAL`. É só leitura: regras de módulos da ANYMARKET, Intelipost e Koncili são automáticas.
  - A regra pode ter uma opção que acrescenta o `gumgaToken` da conta como parâmetro na URL.
- O que chega na URL (POST): `{ "type": "ORDER", "event": "PAID_WAITING_SHIP", "content": { "id": "10", "oi": "9999.", "metadata": "" } }`. A notificação diz **o que** mudou; o estado atual vem de `GET /orders/{id}`.
- Tipos e eventos:

| type | event | Vai para o feed se o envio falhar? |
|---|---|---|
| `ORDER` | o status (`PENDING`, `PAID_WAITING_SHIP`, `INVOICED`, `PAID_WAITING_DELIVERY`, `CONCLUDED`, `CANCELED`, `DELIVERY_ISSUE`, `NOT_DELIVERED`, `ERROR`) | sim |
| `PRODUCT` | `CREATE`, `UPDATE`, `DELETE` | não |
| `TRANSMISSION` | `CREATE`, `UPDATE`, `DELETE` | sim |
| `QUESTION` | `CREATE`, `UPDATE`, `DELETE` | não |
| `STOCK_RESERVATION` | `CREATE`, `DELETE` | sim |
| `INBOUND_NFE` (na regra: `INVOICE`) | `CREATE`, `UPDATE`, `DELETE` | não |
| `FISCAL_DOCUMENTS` | `CREATE`, `UPDATE` | não |
| `CANCELLATION_RISK_ALERT` | `TRACK_DELAY` e outros | não |
| `ORDER_RETURN` | `CREATE`, `TRACKING`, `CONFERENCE` | não |
| `MONITORING` | `CREATE` | não |

- Entrega: 2xx é considerado sucesso. 400, 401, 403, 404 e 405 são falha definitiva. 5xx, 429 e timeout são tentados de novo até 7 vezes (esperas de 10 s, 15 s, 90 s, 120 s, 150 s e 150 s). Host inexistente faz a URL ser bloqueada.
- A primeira tentativa espera até **1,5 s** pela resposta; as seguintes, até 5 s. Por isso, responda logo e processe depois.
- Para não repetir notificações, a ANYMARKET deduplica por 10 minutos (não vale para `TRANSMISSION`), mas a mesma notificação ainda pode chegar mais de uma vez e fora de ordem. Use `type + content.id` como chave e ignore estado mais antigo que o já registrado.

### 2.3 Consulta: `GET /v2/orders` e `GET /v2/orders/{id}`
Filtros (`get-orders`):
- `createdAfter` e `createdBefore`: janela máxima de **120 dias**. Sem esses filtros, a consulta traz só os últimos 120 dias.
- `updatedAfter` e `updatedBefore`: janela máxima de **7 dias**.
- `status`: `PENDING`, `DELIVERY_ISSUE`, `PAID_WAITING_SHIP`, `INVOICED`, `PAID_WAITING_DELIVERY`, `CONCLUDED`, `CANCELED`.
- `marketplace`: enum, por exemplo `MERCADO_LIVRE`, `SHOPEE`, `MAGAZINE_LUIZA`, `AMAZON_GLOBAL_API`, `B2W_NEW_API`, `TIKTOK_SHOP`, `TEMU`, `SHEIN`, `ECOMMERCE`.
- `marketplaceId`, `partnerId`, `shippingId` (Mercado Livre).
- Paginação: `offset`, `limit`, `sort`, `sortDirection`.
- Acima de 30 mil registros sem filtro, `totalElements` é aproximado.

Campos principais do pedido (`get-orders-id`):
- Identificação: `id` (ANYMARKET), `accountName`, `marketPlace` (enum), `marketPlaceId` (ID interno no canal), `marketPlaceNumber` (número público), `partnerId` (código no ERP; depois de gravado não muda), `subChannel`, `idAccount`, `orderTypeName`.
- Situação: `status` (`PENDING`, `PAID_WAITING_SHIP`, `INVOICED`, `PAID_WAITING_DELIVERY`, `CONCLUDED`, `CANCELED`), `marketPlaceStatus`, `marketPlaceStatusComplement`, `transmissionStatus` (`OK`/`ERROR`), `transmissionMessage`, `deliveryStatus` (enum longo), `marketPlaceShipmentStatus`.
- Datas: `createdAt`, `paymentDate`, `cancelDate`, `lastUpdate`.
- Valores: `discount`, `freight`, `sellerFreight` (custo do frete para o lojista), `interestValue`, `gross` (sem frete), `total` (com frete), `discountMetadata[]` (`COUPON` ou `FREE_ITEM`, com a parte do seller e a do marketplace), `metadata.discountSummarized`.
- Fiscal e intermediador: `documentIntermediator` (CNPJ), `intermediateRegistrationId`, `documentPaymentInstitution`.
- `buyer`: `name`, `email`, `document`, `documentType` (`CPF`/`CNPJ`/`DNI`/`OTHER`), `documentNumberNormalized`, `phone`, `cellPhone`, `companyStateTaxId`, `dateOfBirth`, `marketPlaceId`.
- Endereços:
  - `shipping`: `street`, `number`, `comment`, `neighborhood`, `city`, `state`, `zipCode`, `country`, `receiverName`, `reference`, `promisedShippingTime`, `promisedDispatchTime`, além dos campos `*Normalized`.
  - `billingAddress`: os mesmos campos mais `shipmentUserName`, `shipmentUserDocument` e `shipmentUserDocumentType`.
  - `anymarketAddress`: endereço normalizado.
- `payments[]`: `method`, `paymentMethodNormalized`, `paymentDetailNormalized`, `value`, `installments`, `status`, `marketplaceId`, `gatewayFee`, `marketplaceFee`, `documentPaymentInstitution`, `cardOperator`, `orderAuthorizationCardCode`.
- `items[]`:
  - Produto e SKU: `product{id,title}`, `sku{id,title,partnerId,ean,externalId}`.
  - Quantidade e valores: `amount`, `unit`, `gross`, `discount`, `total`, `discountItemMetadata[]`.
  - Identificação: `orderItemId`, `idInMarketPlace`, `marketPlaceId`.
  - Anúncio e envio: `listingType` (Mercado Livre), `officialStoreId`, `freeShipping`, `shippings[]`.
  - Estoque: `stocks[]{stockLocalId, amount, stockName}`, que diz de qual local de estoque saiu.
  - Outros: `customization`, `cancellationItemMetadata[]`.
- Logística:
  - `fulfillment` (boolean) e `metadata.logistic_type` (tipo logístico do Mercado Livre).
  - `shippingOptionId`, `shippingId`, `pickup{...}` (retirada na loja).
  - `tracking{number, carrier, carrierDocument, url, date, shippedDate, estimateDate, deliveredDate, bufferingDate}`.
  - `hasPackages` e `packages[]`.
- `metadata`: `needInvoiceXML`, `number-of-packages`, `cdZipCode`, `B2WshippingType`, `printTag`, `mshops`, `canceldetail_*`.
- `invoice{...}` (o mesmo objeto do faturamento) e `quoteReconciliation{quoteId,price}`.

### 2.4 Mudança de status: `PUT /v2/orders/{id}`
O corpo depende do status desejado. O spec descreve cada variação (oneOf):
- **Pago**: `{ "status":"PAID_WAITING_SHIP" }`.
- **Faturado**: `{ "status":"INVOICED", "invoice": { "number", "series", "accessKey", "date", "cfop", "companyStateTaxId", "linkNfe", "invoiceLink", "extraDescription", "fiscalMetadata":{ "operationType", "emissionType", "authorizationProtocol" } }, "metadata": { "number-of-packages", "cdZipCode" } }`.
  - O `cfop` é obrigatório no Mercado Envios Coleta.
  - O `companyStateTaxId` é obrigatório quando o comprador tem CNPJ, em alguns fluxos.
- **Enviado**: `{ "status":"PAID_WAITING_DELIVERY", "tracking": { "number", "carrier", "carrierDocument", "url", "estimateDate", "shippedDate" }, "deliveryStatus"? }`. O `deliveryStatus` são eventos do ME1 do Mercado Livre.
- **Concluído**: `{ "status":"CONCLUDED", "tracking": { "deliveredDate" } }`.
- **Cancelado**: `{ "status":"CANCELED", "cancelDetails", "cancellationCode" }`. O `cancellationCode` vale para o Mercado Livre, por exemplo `OUT_OF_STOCK`.
- **Novo: cancelamento parcial de itens**: `{ "status": <status atual>, "items":[ { "orderItemId" | "sku":{"partnerId"}, "partialCancellation":{ "quantity", "reason", "eventId" } } ] }`.
  - Vale só para pedido sem pacotes, que não seja fulfillment, em `PENDING` ou `PAID`.
  - É tudo ou nada: se algum item for recusado, nenhum é cancelado (400).
  - O `eventId` torna a chamada idempotente.
- **Novo: cancelamento por pacote**: `{ "packages":[ { "packageItemId", "partialCancellation":{ "reason" } } ] }`. Só cancela pacote sem nota fiscal.
- **Pedido agendado (crossdocking no Mercado Livre)**: `PUT /orders/{id}` com `{ "deliveryStatus":"SHIP_CONFIRMED" }`. A data limite vem em `tracking.bufferingDate`. O processamento é assíncrono: o erro aparece em `transmissionStatus`/`transmissionMessage`. Fonte: https://developers.anymarket.com.br/integration_guides/order/buffered_orders
- Exemplos de JSON: https://developers.anymarket.com.br/knowing_anymarket/first_steps/fast_guid_products_orders (passos 12 a 15)
- Atenção: a página da skill de IA cita os caminhos `/faturado`, `/enviado`, `/concluido` e `/cancelado`, mas o spec oficial e o guia de 15 passos usam `PUT /orders/{id}` com `status` no corpo. Vale o spec.

### 2.5 Envio do XML e da nota fiscal
- **`PUT /v2/orders/{id}/nfe`** com `Content-Type: application/xml;charset=utf-8` e o `nfeProc` completo no corpo. Ele muda o pedido para Faturado com os dados da nota, sem precisar do JSON.
  - É obrigatório quando `metadata.needInvoiceXML = "true"`: Mercado Livre, Dafiti, B2W Direct (`B2WshippingType: "b2wentregadirect"`) e B2W Fulfillment com faturamento pelo seller.
  - Se o XML for recusado com 400 (falso positivo no Mercado Livre), fature pelo JSON em `PUT /orders/{id}`.
  - Fonte: https://developers.anymarket.com.br/integration_guides/order/xml
- **Novo: `POST /v2/orders/{id}/fiscalDocument`** (multipart/form-data), que registra a nota num **pacote** e envia o arquivo (PDF ou XML) ao canal.
  - Query: `packageId` (UUID), obrigatório só quando o pedido tem pacotes.
  - Campos: `file`, `number`, `date` (obrigatórios); `accessKey`, `series`, `cfop`, `companyStateTaxId`, `linkNfe`, `invoiceLink`, `extraDescription`, `operationType`, `emissionType`, `authorizationProtocol`, `origin` (`ORIGIN_ERP`/`ORIGIN_MARKETPLACE`/`UNKNOW`).
  - Pacote faturado não pode mais ser alterado. Erros: 400 `packageId obrigatório` e 400 `PACKAGE_ALREADY_INVOICED`.
  - Fonte: https://developers.anymarket.com.br/integration_guides/order/pdf
- Pacotes (vários envios e várias notas no mesmo pedido): `GET/POST /v2/orders/{id}/packages` e `GET /v2/orders/{id}/packages/{package_id}`.
- Notas emitidas pelo marketplace (Full ou fulfillment):
  - **Depreciados**: `GET /orders/{id}/nfe/type/{type}` e `GET /orders/{id}/inbound/marketplace/{marketplace}`.
  - **Atuais**: `GET /v2/fulfillment/{marketplace}/documents` (`MAGAZINE_LUIZA`, `MERCADO_LIVRE`, `B2W_NEW_API`, `AMAZON_GLOBAL_API`) e `GET /v2/fiscalDocuments`, `GET /v2/fiscalDocuments/{id}`, `GET /v2/fiscalDocuments/download/{document_item_id}`. Eles são avisados pelo webhook `FISCAL_DOCUMENTS`.
  - Fonte: https://developers.anymarket.com.br/integration_guides/order/fulfillment
- No Full do Mercado Livre e no fulfillment da B2W, a ANYMARKET **não** atualiza estoque e o ERP não muda o status: quem faz isso é o marketplace.
- Devoluções: `GET/POST /v2/orders/{id}/returns`, `GET/PATCH /v2/orders/{orderId}/returns/{id}`, `GET /v2/orders/returns/{returnId}`.
- Outros endpoints de pedido:
  - Etiqueta: `POST /v2/printtag/{type}` (https://developers.anymarket.com.br/integration_guides/order/printtag).
  - Mensagem ao comprador: `POST /v2/messages/order/{id}`.
  - Pedido de teste no sandbox: `POST /v2/orders` (https://developers.anymarket.com.br/integration_guides/sandbox/test_order).

---

## 3. Catálogo
Fontes: https://developers.anymarket.com.br/integration_guides/price/new_product · https://developers.anymarket.com.br/integration_guides/price/ · guia de 15 passos (passos 1 a 9).

- Ordem de cadastro: marca → categoria (e subcategoria) → tipos de variação → produto com SKUs.
- **Marcas**: `GET/POST /v2/brands`, `GET/PUT/DELETE /v2/brands/{id}`. Corpo: `{ name, reducedName, partnerId }`. Vínculo com o marketplace: `GET /brands/marketplace/{mkt}`, `POST|PUT /brands/{id}/bind/{mkt}`.
- **Categorias**: `GET/POST /v2/categories` (`{ name, parent:{id}, priceFactor, calculatedPrice, definitionPriceScope }`), `GET/PUT/DELETE /v2/categories/{id}`, `GET /v2/categories/fullPath`. Grupos de características: `/v2/categories/characteristics/groups`.
- **Variações**: `GET/POST /v2/variations` (`{ name, values:[{description}], visualVariation }`), mais `/v2/variations/{typeId}/values`.
- **Produtos**: `GET/POST /v2/products`, `GET/PUT/PATCH /v2/products/{id}`, `PATCH /v2/products/patch/{productId}`.
  - Campos: `title` (e não `name`), `description`, `category{id}`, `brand{id}`, `priceFactor` (> 0, é o markup), `calculatedPrice`, `definitionPriceScope` (`COST`, `SKU` ou `SKU_MARKETPLACE`), `images[]{url, main, index}`, `skus[]`, `allowAutomaticSkuMarketplaceCreation`, `isProductActive`, `hasVariations`. Há também `characteristics`, dimensões, peso, NCM e garantia: veja o schema em `post-products`.
  - Tipos de produto: simples, com variação e kit.
- **SKUs**: `GET/POST /v2/products/{productId}/skus`, `GET/PUT/PATCH /v2/products/{productId}/skus/{skuId}`. Campos: `title`, `partnerId` (código do SKU no ERP, a chave de ligação), `ean`, `amount`, `price` ("Preço De"), `sellPrice` ("Preço Por"), `additionalTime`, `variations{ "<tipo>": "<valor>" }`, `stockLocalId`. O PATCH usa `Content-Type: application/merge-patch+json`.
- **Imagens**: `GET/POST/PUT /v2/products/{productId}/images`, `GET/DELETE .../images/{imageId}`, `PUT .../images/reorder`. A imagem é processada depois de enviada (`status: UNPROCESSED` → processada).
- **Exportação de SKUs**: `POST/GET /v2/skus/exports`, `GET /v2/skus/exports/{idDocument}`.

### Estoque, custo e preço
- **Estoque, custo e crossdocking**: `PUT /v2/stocks` com `[ { id | partnerId, quantity, cost, additionalTime, stockLocalId, skuLocationDescription } ]`. A chamada aceita vários SKUs de uma vez. Há também `PUT /v2/stocks/batch`, `POST /v2/stocks` (cria o estoque do SKU num local) e `GET /v2/stocks?idSku|sku|idStockLocal|hasReservation`. A resposta traz `amount`, `reservationAmount`, `availableAmount`, `stockLocal`, `lastStockUpdate`, `priorityPoints`.
- **Preço, conforme o `definitionPriceScope` do produto**:
  - `COST` (automático pelo custo): `PUT /stocks` com `cost` e, se for o caso, `PUT /products/{id}` com `priceFactor`. Preço base = custo × markup.
  - `SKU` (manual por SKU): `PATCH/PUT /products/{productId}/skus/{skuId}` com `price` e `sellPrice`. O preço vale para todos os anúncios.
  - `SKU_MARKETPLACE` (manual por anúncio): `GET /v2/skus/marketplaces?partnerID=<sku>` para listar os anúncios e depois `PUT /v2/skus/marketplaces/prices` com `[ { id, price, discountPrice } ]`. Alternativa: `POST /v2/skus/{skuId}/updatePrice/{marketplace}` com `{ price, discountPrice, fields[] }`.
  - Opcional: "API de Preço" do seller, em que a ANYMARKET chama a URL do ERP ao criar um anúncio (https://developers.anymarket.com.br/more/api_price).
- Não existe feed de estoque enviado pelo ERP: a ANYMARKET recebe o estoque por push (`PUT /stocks`). Os feeds que existem são de saída: transmissões, preço de transmissões, reservas e pedidos.

### Anúncios ("SKU marketplace" ou "transmissões")
- `GET/POST /v2/skus/{skuId}/marketplaces`, `GET/PUT/PATCH /v2/skus/{skuId}/marketplaces/{id}`, `POST .../{id}/send`, `GET /v2/skus/{marketplace}/simple/all`.
- Campos: `idInMarketplace`, `marketPlace`, `accountName`, `price`, `discountPrice`, `permalink`, `skuInMarketplace`, `fields{ title, template, priceFactor (markup adicional), DISCOUNT_TYPE, DISCOUNT_VALUE, HAS_DISCOUNT, EAN, listing_type_id (ML: gold_special/gold_pro/...), shipping_mode (me1/me2), free_shipping, HAS_FULFILLMENT, official_store_id, ml_channels, is_main_sku, ... }`.
- Transmissões: `GET /v2/transmissions`, `GET/PUT /v2/transmissions/{id}`, `GET /v2/transmissions/marketplace/{mkt}`. Novo: `GET /v2/prices` (consulta da transmissão por ID: preços base, original e final, regras e campanhas).
- Templates: `/v2/template`. Campanhas: `/v2/campaigns`. Perguntas: `/v2/questions`.

---

## 4. Estoque por local (vários CDs)
- **Locais de estoque**: `GET/POST /v2/stocks/locals`, `GET/PUT/DELETE /v2/stocks/locals/{id}`. Campos: `id`, `name`, `virtual`, `defaultLocal`, `zipCode`, `distributor` (`UNDEFINED`, `ALDO`, `EVOLUSOM`, `HAYAMAX`, `PROSHOWS`).
- O estoque é por SKU e por local: em `PUT /v2/stocks` envie o `stockLocalId`. Sem ele, o estoque vai para o local padrão (veja o `stockLocalId` no retorno do produto).
- No pedido, `items[].stocks[]` informa o local e a quantidade de onde o item saiu.
- Na faturamento, `metadata.cdZipCode` indica o CEP do CD que corresponde ao CNPJ que fatura.
- Reservas: `GET/POST /v2/orders/reservations`, `GET /v2/skus/{skuId}/stocks/reservation`, `GET /v2/skus/{mkt}/{skuInMarketplace}/stock/reservation`, mais o feed e o webhook `STOCK_RESERVATION`.
- Estoque no fulfillment do marketplace (só leitura): `GET /v2/stocks/fulfillment/{marketplace}/{idSku}`.
- Regra da plataforma (configurada pelo seller, não pela API): com o SKU em vários locais, o envio ao marketplace usa a soma, o menor ou o maior valor, conforme Configurações > Parâmetros. Há prioridade de locais por regra logística e faixa de CEP por CD (no Magalu Entregas, o fluxo completo de vários CDs).
  - Fontes: https://marketplace.anymarket.com.br/funcionalidades-anymarket/funcionalidade-de-multi-cds/ e https://marketplace.anymarket.com.br/centros-de-distribuicao-e-docas-em-marketplace

---

## 5. Mudanças recentes e descontinuações (2024–2026)
1. **Autenticação OAuth2 (v3)**: `POST /v3/oauth2/token`, Bearer com 2 h de validade. A página trata o `gumgaToken` (v2) como "modelo antigo". A v2 continua publicada e com os mesmos endpoints, e não há data de desligamento publicada. **Recomendação: na migração, já implementar a v3 com o `gumgaToken` como alternativa e confirmar o prazo com a ANYMARKET.**
2. **`/v2/callbacks` depreciado** → usar `/v2/callbacks/rules`, com `PUSH`/`FEED`, autenticação por header ou parâmetro e bloco `fulfillment` por tipo.
3. **Webhook com política documentada**: tempo de resposta de 1,5 s, 7 tentativas, contingência no feed para ORDER, TRANSMISSION, TRANSMISSION_PRICE e STOCK_RESERVATION, e tipos novos (`FISCAL_DOCUMENTS`, `ORDER_RETURN`, `CANCELLATION_RISK_ALERT`, `MONITORING`).
4. **Feeds com marcação em lote** (`PUT .../feeds/batch`) e feeds novos: `transmissions-price` e `reservations`.
5. **Pacotes e notas por pacote**: `/orders/{id}/packages` e `POST /orders/{id}/fiscalDocument` (PDF ou XML em multipart; o exemplo da documentação tem data de 2026-05).
6. **Cancelamento parcial de itens e de pacotes** no `PUT /orders/{id}`.
7. **Pedidos agendados no Mercado Livre** (`bufferingDate`, `deliveryStatus: SHIP_CONFIRMED`; exemplo de 2025-07) e eventos ME1 em `deliveryStatus`.
8. **Detalhe de desconto por origem** (`discountMetadata`, `discountItemMetadata`, com parte do seller e do marketplace e os tipos `COUPON`/`FREE_ITEM`) e `metadata.discountSummarized`.
9. **Limites de janela no `GET /orders`**: 120 dias por criação e 7 dias por atualização. Sem filtro, traz só os últimos 120 dias.
10. **Notas do fulfillment**: `/orders/{id}/nfe/type/{type}` e `/orders/{id}/inbound/marketplace/{mkt}` depreciados, trocados por `/fulfillment/{mkt}/documents` e `/fiscalDocuments`.
11. **Spec API público por operationId** (`/specs/...`), skill de IA e MCP da ANYMARKET (https://developers.anymarket.com.br/ia/mcp/anymarket-mcp). O portal antigo (Apiary/Swagger) foi substituído pelo Docusaurus.
12. Canais novos no enum `marketPlace`, por exemplo `TEMU`, `SHEIN`, `TIKTOK_SHOP`, `SHOPEE`, `AMAZON_GLOBAL_API`, `B2W_NEW_API` e vários `*_NEW_API`. Confira o enum se o ERP mapeia marketplaces de forma fixa.

## Pontos a confirmar com a ANYMARKET
- O número do rate limit de cada endpoint: a página está sem a tabela. Leia os headers `ratelimit-*` das respostas.
- A data de desligamento do `gumgaToken` e da `/v2/callbacks`.
- Credenciais OAuth (`client_id`/`client_secret`) do sandbox e da produção para o ERP.
