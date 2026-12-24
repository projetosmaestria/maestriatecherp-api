# Conta corrente do vendedor: lançamento ao faturar e aprovação do pedido (464.11)

24/12/2026. Fontes: desktop `../newsax` (ramo develop), `FINANCEIRO/objetos/uContaCorrenteVendedorUtils.pas`,
`_Shared/uFrmAprovacaoContaCorrenteVendedor.pas`, `VENDAS/CadOrcamentos.pas`, `VENDAS/NF.pas` e `_Shared/CadEmpresa.pas`;
bases de testes consultadas só para leitura.

## Decisões aprovadas em 24/12/2026

1. Aprovação no "Mais ações" de orçamentos, pedidos e ordens de serviço.
2. Pedido cancelado ou totalmente faturado não é aprovado.
3. O crédito vai até a diferença de cada item, com rateio.
4. A margem mínima só avisa.
5. Na edição do pedido, avisa e só remove o crédito se mudar produto, quantidade, preço ou desconto.
6. No faturamento parcial, o crédito entra na proporção do que foi faturado.
7. Botão para retirar a aprovação (464.11), antes de faturar.
8. Os parâmetros `CCV_*` ficam em Parâmetros da empresa.
9. Os defeitos do desktop são corrigidos, com transação e auditoria.
10. O lançamento passa a ser feito ao faturar pela web e estornado ao cancelar ou excluir.
11. Frete FOB obrigatório e trava do saldo negativo (019.34) na última etapa.
12. A contagem de uso vem antes da implementação.

## Etapas

| Etapa | O que entra | Situação |
|---|---|---|
| 1 | Parâmetros da empresa, lançamento ao faturar, estorno ao cancelar e excluir | Implementada em 24/12/2026 |
| 2 | Aprovação 464.11, retirada e edição do pedido | A fazer |
| 3 | Frete FOB e saldo negativo (019.34) | A fazer |

## Etapa 1

`services/vendas/conta_corrente_vendedor/faturamento_calculo.js` (contas) e `faturamento.js` (`lancar`, `estornar`,
`registrarLogs`), sempre na transação da nota. Quem chama:

| Rotina | O que faz |
|---|---|
| `faturar_pedido/gravacao.js` | venda ou brinde, crédito aprovado, frete e desconto da forma de pagamento |
| `nota_saida/gravacao.js` | o mesmo, na nota manual (menos na nota de débito) |
| `faturamento_entrada.js` | devolução de venda; conhecimento de transporte |
| `documento_recebido/cte.js` e `conemb/gravacao.js` | frete do conhecimento |
| `faturamento_cancelamento.js` e `faturamento_exclusao.js` | estorno; o lançamento não impede mais cancelar nem excluir |

Condições: "Valores superiores" **ou** "Valores inferiores à tabela" ligado na empresa da nota (no desktop os dois só
ligam a conta corrente; o cálculo sempre soma as diferenças para mais e para menos), `CALCULO_CONTA_CORRENTE_ATIVA` no
vendedor e, sem `UTILIZAR_TODAS_TRANSACOES_CCV`, transação e série em `transacao_ccv`. Base sem as colunas: nada é feito.

### Diferenças de propósito do desktop

- Item sem preço de tabela fica de fora, com aviso (o desktop dá crédito do valor inteiro).
- Valem os parâmetros da empresa da nota (o desktop lê os da empresa do login).
- Brinde é sempre débito, mesmo com o valor bruto da venda (no desktop vira crédito).
- Devolução na mesma unidade do lançamento; produto repetido na origem consome cada linha uma vez.
- Crédito do pedido na proporção faturada (o desktop repete o total em cada nota).
- Crédito ainda sem aceite nunca entrou no saldo: ao cancelar, só é apagado. Nota já estornada não estorna de novo.
- Tudo na transação da nota, com registro no log de usuário.

### Conferência

- Contas comparadas com lançamentos reais do desktop, só leitura: 274 de 275 notas iguais na amostra geral (a diferença é
  um item sem preço de tabela), 6 de 6 com crédito aprovado, 60 de 60 conhecimentos e 60 de 60 devoluções.
- Ambiente demo: pedido faturado em duas notas, nota manual com frete, devolução parcial, cancelamento e exclusão, com o
  saldo do vendedor conferido a cada passo. Conhecimento de transporte e brinde: só nos testes automáticos.

### Fica no desktop por enquanto

- Listas de transações e séries, tabelas de preço e desconto por forma de pagamento (aba "Conta Corrente do Vendedor" da
  empresa). A API lê o que estiver gravado.
- `CCV_EXIBIR_FRETE_PEDIDO`, `CCV_VALIDAR_FRETE_FOB` e `CCV_PERCENTUAL_MARGEM_MINIMA` (etapas 2 e 3) e
  `CCV_UTILIZAR_VALOR_PADRONIZADO`. A ajuda de cada parâmetro diz isso.
- Recálculo dos lançamentos e relatórios FastReport.
