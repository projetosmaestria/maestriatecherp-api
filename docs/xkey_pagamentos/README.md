# XKEY Pagamentos: geração do link de pagamento

Decisões aprovadas em 23/12/2026 (Rodney). Base no SAX desktop: `uFrmParametroIntegracaoIncreazy.pas`, `uFrmIncreazy.pas`,
`uFrmLinkAgrupado.pas`, `uIntegracaoIncreazy.pas`, `uCobrancaPix.pas`, `uPixSicredi.pas`, `CadTipo.pas`, `RECEBER.pas` e `ORC.pas`.

## O que foi feito

| Parte | Onde |
|---|---|
| Configuração por empresa | `controllers/parametro/integracao_xkey_pagamentos.js` (tabela `principal.integracao_increazy`; permissões 1014.01/.03/.06 ou 315.01/.03) |
| Cartão "Link de pagamento" do tipo de recebimento | `utils/xkey_pagamentos_campo.js` (`tip_rece.INCREAZY*`), só com a integração ligada |
| Geração | `services/financeiro/link_pagamento/{gerar,calculo,gateway}.js`, `controllers/financeiro/link_pagamento_gerar.js`; permissão **1027.07** |
| Rotas | `/contas_receber/:id/link_pagamento` (+ `/titulos`, `/simular`), `/pedidos_venda/:id/link_pagamento`, `/link_pagamento/ativa`, `/xkey_pagamentos/ativa`, `/empresa/:id/integracao_xkey_pagamentos` |

## Regras

- **Registros de venda:** orçamento, ordem de serviço e pedido. Faturado por completo ou baixado não gera link: a cobrança é pelo título, em Recebimentos (`docs/ordem_servico/01_relatorio_e_link.md`).
- **Tipo de recebimento do link:** o do título, se gerar link; senão, um tipo da mesma empresa que gere. No orçamento/pedido, o tipo
  do crédito, da configuração.
- **Vários títulos:** baixa direta de todos, ou parte pelo link e o restante parcelado (vencimento em dia útil, centavos na última parcela,
  juros e desconto só no restante). Nada muda nos títulos até o pagamento ser confirmado.
- **PIX Sicredi:** na mesma janela, só com o certificado no servidor da API (`PIX_SICREDI_CERTIFICADOS`).
- **WhatsApp:** com carta de cobrança configurada, vai o texto dela para link de título; orçamento e PIX enviam só o endereço ou o código.
- **Token e hash** nunca voltam para a tela nem vão para o log. O teste de conexão confere só o hash: conferir o token criaria um link.

## Diferenças em relação ao desktop

- Título com link aguardando, ou pago e ainda sem baixa, não entra em outro link (inclusive agrupado). O link antigo é consultado antes.
- A integração vale por empresa: sem configuração própria, não usa a de outra.
- Sem data de nascimento de pessoa física, a janela pede o dado (o desktop mandava uma data inválida).
- `PAGAMENTO_JSON` só é gravado na base que tem a coluna.

## Pendências

- **Conferir com uma conta de teste real antes de liberar aos clientes.** Como o desktop, o valor vai como preço do item **e** como frete
  (`freight_value`): gerar um link e conferir o valor cobrado. O teste de conexão sem o cabeçalho `App` também não foi validado no serviço real.
- **Baixa automática:** continua no serviço do desktop (links dos últimos 5 dias). Na web, "Atualizar situação". Levar para a API.
- **BB Pay:** entregue em seguida (`docs/bbpay/README.md`).

Demo: `demo/xkey_pagamentos_simulado.js` (porta 3082) e `demo/dados/xkey_pagamentos.js`. Testes: `test/financeiro/link_pagamento*.test.js` e
`test/parametro/integracao_xkey_pagamentos.test.js`.
