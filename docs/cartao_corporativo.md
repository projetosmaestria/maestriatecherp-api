# Cartões corporativos: DRE e alçada

Este documento resume as decisões de 16/11/2026 sobre os cartões corporativos. O código fica em `services/financeiro/cartao_corporativo/`, `services/financeiro/dre.js` e `services/financeiro/alcada/motor.js`.

## DRE da web: competência pela data da compra

Quando a fatura fecha, as compras viram um título só: o título da fatura, pelo agrupamento de contas a pagar. Os títulos das compras ficam com `AGRUP_DESTINO`. O título da fatura leva a competência do fechamento e um rateio pelos planos das compras.

No **regime de competência**, o DRE da web troca esse título pelas compras, cada uma na data dela:

- Saem da soma dos títulos: o título da fatura (`cartao_fatura.TITULO_ID`) e os títulos de todos os itens (`cartao_fatura_item.TITULO_ID`), o que inclui compras, parcelas, encargos, tarifas e saldo levado.
- Entram os itens da fatura (`sqlSomaCartao`), cada um no mês da data dele:
  - compra e todas as parcelas: na **data da compra**;
  - encargo e tarifa: na data do lançamento;
  - estorno ou crédito: negativo, na data dele.
- O plano, o centro e o projeto de cada item são os do título dele, ou do rateio do título quando houver.
- O **saldo levado** de um pagamento parcial não entra. A compra original já está na data dela; o saldo é só a parte ainda não paga.
- Situação "pagos" ou "abertos": o item conta como pago quando a fatura dele foi fechada e paga. Se a fatura foi paga em parte, o item só conta como pago depois que o saldo levado também foi pago na fatura seguinte.
- Nada conta duas vezes: em competência, o título da fatura e as compras agrupadas nunca entram juntos.

Os regimes de **pagamento** e de **vencimento** continuam pelos títulos:

- Em pagamento, a saída é o título da fatura, com o rateio, na data do pagamento. No pagamento parcial, a parte paga sai na data do pagamento e o saldo sai quando for pago na fatura seguinte.
- Em vencimento, as compras de fatura aberta saem no vencimento da fatura e, depois do fechamento, sai o título da fatura.

**O DRE do SAX desktop não acompanha essa regra.** Lá as compras agrupadas ficam de fora e o título da fatura aparece na competência do fechamento, distribuído pelos planos do rateio. Por isso o DRE da web e o do desktop podem mostrar as compras do cartão em meses diferentes. O total é o mesmo.

## Alçada: a cada título ou pela fatura

Cada cartão escolhe o modo no campo "Aprovação por alçada":

- **A cada título (compra)**: é o padrão e era o comportamento até agora.
- **Pela fatura**: as compras ficam fora da alçada e só o título da fatura fechada é aprovado.

O modo fica no cartão, e não na empresa, porque cada cartão da mesma empresa pode pedir um controle diferente. Um cartão de viagens pode ser aprovado pela fatura e um de compras, compra a compra. A alçada em si continua ligada ou desligada por empresa (`empresa_parametros.alcada_ativa`).

O gatilho de `ct_pagar` não muda. O detalhe do motor está em `docs/aprovacao_alcadas_pagar.md`, seção "Cartão corporativo". Script: `scripts_banco/script_cartao_corporativo_alcada.sql`.
