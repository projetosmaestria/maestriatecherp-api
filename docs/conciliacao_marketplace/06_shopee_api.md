# Conciliação marketplace — Shopee pela API (18/12/2026)

Chamado: https://app.xkeysti.com.br/v2/chamados/details/52493. Levantamento e decisões anteriores: `05_shopee_levantamento.md`.

**Situação:** API, tela e simulador prontos e testados contra o simulador. **Não testado na Shopee de verdade**: o perfil de
parceiro (Third-party Partner Platform) teve o envio nº 2 reprovado (a Shopee não aceita ambiente com dados fictícios e quer ver as
integrações ativas) e o envio nº 3, de 29/12/2026, está em análise, com resposta prevista para 08/01/2027; o sandbox e o aplicativo só
existem depois da aprovação. Na Loja de integrações a Shopee aparece como "Em desenvolvimento" (sem ativar) até a liberação. O que está marcado "a confirmar" abaixo depende do sandbox.

## 1. Como funciona

1. **Conectar a loja** (Contas e parâmetros > Conectar loja da Shopee, 465.04): a API monta o link assinado
   `/api/v2/shop/auth_partner` com o endereço de retorno (`SHOPEE_REDIRECT_URI`) e o state assinado na query. O vendedor
   autoriza na Shopee, que volta em `GET /conciliacao_marketplace/shopee/retorno` com `code` e `shop_id`. A API troca o código pelo
   acesso (4 h) e pela renovação (30 dias, uso único), lê o nome da loja e grava em `marketplace_conta` (`PLATAFORMA = 'SHOPEE'`,
   `USUARIO_EXTERNO_ID = shop_id`), cifrados como os do Mercado Livre. Retorno de outra instalação: encaminhado pelo
   `MARKETPLACE_INSTALACOES` (troca `/mercado_livre/retorno` por `/shopee/retorno`).
2. **Buscar na Shopee** (botão da tela, 465.02, `POST /conciliacao_marketplace/contas/:id/sincronizar`) e rotina diária às 06:30
   (últimos 7 dias, só com `SHOPEE_AGENDADO=S`): `get_escrow_list` (janelas de 15 dias, páginas de 100) → `get_escrow_detail_batch`
   (lotes de 20) → `get_wallet_transaction_list`. No máximo 92 dias por busca. O mesmo período de novo não duplica nada.
3. **Conciliar:** a mesma tela e o mesmo motor do Mercado Livre (`services/marketplace/mercado_livre/conciliacao.js`): baixa,
   conciliação da devolução, avulsos, vínculo manual, diferença, ignorar, lotes e estorno. O lote do desktop
   (`conciliacao_financeiro_marketplace.MARKETPLACE`) leva `SHOPEE`.

## 2. Do repasse aos movimentos (`services/marketplace/shopee/conversao.js`)

| Shopee (`order_income`) | Movimento |
|---|---|
| pedido liberado (`order_sn`, `escrow_release_time`) | `venda`, `GRUPO = PEDIDO_EXTERNO = order_sn`, data de liberação |
| `escrow_amount` | o líquido do pedido (crédito da venda − taxas em movimento próprio − devolução) |
| `net_commission_fee` (sem ele, `commission_fee`) | `TARIFA_MARKETPLACE` → parâmetro `comissao` |
| `net_service_fee` (sem ele, `service_fee`) | movimento `taxa_servico` (débito) |
| `seller_transaction_fee` | movimento `taxa_transacao` |
| `order_ams_commission_fee` | movimento `afiliados` |
| `final_shipping_fee` negativo + `reverse_shipping_fee` | `TARIFA_FRETE` → `frete` |
| `escrow_tax` | `IMPOSTOS` → `impostos` |
| `pix_discount` | `CUPOM_VENDEDOR` negativo (desconto) → `cupom` quando vira despesa |
| `seller_return_refund` | movimento `devolucao` (débito): venda Devolvida / Devolução parcial, sem baixa automática |
| tudo | `DADOS.order_income`; `DADOS.conferencia` com o pago pelo comprador, o bruto e o Total global |

Bruto = crédito + comissão + frete + impostos + Pix, então o líquido sempre fecha. Valor do título = bruto − Pix (o "Total global").
Quando o título do SAX está pelo Valor Total (preço cheio), o motor baixa pelo preço cheio e lança o Pix como despesa (parâmetro
`cupom`), como o custo de desconto do Mercado Livre. Isso cobre as duas formas vistas na `rem` (121 pelo Valor Total, 122 pelo Total
global).

Taxas sem coluna em `marketplace_movimento` (serviço, transação, afiliados) são **movimentos do pedido** de um grupo novo
(`tarifa_pedido`, `mercado_livre/tipos.js`): o motor soma o débito delas às despesas da venda e gera o título a pagar já pago de
cada uma. Nenhuma tabela mudou. O Mercado Livre não gera esses tipos.

Carteira: saque criado (201) = débito `saque`; cancelado (203) = crédito `saque`; concluído (202) e liberação do pedido (101/102)
ficam de fora (já vêm pelo repasse). O resto vira `ajuste` sem grupo ("Outros movimentos").

## 3. A confirmar no sandbox

- Nomes e sinais dos campos do `order_income` no Brasil (`final_shipping_fee`, `escrow_tax`, `pix_discount`, `net_*`).
- A hipótese das taxas líquidas (exemplo do levantamento: 99,90 − 11,99 − 18,00 = 94,91 − 9,85 − 15,15 = 69,91).
- Formato da resposta do `get_escrow_detail_batch` (lista de `escrow_detail`) e a página inicial do extrato da carteira (0).
- Códigos de erro de acesso vencido e de renovação recusada (`cliente.js`, `RENOVAR` e `REAUTORIZAR`).
- Limites: 15 dias por consulta, lote de 50 e taxa de requisições.
- Host de produção do Brasil (`SHOPEE_API_URL`) e a lista de IPs de saída a cadastrar no aplicativo.

## 4. Configuração (`.env`, ver `.env.example`)

`SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY` (só no servidor; troca a cada 180 dias), `SHOPEE_REDIRECT_URI` (HTTPS, no domínio cadastrado
no aplicativo), `SHOPEE_LIBERADO=S` (sem ela só o simulador local responde), `SHOPEE_AGENDADO=S`, `SHOPEE_API_URL` (opcional) e as
`MARKETPLACE_*` do Mercado Livre.

## 5. Simulador e testes

`demo/shopee_simulado.js` imita as consultas acima (assinatura, código de uso único, renovação de uso único, janelas de 15 dias) com
três pedidos fictícios (venda, devolução, venda com afiliados) e a carteira (saque, ajuste). Sozinho: `node demo/shopee_simulado.js`
(porta 3096) com `SHOPEE_API_URL=http://localhost:3096`, `SHOPEE_PARTNER_ID=2000001` e `SHOPEE_PARTNER_KEY=chave-ficticia-shopee-simulador`.
Testes: `npx jest test/marketplace/shopee.test.js` (sem rede: o simulador responde pelo transporte falso de `mercado_livre/http.js`).

## 6. Pendências

| O que falta | Quem |
|---|---|
| Aprovação do perfil (envio nº 3, resposta prevista para 08/01/2027) e criação do aplicativo ERP System, com o endereço de retorno e os IPs de saída | Rodney / Thiago |
| Teste no sandbox e ajuste do que está na seção 3 | Thiago |
| Autorização da loja pelo cliente da base `rem` | Cliente |
| Novidade (com prints) e post da wiki, quando funcionar na Shopee de verdade | Thiago |
