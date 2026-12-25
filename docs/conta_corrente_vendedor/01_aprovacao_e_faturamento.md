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
| 2 | Aprovação 464.11, retirada e edição do pedido | Implementada em 24/12/2026 |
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
- `CCV_VALIDAR_FRETE_FOB` (etapa 3) e `CCV_UTILIZAR_VALOR_PADRONIZADO`. A ajuda de cada parâmetro diz isso.
- Recálculo dos lançamentos e relatórios FastReport.

## Etapa 2

| Arquivo | O que tem |
|---|---|
| `services/vendas/conta_corrente_vendedor/aprovacao_calculo.js` | limite de cada item, saldo do pedido, margem, conferência dos créditos, o que mudou na edição |
| `services/vendas/conta_corrente_vendedor/aprovacao.js` | leitura, gravação e retirada; `foto` e `conferirEdicao` na gravação do pedido |
| `services/vendas/conta_corrente_vendedor/empresa.js` | parâmetros da empresa, usados também pelo faturamento |
| `controllers/vendas/pedido_venda_conta_corrente.js` | `GET`, `POST` e `DELETE /pedidos_venda/:id/conta_corrente` |
| SAX Web: `general/sales/utils/conta_corrente_venda.js` | janela, no "Mais ações" de orçamentos, pedidos, OS e controle de pedidos |

Regras:

- Valem orçamento e OS em aberto e pedido aprovado ou faturado em parte. Cancelado, reprovado, baixado, faturado e
  contrato respondem 409.
- O limite do item é o débito que ele vai gerar ao faturar, pela conta da etapa 1. Item sem preço de tabela, de tabela
  fora da lista da empresa, vendido pela tabela ou acima e já faturado por inteiro não recebe crédito.
- Registro que no total não gera débito não é aprovado, como no desktop.
- `CCV_PERCENTUAL_MARGEM_MINIMA`: margem = (tabela − custo − crédito) ÷ tabela. Abaixo da mínima, a API pede
  `confirmar_margem`. O número só aparece para quem tem a 464.13; o custo também.
- `CCV_EXIBIR_FRETE_PEDIDO` (com `CCV_FRETE`) soma frete e seguro no saldo mostrado.
- Faturado em parte com crédito: a aprovação não muda nem sai. Sem crédito, ainda pode ser aprovado, e a janela avisa que
  entra só a proporção do que falta faturar.
- Edição do pedido: o crédito sai se mudar produto, unidade, quantidade, preço de venda, preço de tabela ou desconto. O
  formulário avisa antes, e a resposta traz `aviso` e `credito_retirado` (o aplicativo grava pela mesma rota).
- A ação só aparece com a conta corrente ligada em alguma empresa liberada ao usuário (`conta_corrente_vendedor` em
  `GET /pedidos_venda/parametros`).

Diferenças de propósito do desktop:

- O desktop tira o crédito toda vez que o pedido é gravado, mesmo sem mudar os itens.
- Lá a trava da margem está desligada no código (comentada); aqui avisa e pede confirmação.
- O limite desconsidera o desconto quando a empresa calcula pelo valor bruto do item, porque o débito também desconsidera.
- Aprovação com crédito zero não é gravada; para tirar, há a ação própria.

A observação que vai para o lançamento tem o texto do desktop, que inclui a margem e o lucro do pedido: quem consulta a
conta corrente vê esse texto. Fica igual nos dois sistemas, para o aceite.
