# Integração Magento 2 — respostas e decisões (19/11/2026)

Levantamento: `levantamento.md`.

## Respostas do usuário
1. Cliente que usa hoje: **Jhon Roger** — base `rem_` no 192.168.100.241 (só leitura: SELECT pontual, um banco por
   consulta; nunca subir a API contra ela). Não há mais clientes no Magento 1.
2. Versão: **Adobe Commerce / Magento Open Source (community)**. Autenticação: token de integração como Bearer (exige
   `oauth/consumer/enable_integration_as_bearer` ligado a partir da 2.4.4) com OAuth 1.0a como alternativa.
3. Normalmente **1 site (website) por empresa**.
4. O **catálogo é sincronizado a partir do SAX** (o SAX é a fonte; a loja não altera produto no SAX).
5. Pedido **pago** entra como **pedido aprovado**; pedido **pendente de pagamento** entra como **orçamento**.
6. Etapa 1 autorizada em 19/11/2026: banco, cliente HTTP, simulador no demo e parâmetros.

## Item 7 — meios de pagamento → parcelas (aprovado em 19/11/2026)
- De-para por empresa na configuração da integração: **código do método de pagamento do Magento**
  (`payment.method`, ex.: `checkmo`, `pagarme_creditcard`, `mercadopago_custom`, `pix`) → **tipo de recebimento do SAX**
  (tip_rece) e, opcionalmente, **forma de pagamento/condição**.
- Parcelas: usar o número de parcelas que a loja informa (`payment.additional_information` / `extension_attributes`,
  ex.: `installments`), com o valor total do pedido dividido igualmente e o vencimento pela regra do tipo de
  recebimento (prazo do cartão, à vista para PIX/boleto pago). Sem informação de parcelas → 1 parcela.
- Juros cobrados pela loja (diferença entre total pago e total dos itens + frete) vão como acréscimo; desconto da
  loja como desconto do pedido.
- Método sem de-para: o pedido é importado com o **tipo de recebimento padrão da integração** e fica marcado como
  pendência "Método de pagamento sem de-para" para o usuário ajustar (não perde o pedido).
- Conferir na base `rem_` quais métodos e quantas parcelas aparecem nos pedidos já importados pelo desktop antes de
  fechar a lista padrão.

Aprovação de 19/11/2026: implementar as sugestões acima. A montagem das parcelas é um serviço próprio do módulo
(`services/integracao/magento2/pagamento.js`), testado com o simulador, usado depois pela importação de pedidos (etapa 2).

## Etapa 2 — decisões de 19/11/2026 (recomendadas, aprovadas)
1. Padrões dos pedidos mantidos: vendedor padrão, setor dos pedidos, transportadora padrão, frete CIF, CPF pelo
   atributo `cpf`, bundle de preço fixo dividido pelos itens, total do SAX diferente do da loja → parcelas pelo SAX com
   aviso.
2. Intermediador do marketplace não é exigido para a loja própria.
3. Separação automática do desktop (`SEPARAR_PRODUTOS_PEDIDO`) fica para depois.
4. Desconto máximo e regras de venda (contato obrigatório etc.) não se aplicam ao pedido da loja.
5. Cliente cadastrado antes de o pedido falhar continua cadastrado, como no desktop.
6. Commit e envio das etapas 1 e 2, com o script gravado na versao_script_sax.
