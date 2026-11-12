# Conciliação marketplace: APIs do Mercado Pago e do Mercado Livre

Levantamento feito em 11/11/2026, só com a documentação pública oficial. Nada foi testado contra a API, nenhuma conta foi criada e nenhum dado da empresa foi enviado para fora.

Convenções do texto:
- **[doc]**: o fato está na documentação, com a URL ao lado.
- **[inferência]**: conclusão minha a partir da documentação, que precisa ser confirmada num teste.
- **[não documentado]**: procurei e a documentação não diz. Não suponho nada.

Observação sobre o acesso: as páginas do Mercado Livre (developers.mercadolivre.com.br) bloqueiam leitores automáticos (403) e foram lidas baixando o HTML público. A página "Conciliação" do Mercado Livre (`/pt_br/conciliacao`) é **protegida por senha** e não pôde ser lida. As páginas de referência do Mercado Pago (`/reference/...`) só mostram parte dos atributos sem interação; usei a versão `.md` delas quando havia.

---

## 1. Fontes de dados para a conciliação

### 1.1 API de pagamentos do Mercado Pago (`/v1/payments`)

| Item | O que diz a documentação |
|---|---|
| Endpoints | `GET https://api.mercadopago.com/v1/payments/search` e `GET /v1/payments/{id}` [doc] — https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api-payments/search-payments/get e https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api-payments/get-payment/get.md |
| Filtros da busca | `sort` e `criteria` (asc/desc); `range` = `date_created`, `date_last_updated`, `date_approved` ou `money_release_date`, com `begin_date`/`end_date`; `external_reference`. O exemplo também usa `collector.id`, `payer.id`, `store_id` e `pos_id`, sem descrevê-los [doc, mesma URL] |
| Limites | Só pagamentos dos **últimos 12 meses**; o intervalo do `range` precisa ser **menor que 365 dias** (erro 9062); erro 2001 quando "a mesma requisição foi feita no último minuto"; erro 1000 quando o número de linhas passa do limite, sem dizer qual [doc, mesma URL]. Uma página do Mercado Pago do Uruguai dá `limit` até 50 (30 se omitido) e `offset` até 10.000 [doc, outro país] — https://mercadopago.com.uy/developers/en/docs/subscriptions/additional-content/payment-management |
| Campos úteis (detalhe) | `money_release_date`: data em que o dinheiro fica disponível para o recebedor, "pending" ou "released"; `money_release_schema`: `null` ou `payment_in_flow` (PNF, as parcelas são liberadas ao longo dos meses); `transaction_details` (valor líquido recebido `net_received_amount`, total pago, parcela...); `operation_type`; `coupon_amount`; `collector_id`; `transaction_amount_refunded` [doc] — https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api-payments/get-payment/get.md |
| `fee_details` | Lista com `amount`, `fee_payer` e `type` (ex.: `coupon_fee`, `application_fee`) [doc, exemplo de pedido do Mercado Livre] — https://developers.mercadolibre.cl/en_us/orders-invoicing-with-coupons |
| `charges_details`, `order.id`, `refunds` | **[não documentado]** nas páginas lidas: os atributos aparecem só ao expandir a referência interativa. Não encontrei descrição oficial de `charges_details`. Precisa ser conferido numa resposta real |
| Granularidade | Um registro por **pagamento**. Na venda do Mercado Livre o pagamento tem `order_id` do pedido do Mercado Livre (está no objeto `payments[]` do pedido) [doc] — https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas |
| Atraso | Tempo real (o pagamento existe assim que é criado) [inferência] |
| Casa com o pedido do ML? | Sim, pelo `order_id`/`payments[].id` do pedido. **Não** é um extrato: não traz reservas, saques, retenções judiciais, antecipações nem débitos que não são pagamentos |

### 1.2 Relatórios do Mercado Pago via API

Na documentação em português os dois relatórios se chamam **Liberações** (`release_report`) e **Dinheiro em conta** (`settlement_report`; é o antigo "todas as transações"). A introdução diz que Liberações mostra "a composição do saldo disponível na sua conta" e Dinheiro em conta mostra "as transações/movimentações que afetaram seu saldo em conta", e que os dois servem para "a conciliação das vendas e outras operações" [doc] — https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/reports/introduction

#### a) Relatório de liberações (`release_report`)

URL: https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/reports/released-money/api

| Operação | Endpoint (base `https://api.mercadopago.com`) |
|---|---|
| Criar / ler / alterar a configuração | `POST` / `GET` / `PUT /v1/account/release_report/config` |
| Gerar um relatório de um período | `POST /v1/account/release_report` com `begin_date` e `end_date` → **202, geração assíncrona** |
| Listar os relatórios gerados | `/v1/account/release_report/list` (a página mostra GET nos exemplos de curl e Java e POST nos de Python e Node: confirmar) |
| Baixar | `GET /v1/account/release_report/{file_name}` → 200 com o arquivo |
| Ligar / desligar a geração automática | `POST` / `DELETE /v1/account/release_report/schedule` (`scheduled` passa a true/false). Só configurar `frequency` (`daily`, `weekly`, `monthly`) **não** agenda nada |

- **Configuração** [doc]: `columns` (lista de `key`), `file_name_prefix`, `display_timezone` (padrão GMT-04), `notification_email_list`, `frequency`, `sftp_info`, `separator`, `report_translation` (en/es/pt), `include_withdrawal_at_end`, `execute_after_withdrawal`, `check_available_balance`, `compensate_detail`, `refund_detailed`, `coupon_detailed`. Formatos: **CSV ou XLSX**.
- **Colunas** [doc] — https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/reports/released-money/report-fields:
  - identificação e datas: `DATE` (quando afeta o saldo disponível), `SOURCE_ID` (id do pagamento), `EXTERNAL_REFERENCE`, `TRANSACTION_DATE`, `TRANSACTION_APPROVAL_DATE`;
  - tipo: `RECORD_TYPE` (`initial_available_balance`, `release`, `total`, `available_balance`) e `DESCRIPTION` (abaixo);
  - valores: `NET_CREDIT_AMOUNT`, `NET_DEBIT_AMOUNT`, `GROSS_AMOUNT`, `SELLER_AMOUNT`, `BALANCE_AMOUNT` (saldo logo depois do movimento), `CURRENCY`;
  - tarifas e descontos: `MP_FEE_AMOUNT` ("tarifa do Mercado Pago e/ou Mercado Livre"), `FINANCING_FEE_AMOUNT` (parcelamento sem juros pago pelo vendedor), `SHIPPING_FEE_AMOUNT`, `TAXES_AMOUNT`, `TAX_DETAIL`, `TAXES_DISAGGREGATED` (JSON), `COUPON_AMOUNT`, `EFFECTIVE_COUPON_AMOUNT` (parte do cupom paga pelo vendedor);
  - pagamento: `INSTALLMENTS`, `PAYMENT_METHOD`, `PAYMENT_METHOD_TYPE`, bandeira, emissor, código de autorização, `OPERATION_TAGS` (inclui `MARKETPLACE`);
  - **pedido e envio**: `ORDER_ID`, `ORDER_MP`, `PACK_ID`, `SHIPPING_ID`, `SHIPPING_ORDER_ID`, `SHIPMENT_MODE`, `ITEM_ID`, `PRODUCT_SKU`, `SALE_DETAIL`, `METADATA` (ex.: ids de reembolsos parciais);
  - saque: `PAYOUT_BANK_ACCOUNT_NUMBER`.
- **Valores de `DESCRIPTION`** [doc, mesma URL]: `payment`, `refund`, `chargeback`, `dispute`; frete `shipping`, `shipping_cancel`, `shipping_refund`, `shipping_return`; impostos `tax_withdholding`, `tax_withholding_*` e seus cancelamentos; `fee_release_in_advance` (**tarifa de antecipação**); `payout` (saque ou Pix do saldo); `credit_payment` (parcela de crédito); reservas e bloqueios (`reserve_for_refund`, `reserve_for_payment`, `reserve_for_debt_payment`, `reserve_for_bpp_shipping_return`, `judgment_bacen`, `fraud`, `restriction`, trava de recebíveis); rendimentos `asset_management_gain`/`_loss`.
- **Granularidade**: um registro por **movimento do saldo disponível**, com saldo inicial, total e saldo depois de cada linha. É o único que bate linha a linha com o saldo [inferência baseada em `BALANCE_AMOUNT` e `initial_available_balance`].
- **Atraso**: o movimento entra quando o dinheiro é liberado (D+n da venda). A geração do arquivo é assíncrona; o tempo de geração **[não documentado]**.
- **Limites** (período máximo por relatório, quantos por dia): **[não documentado]**.

#### b) Relatório de dinheiro em conta (`settlement_report`)

URL: https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/reports/account-money/api

- Mesmos endpoints trocando `release_report` por `settlement_report`: `config` (POST/GET/PUT), `POST /v1/account/settlement_report` (202), `GET .../list`, `GET .../{file_name}`, `POST`/`DELETE .../schedule` [doc].
- Configuração [doc]: `columns`, `file_name_prefix`, `frequency` (`type`, `hour`, `value`), `display_timezone`, `header_language`, `report_translation`, `separator`, `sftp_info`, e os booleanos `coupon_detailed`, `include_withdraw`, `refund_detailed`, `shipping_detail`, `show_chargeback_cancel`, `show_fee_prevision`.
- Colunas [doc] — https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/reports/account-money/report-fields: `SOURCE_ID`, `EXTERNAL_REFERENCE`, `TRANSACTION_TYPE` (`SETTLEMENT` venda aprovada, `REFUND`, `CHARGEBACK`, `DISPUTE`, `WITHDRAWAL`, `WITHDRAWAL_CANCEL`, `PAYOUT`...), `TRANSACTION_AMOUNT` (bruto), `FEE_AMOUNT`, `SETTLEMENT_NET_AMOUNT`, `SETTLEMENT_DATE` (aprovação), `MONEY_RELEASE_DATE` ("data prevista para liberação do dinheiro **de cada parcela** ou do pagamento único"), `REAL_AMOUNT` (líquido já descontados estornos, reclamações e devoluções), `COUPON_AMOUNT`, `FINANCING_FEE_AMOUNT`, `SHIPPING_FEE_AMOUNT`, `TAXES_AMOUNT`, `INSTALLMENTS`, `ORDER_ID`, `PACK_ID`, `SHIPPING_ID`, `MKP_FEE_AMOUNT` (tarifa do Mercado Livre).
- **Granularidade**: um registro por **transação** na data em que ela acontece (aprovação, estorno...), com a previsão de liberação. Serve para a **agenda do que vai entrar**, não para o saldo do dia [inferência].
- Limites de período: **[não documentado]**.

### 1.3 API de pedidos do Mercado Livre

| Recurso | O que traz | Fonte |
|---|---|---|
| `GET /orders/{id}` | `pack_id`, `status`, `total_amount`, `paid_amount`, `coupon`, `order_items[]` com `unit_price`, `quantity`, `sale_fee`, `gross_price` e `discounts.seller`; `payments[]` (id do pagamento do Mercado Pago, `order_id`, `transaction_amount`, `transaction_amount_refunded`, `taxes_amount`, `shipping_cost`, `coupon_amount`, `installments`, `date_approved`), `shipping.id`, `tags`, `cancel_detail`, `mediations`. "As comissões são calculadas no momento da acreditação do pagamento" | https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas |
| `GET /orders/search?seller=...` | Filtros `order.status`, `order.date_created.from/to`, `order.date_closed.from/to`, **`order.date_last_updated.from/to`**, `tags`, `q`, `mediations.status`; `sort=date_desc`; paginação `limit` (padrão 50) e `offset`. **Pedidos guardados por até 12 meses**, e a busca do vendedor **filtra os cancelados** | mesma URL e https://developers.mercadolivre.com.br/pt_br/consideracoes-de-design |
| `GET /orders/{id}/discounts` | Cupons, campanhas, `funding_mode` (ex.: `sale_fee`), `supplier`, parte do Mercado Livre e do vendedor. Inclui só descontos no preço, cupons e cashback | gerenciamento-de-vendas |
| `GET /orders/{id}/shipments` (header `X-New-Domain: true`) | Envios do pedido (ida e devolução). O formato novo devolve **sempre uma lista**. Desde 12/10/2025 os recursos de shipments **não devolvem mais `order_id` nem `external_reference`** e o header `x-format-new: true` é obrigatório | gerenciamento-de-vendas e https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-envios |
| `GET /shipments/{id}/costs` | `gross_amount`; `receiver` e `senders[]` com `cost` (custo final de cada parte), `compensation` e `discounts` (`rate`, `type`, `promoted_amount`) | gerenciamento-de-envios |
| `GET /shipments/{id}/payments` | Pagamentos do frete (exige envio ligado a um `pack_id`) | gerenciamento-de-envios |
| `GET /packs/{id}` | `orders_ids` do carrinho | citado em https://developers.mercadolivre.com.br/pt_br/provisoes |
| `/post-purchase/v1/claims/...` e `/post-purchase/v2/claims/{id}/returns` | Reclamações e devoluções (`refund_at`, situação `refunded`), custo da devolução `/claims/{id}/charges/return-cost` | https://developers.mercadolivre.com.br/pt_br/gerenciar-reclamacoes e `/pt_br/gerenciar-devolucoes` |

A página de Provisões do Mercado Livre sugere uma conciliação **só por pedido**: `(unit_price × quantity) − marketplace_fee − seller.cost = valor líquido do pedido`, combinando `/orders`, `/orders/{id}/discounts`, `/shipments` e `/packs` [doc] — https://developers.mercadolivre.com.br/pt_br/provisoes. Esse cálculo dá o **esperado**, sem impostos retidos, estornos, antecipação nem a data em que o dinheiro foi liberado.

### 1.4 Faturamento do Mercado Livre (`/billing/integration`)

URLs: https://developers.mercadolivre.com.br/pt_br/relatorios-de-faturamento, https://developers.mercadolivre.com.br/pt_br/provisoes, https://developers.mercadolivre.com.br/pt_br/pagamentos, https://developers.mercadolivre.com.br/pt_br/baixar-documento-legal

- É o **faturamento das tarifas que o Mercado Livre e o Mercado Pago cobram do vendedor** (notas fiscais e notas de crédito do mês), **não** o recebimento das vendas.
- Períodos: `GET /billing/integration/monthly/periods?group=ML|MP&document_type=BILL|CREDIT_NOTE` (últimos 6, até 12 por página); `key` = primeiro dia do mês (ex.: `2026-09-01`).
- Documentos: `GET /billing/integration/periods/key/{KEY}/documents` (faturas e notas de crédito, `files` com PDF/XML); download `GET /billing/integration/legal_document/{FILE_ID}`.
- Resumo: `GET /billing/integration/periods/key/{KEY}/summary/details` (encargos como "Cargo por venda" CV, "Cargo por Mercado Envios" CXD, publicidade PADS, e bonificações BXD). A documentação pede consumo sequencial, **uma vez por dia por usuário**.
- Detalhe por cobrança: `GET /billing/integration/periods/key/{KEY}/group/ML/details` e `.../group/MP/details`, com `charge_info` (tipo e subtipo, ex.: `CFONPN` taxa de parcelamento), `sales_info[]` com **`order_id` e `operation_id` (id do pagamento)**, `shipping_info` com `shipping_id` e `pack_id`, e no Brasil o bloco `sale_fee` (custo de vender, custo de cobrar com o Mercado Pago, taxa de parcelamento, descontos e rebates por pedido). Paginação `limit` até 1.000 e `from_id`/`last_id` (offset até 10.000).
- Por pedido: `GET /billing/integration/group/ML/order/details?order_ids=...` (até **60 pedidos** por consulta) ou `pack_id`.
- Unidades separadas: Flex `.../group/ML/flex/details` (bonificações e anulações do Flex), Fulfillment `.../group/ML/full/details` (cobranças de **coleta e armazenagem** do Full), Insurtech.
- Relatório de conciliação em arquivo: `POST /billing/integration/periods/key/{KEY}/reports` com `group` = `ML`, `MP`, `FLEX`, `FULL`, `INSURTECH` ou `PAYMENT` e `report_format` CSV/XLSX (Full e pagamentos só XLSX).
- `GET .../group/ML/payment/details` e `GET /billing/integration/payment/{PAYMENT_ID}/charges` são os **pagamentos que o vendedor fez das faturas** do Mercado Livre (ex.: débito automático), não os pagamentos das vendas.
- Erros: 206 (conteúdo parcial, tentar de novo) e 429 (bloqueio preventivo por IP).
- Atraso: mensal, com o período aberto (`OPEN`) atualizado ao longo do mês [doc: `period_status`].

### 1.5 Notificações (webhooks)

**Mercado Livre** — https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes
- Configuração **por aplicação** no DevCenter (URL de retorno e tópicos). Tópicos que interessam: `orders_v2` ("recomendável", criação e alterações das vendas), `payments` (recurso `/collections/{PAYMENT_ID}`), `shipments`, `claims` e `claims_actions` (o `resource` agora começa com `/post-purchase`), `invoices`, `fbm_stock_operations` (estoque Full), `flex-handshakes`.
- A notificação só avisa (`resource`, `user_id`, `topic`, `attempts`): é preciso fazer o GET do recurso.
- Responder **HTTP 200 em até 500 ms**, senão os tópicos podem ser **desativados** e as notificações do período se perdem. Novas tentativas por **1 hora** (8 tentativas) e depois a mensagem é apagada. `GET /missed_feeds?app_id=...` guarda as perdidas por **2 dias**. Recomenda fila e lista os IPs de origem.

**Mercado Pago** — https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/additional-settings/optional-notifications
- Webhooks configurados na aplicação, com chave secreta para validar o header `x-signature` (HMAC com `x-request-id` e `data.id`). Responder 200/201 em até **22 segundos**. Tópicos opcionais: vinculação de aplicações (`mp-connect`), reclamações (`topic_claims_integration_wh`), contestações (`topic_chargebacks_wh`). Não há tópico de "liberação de dinheiro" **[não documentado]**: a liberação só aparece no relatório.

---

## 2. Tabela comparando as fontes

| Fonte | Unidade | O que resolve | Bate com o saldo? | Atraso | Limites conhecidos | Liga ao pedido do ML |
|---|---|---|---|---|---|---|
| Relatório de liberações | Movimento do saldo disponível | Quanto entrou, quando, com tarifas, frete, impostos, cupom, estornos, chargeback, reservas, antecipação, saque | **Sim** (saldo inicial, saldo por linha, total) | Liberação (D+n) + geração assíncrona | Período e cota não documentados | `ORDER_ID`, `PACK_ID`, `SHIPPING_ID`, `SOURCE_ID` |
| Relatório de dinheiro em conta | Transação (aprovação, estorno...) | Agenda prevista (`MONEY_RELEASE_DATE` por parcela), `REAL_AMOUNT`, tarifa do ML separada (`MKP_FEE_AMOUNT`) | Parcial (competência) | Na aprovação + geração | Não documentados | `ORDER_ID`, `PACK_ID`, `SHIPPING_ID` |
| `/v1/payments` | Pagamento | Detalhe em tempo real, previsão de liberação, situação do estorno | Não | Tempo real | 12 meses, intervalo < 365 dias, `limit` 50 e `offset` 10.000 (doc de outro país) | `order_id` (no pedido) |
| `/orders` + `/shipments` + `/discounts` + `/packs` | Pedido / carrinho / envio | Valor esperado, comissão (`sale_fee`), frete do vendedor, cupons, cancelamento, Full/Flex (`logistic_type`) | Não | Tempo real | 12 meses; busca omite cancelados | É a própria chave |
| `/billing/integration` | Cobrança faturada (NF de tarifa) | Tarifas como documento fiscal, Full (armazenagem), publicidade, bonificações e notas de crédito | Não (é o que o ML fatura) | Mensal | `limit` 1.000, 60 pedidos por consulta, 1 resumo/dia | `order_id`, `operation_id`, `pack_id`, `shipping_id` |
| Webhooks | Evento | Gatilho para buscar o recurso | — | Segundos | 500 ms (ML), 22 s (MP); perdidas por 2 dias (ML) | `resource` |

---

## 3. Forma mais eficaz e confiável

**Confirmo a hipótese, com um acréscimo.** A conciliação financeira deve partir do **relatório de liberações**, porque:
1. é o único que reproduz o **saldo disponível** do Mercado Pago (saldo inicial, cada movimento com o saldo depois dele e o total), então dá para provar que nada ficou de fora: soma dos créditos − soma dos débitos = saldo final;
2. já traz, na mesma linha, `ORDER_ID`/`PACK_ID`/`SHIPPING_ID` e as tarifas separadas (`MP_FEE_AMOUNT`, `FINANCING_FEE_AMOUNT`, `SHIPPING_FEE_AMOUNT`, `TAXES_AMOUNT`, `EFFECTIVE_COUPON_AMOUNT`);
3. mostra o que a API de pagamentos não mostra: `fee_release_in_advance` (antecipação), reservas e bloqueios, retenções judiciais, `dispute`/`chargeback`, `shipping_return`, `payout` (saque para o banco).

É também, quase certamente, o mesmo conteúdo do arquivo que o desktop importa hoje [inferência: as colunas coincidem com o relatório que o Mercado Pago exporta pelo painel]. Isso permite **reaproveitar a mesma lógica de casamento** e manter a importação manual do arquivo como alternativa.

O acréscimo: usar as outras fontes como **apoio**, não como base:
- **pedidos do Mercado Livre** (por webhook `orders_v2` + varredura) para criar/identificar a venda e a conta a receber prevista antes do dinheiro entrar, e para saber o tipo logístico (Full/Flex), o carrinho e o cancelamento;
- **relatório de dinheiro em conta** (ou `/v1/payments`) para a **previsão por parcela** (`MONEY_RELEASE_DATE`) e para mostrar o que ainda está a liberar;
- **faturamento do Mercado Livre** (mensal) para as cobranças que **não** passam pela venda (armazenagem do Full, publicidade, notas de crédito) e para lançar as tarifas com o documento fiscal do Mercado Livre.

Liberação parcial: no esquema PNF (`money_release_schema = payment_in_flow`) e nas vendas parceladas, cada parcela é liberada numa data (`MONEY_RELEASE_DATE` "de cada parcela"), então um mesmo pedido terá **várias linhas** de liberação [doc + inferência sobre como aparece no relatório de liberações: confirmar com arquivo real].

---

## 4. Autenticação

### Mercado Livre — https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao e https://developers.mercadolivre.com.br/pt_br/crie-uma-aplicacao-no-mercado-livre
- Aplicação criada no DevCenter ("Minhas aplicações") → `Client_Id` e `Secret_Key`. No Brasil a conta só pode criar **uma aplicação** depois de validar os dados do titular; a documentação recomenda que a conta dona seja **pessoa jurídica** (aqui, a Xkey, não o cliente).
- Redirect URI **HTTPS**, **fixa e idêntica** à cadastrada, sem partes variáveis: o que muda vai no `state` (que o Mercado Livre **não valida**, a aplicação valida).
- Fluxo authorization code: `https://auth.mercadolivre.com.br/authorization?response_type=code&client_id=...&redirect_uri=...&state=...` (PKCE `S256` opcional e recomendado) → `POST https://api.mercadolibre.com/oauth/token` com `grant_type=authorization_code`.
- Escopos: leitura, escrita e `offline_access` (para ter refresh token). Além disso, **permissões funcionais** marcadas na aplicação: para este caso, "Vendas e envios" (orders, shipments, claims, returns), "Faturamento" (billing, "monitorar recebimentos, movimentos, saldos") e "Métricas" se precisar; sem a permissão a API responde `PA_UNAUTHORIZED_RESULT_FROM_POLICIES` — https://developers.mercadolivre.com.br/pt_br/permissoes-funcionais
- **Access token: 6 horas.** **Refresh token: uso único**, só o último vale, e cada renovação devolve um novo. O acesso cai se o usuário trocar a senha, se a aplicação trocar o Client Secret, se o usuário revogar, ou se a aplicação ficar **4 meses sem chamar a API**.
- Quem autoriza precisa ser o **administrador** da conta; operador/colaborador recebe `invalid_operator_user_id`.
- Segurança exigida: tokens **criptografados em repouso (AES-256)**, chave fora do banco, logs sem tokens, token só no header — https://developers.mercadolivre.com.br/pt_br/gestao-de-identidades-e-acessos-oauth-e-tokens
- Requisitos para "publicar": a autorização mostra ao vendedor se a aplicação é **certificada** (programa de parceiros); não encontrei exigência de aprovação prévia para uma aplicação privada usar estas APIs **[não documentado]** — https://developers.mercadolivre.com.br/pt_br/developer-partner-program

### Mercado Pago — https://www.mercadopago.com.br/developers/pt/docs/security/oauth/creation.md e https://www.mercadopago.com.br/developers/pt/docs/security/oauth/renewal.md
- `https://auth.mercadopago.com/authorization?client_id=...&response_type=code&platform_id=mp&state=...&redirect_uri=...` → `POST https://api.mercadopago.com/oauth/token`. Código de autorização vale 10 minutos. Redirect URI estática; PKCE opcional; `test_token=true` gera credenciais de teste.
- Access token do authorization code: **180 dias**; renovação com `grant_type=refresh_token` (exige `offline_access`), que devolve novo access e novo refresh. A validade do refresh token **[não documentado]**; a página diz que, passados os 180 dias, o fluxo de autorização tem de ser refeito.

### É a mesma conta? O token do Mercado Livre serve na API do Mercado Pago?
- O vendedor do Mercado Livre recebe na conta Mercado Pago do mesmo usuário (os relatórios do Mercado Pago trazem `ORDER_ID`, `PACK_ID` e `MP_FEE_AMOUNT` "do Mercado Pago e/ou Mercado Livre") [doc].
- O Mercado Livre diz ter "um mecanismo único de autenticação e autorização para acessar as APIs **do ecossistema** em nome de um seller" e o painel do Mercado Pago aceita login com conta do Mercado Livre [doc] — https://developers.mercadolivre.com.br/pt_br/gestao-de-identidades-e-acessos-oauth-e-tokens e https://www.mercadopago.com.br/developers/en/docs/credentials
- **Não encontrei afirmação explícita** de que o access token obtido pelo OAuth do Mercado Livre funcione em `api.mercadopago.com/v1/account/release_report`. É o **primeiro teste** a fazer. Se não funcionar, o caminho é uma segunda autorização pelo OAuth do Mercado Pago (aplicação no painel do Mercado Pago), com o vendedor entrando com a mesma conta.

### Várias empresas (SaaS multiempresa)
- **Uma aplicação** (da Xkey) e **uma conexão por empresa** (ou mais de uma, se a empresa tiver mais de uma conta no Mercado Livre): a tela "Conectar Mercado Livre" gera `state` aleatório gravado no servidor com empresa (prefixo/CNPJ), usuário e validade; o retorno chega numa **URL única da API** e o `state` diz de qual empresa é.
- Atenção à instalação: o retorno é uma URL fixa e HTTPS, mas o SAX Web atende empresas em subpastas e clientes com servidor próprio (`url_node`). O retorno precisa ficar num endereço central que encaminhe para a API certa, ou cada servidor próprio precisa de sua URL cadastrada (a aplicação aceita várias URLs de redirecionamento, mas cada uma fixa) [inferência].
- Tabela de conexões por empresa: plataforma, `user_id` do vendedor, apelido, tokens criptografados, expiração, escopos, situação, última sincronização. Renovação do token do Mercado Livre **com trava** (refresh de uso único: duas renovações simultâneas derrubam a conexão).
- Os webhooks do Mercado Livre são **por aplicação**: chegam todos na mesma URL e a API separa pelo `user_id`.

---

## 5. Ambiente de teste

- **Mercado Livre não tem sandbox**: usa usuários de teste em produção (`POST /users/test_user`), até **10** por conta, removidos após **60 dias** sem atividade, e só negociam entre si, com cartões de teste — https://developers.mercadolivre.com.br/pt_br/realizacao-de-testes
- **Mercado Pago**: uma conta de teste é criada com a aplicação, até **15** contas de teste, credenciais de teste e `test_token` — https://www.mercadopago.com.br/developers/pt/docs/your-integrations/test/accounts.md
- **Se o relatório de liberações funciona com usuário de teste: [não documentado].** E, mesmo funcionando, um usuário de teste não terá tarifa real, Full, antecipação, retenção nem chargeback. Recomendo validar a lógica com **arquivos reais exportados** (os mesmos que o desktop importa hoje) e uma conta real conectada só para leitura, num ambiente interno. Para os prints da wiki, gerar no `api/demo` arquivos fictícios no mesmo layout, como manda o CLAUDE.md.

---

## 6. Limites de taxa e boas práticas

- Mercado Livre: o limite é aplicado **por Client ID (aplicação) e por endpoint**; 429 pede backoff exponencial com jitter, menos concorrência e chamadas consolidadas; dá para pedir aumento de cota — https://developers.mercadolivre.com.br/pt-br/rate-limit-erro-429. Os números de requisições por minuto **[não documentado]**. O faturamento também devolve 429 "por IP".
- Mercado Pago: 429 `usage_quota_exceeded` com `Retry-After` — https://www.mercadopago.com.co/developers/pt/docs/checkout-api-orders/payment-management/integration-errors/api. Na busca de pagamentos, erro 2001 para requisição repetida dentro de um minuto. Números **[não documentado]**.
- Boas práticas:
  1. **Webhook só como gatilho**: responder 200 na hora, gravar numa fila (`resource`, `topic`, `user_id`) e processar depois.
  2. **Varredura de segurança** a cada 15–30 min: `orders/search` por `order.date_last_updated.from` desde a última marca, com sobreposição de alguns minutos; diária para `missed_feeds` (guarda 2 dias).
  3. **Relatório de liberações diário** (agendado pela API ou criado por intervalo D-1), importado de forma **idempotente** (chave única por linha); reprocessar os últimos dias para pegar ajustes.
  4. Fechamento mensal pelo **faturamento** (período `CLOSED`).
  5. Paginação: `from_id`/`last_id` no faturamento; janelas de data menores no lugar de offsets altos.
  6. Pedidos com mais de 12 meses saem da API: o SAX precisa guardar o que buscou.

---

## 7. Campos para casar

| Campo | Onde aparece | Uso |
|---|---|---|
| `order_id` (pedido do ML) | `/orders`, `payments[].order_id`, `ORDER_ID` nos dois relatórios, `sales_info.order_id` no faturamento | Chave principal com a venda do SAX |
| `pack_id` (carrinho) | `/orders.pack_id`, `PACK_ID` nos relatórios, `shipping_info.pack_id` | Agrupa pedidos de um carrinho; a NF/venda do SAX pode ser por carrinho |
| id do pagamento | `payments[].id`, `SOURCE_ID`, `operation_id` no faturamento | Liga a linha do relatório ao pagamento; estorno e chargeback vêm com o mesmo `SOURCE_ID` [inferência] |
| `shipping_id` | `/orders.shipping.id`, `SHIPPING_ID`, `shipping_info.shipping_id` | Frete cobrado do vendedor e devolução; shipments não devolvem mais `order_id` |
| `EXTERNAL_REFERENCE` | Relatórios | "ID da venda ou do vendedor", pode vir vazio: não usar como chave única |

O que muda em cada caso:
- **Carrinho (pack)**: vários pedidos com o mesmo `pack_id` e um envio. Se há um pagamento por pedido ou um para o carrinho **[não documentado]**: casar por `ORDER_ID` e, se a venda do SAX for por carrinho, somar por `PACK_ID`.
- **Full** (`logistic_type = fulfillment`): o envio é do Mercado Livre; as cobranças de **armazenagem e coleta** não estão na venda, vêm no faturamento `group/ML/full/details` [doc] — devem virar despesas próprias, não descontos da conta a receber.
- **Flex** (`logistic_type = self_service`): o vendedor entrega; a bonificação ou anulação do Flex vem no faturamento `group/ML/flex/details` [doc]. Como aparece no relatório de liberações **[não documentado]**.
- **Parcelada**: `INSTALLMENTS`, custo do parcelamento sem juros em `FINANCING_FEE_AMOUNT` (no faturamento, subtipo `CFONPN`, que "não gera nota fiscal"); liberação por parcela (`MONEY_RELEASE_DATE` de cada parcela, PNF).
- **Cupom**: `COUPON_AMOUNT` é o cupom inteiro; `EFFECTIVE_COUPON_AMOUNT` é a parte que o vendedor paga (− na venda, + na devolução); detalhe em `/orders/{id}/discounts` (`funding_mode`, parte do ML e do vendedor) e `fee_details` tipo `coupon_fee`.
- **Devolvida / reclamação / estorno**: linhas `refund`, `dispute`, `chargeback`, `shipping_return`, `reserve_for_refund` (e `..._cancel` quando revertidas); no pedido, `partially_refunded`/`cancelled` e `cancel_detail`; reclamação em `/post-purchase/v1/claims`; a **devolução da comissão** do Mercado Livre vem como bonificação/nota de crédito no faturamento. Atenção: no Brasil há o fluxo em que o cancelamento devolve dinheiro em conta ao comprador e o pedido **continua `paid`** com a tag `unfulfilled` (anunciado como "em breve" no Brasil) — https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos
- **Antecipação**: linha `fee_release_in_advance` (tarifa) e o dinheiro liberado antes da data prevista.

---

## 8. Recomendação de arquitetura

**O que buscar e quando**

| Quando | O quê | Para quê |
|---|---|---|
| Ao conectar | `/users/me`, configuração do `release_report` (colunas fixas que o SAX lê, CSV, fuso America/Sao_Paulo, `report_translation` pt) e ligar o `schedule` diário | Padronizar o layout para todas as empresas |
| Evento `orders_v2` / `payments` + varredura 15–30 min | `/orders/{id}`, `/orders/{id}/shipments`, `/shipments/{id}/costs`, `/orders/{id}/discounts` | Ficha do pedido, valor esperado, tipo logístico; ligar à venda do SAX |
| Diário (madrugada) | Relatório de liberações do dia anterior (listar e baixar o agendado ou criar por intervalo); reimportar os últimos 3–7 dias | Conciliação do que entrou e do saldo |
| Diário (opcional) | Dinheiro em conta ou `/v1/payments` por `money_release_date` futura | "A liberar" por data |
| Mensal (e no período aberto, 1×/dia) | Faturamento ML e MP (summary, details, full, flex, documentos) | Tarifas fora da venda, NF do Mercado Livre, notas de crédito |
| Sob demanda | Importar arquivo (CSV/XLSX) do relatório de liberações | Contingência e histórico anterior à conexão |

**Onde guardar** (banco da empresa, nomes a definir na revisão do banco)
- `marketplace_conta`: empresa/filial, plataforma, `user_id`, apelido, tokens criptografados, expiração, situação, última sincronização.
- `marketplace_arquivo`: relatórios baixados/importados (período, `file_name`, origem API/upload, hash, totais e saldos inicial/final).
- `marketplace_movimento`: uma linha por linha do relatório de liberações (todas as colunas usadas + JSON original), chave única para não duplicar ao reimportar.
- `marketplace_pedido` (e itens/envio): cópia do pedido, pack, envio, custos, tipo logístico e datas — necessária porque a API apaga depois de 12 meses.
- `marketplace_tarifa_fatura`: detalhes do faturamento por cobrança (subtipo, pedido, documento).
- `marketplace_conciliacao`: vínculo movimento ↔ conta a receber/título do SAX, valores baixados, tarifas lançadas, situação (conciliado, divergente, sem venda, ignorado), usuário e data, com auditoria.

**Como casar**
1. Linha `payment` do relatório → `ORDER_ID` (ou `PACK_ID`) → venda do SAX que guarda o número do pedido do Mercado Livre → contas a receber dessa venda (parcela pela data/valor).
2. Baixar pelo **`NET_CREDIT_AMOUNT`** na **`DATE`** de liberação, e lançar a diferença para o bruto como despesas separadas (comissão `MP_FEE_AMOUNT`, parcelamento `FINANCING_FEE_AMOUNT`, frete `SHIPPING_FEE_AMOUNT`, impostos `TAXES_AMOUNT`, cupom `EFFECTIVE_COUPON_AMOUNT`), cada uma com a conta/plano configurado por tipo. Conferência: bruto − tarifas = líquido; se não fechar, marcar divergente.
3. Débitos (`refund`, `chargeback`, `dispute`, `shipping_return`, reservas, `fee_release_in_advance`) → ligar ao mesmo pedido pelo `ORDER_ID`/`SOURCE_ID` e gerar o lançamento correspondente (estorno da baixa, devolução, despesa). Reservas e seus cancelamentos ficam "em aberto" até se anularem.
4. `payout` → transferência do Mercado Pago para o banco, conciliada depois na Conciliação bancária.
5. Linhas sem pedido (rendimentos, crédito, judicial) → fila "sem venda" para o usuário classificar.
6. Prova do período: saldo inicial + créditos − débitos = saldo final do relatório; a tela mostra essa conferência.
7. Faturamento mensal do Mercado Livre: conferir as tarifas já lançadas pelos movimentos e lançar só o que não passou pela venda (Full, publicidade, bonificações).

---

## 9. Riscos

1. **Token do Mercado Livre na API do Mercado Pago** não confirmado na documentação: pode exigir duas autorizações por empresa.
2. **Relatório com usuário de teste** não documentado: o teste real precisará de uma conta real (só leitura) e dos arquivos que o desktop já importa.
3. **Redirect URI fixa** × instalação por subpasta e clientes com servidor próprio: precisa de um retorno central.
4. **Refresh token de uso único** (Mercado Livre): renovação concorrente ou falha ao gravar o novo token derruba a conexão; 4 meses sem uso também.
5. **Webhooks desativados** se a resposta passar de 500 ms; perdidos somem em 2 dias → a varredura é obrigatória.
6. **Dados apagados depois de 12 meses** (pedidos e pagamentos) → guardar no SAX.
7. Layout e nomes das colunas variam por país e mudam com o tempo (ex.: tarifa de venda separada no Brasil, `order_id` retirado de shipments em 10/2025) → fixar as colunas na configuração e guardar o JSON/linha original.
8. Limites de taxa sem números publicados → backoff e cota por aplicação (todas as empresas dividem a mesma cota).
9. Não li a página "Conciliação" do Mercado Livre (protegida por senha): pode haver um recurso próprio de conciliação liberado só para parceiros.
10. Segurança: tokens dão acesso total à conta do vendedor; exige criptografia, chave fora do banco e logs limpos (exigência do próprio Mercado Livre).
11. Uma aplicação por conta no Brasil: a conta dona da aplicação precisa ser a da Xkey (PJ) desde o início, para não haver transferência depois.

## 10. Perguntas para o usuário

1. Hoje o desktop importa **qual** arquivo exatamente: o relatório de liberações do Mercado Pago, o "dinheiro em conta" ou o relatório de vendas do Mercado Livre? Pode me passar um exemplo (só o cabeçalho, ou um arquivo fictício) e o `.pas` da importação?
2. Onde o SAX guarda o número do pedido do Mercado Livre na venda/NF (campo e tabela)? Uma venda do SAX é por pedido ou por carrinho (`pack_id`)?
3. Como a conta a receber nasce hoje: uma parcela pelo valor bruto, pelo líquido previsto ou uma por parcela do cartão?
4. As tarifas devem ser lançadas como despesas separadas (comissão, frete, parcelamento, impostos, cupom) em contas configuráveis por empresa, ou como desconto na baixa?
5. Os débitos sem venda (reservas, chargeback, saques, rendimentos) entram na tela ou só as vendas?
6. A conexão deve ser feita pelo próprio cliente na tela (OAuth) — e quem cria a aplicação no DevCenter é a conta PJ da Xkey?
7. Aceita, na fase 1, **só o relatório de liberações** (API + importação manual do mesmo arquivo), deixando pedidos/webhooks e faturamento mensal para a fase 2?
8. Alguma empresa vende com Full, Flex ou antecipação hoje? Isso define o que entra na fase 1.
9. Há cliente com mais de uma conta no Mercado Livre por empresa (filial)?
10. Podemos usar uma conta real de algum cliente, só leitura e com autorização dele, para o teste do token e do relatório (o ambiente de teste não cobre esses casos)?
