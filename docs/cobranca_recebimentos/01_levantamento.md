# Cobrança em Recebimentos

Levantamento e decisões de 22/12/2026 (sem chamado, refatoração). Leva para Financeiro > Recebimentos o menu "Cobrança" da
consulta e do cadastro de recebimentos do SAX desktop (`FINANCEIRO/u_consultaReceber.pas` e `RECEBER.pas`).

## No desktop

| Ação | Permissão conferida | O que faz |
|---|---|---|
| Boleto | 102.20 (`_Shared/CalcJuros.pas`) | imprime o boleto; título vencido abre a janela de juros |
| Enviar boleto por e-mail | 033.20 | PDF do boleto para o e-mail do cliente |
| Duplicata | 102.20 | `QRDUPLICATA` |
| Comprovante de pagamento | 142.02 | `relatorioComprovanteReceb80col.fr3`, títulos do mesmo `COD_BAIXA` |
| Recibo personalizado | 142.02 | relatório FR3 da empresa (`CODIGO_RECIBO_RECEBIMENTO`) |
| Boleto personalizado | 102.20 | layout FR3 por tipo de recebimento (`BOLETO_PERSONALIZADO_ID`) |

A 141.07, que aparecia no acompanhamento, só decide se os títulos de faturamento aparecem; não libera a cobrança.

## Decisões aprovadas

1. Grupo "Cobrança" no Mais ações da linha e da prévia, com as janelas da tela de Cobranças.
2. Botão "Cobrança" no cabeçalho para os marcados (boleto, envio e duplicata).
3. Boleto, WhatsApp e duplicata: 113.01 **ou** 102.20; e-mail: 033.20. A tela de Cobranças continua com a 113.01. Quem entra
   sem a 113.01 só usa os títulos que vê em Recebimentos (vendedor, departamento e origem).
4. WhatsApp pelo XKEYchat, quando ativo.
5. Boleto vencido: a 2ª via sai com o valor registrado e a janela mostra o valor atualizado (juros e multa do tipo de
   recebimento). Não é gerada outra linha digitável.
6. Título sem boleto: o item continua visível e a janela explica o motivo.
7. A impressão grava o histórico de cobrança quando a empresa usa o histórico automático, e o contato do cliente quando há
   status configurado (`STATUS_HISTORICO_IMPRIME_BOLETO`), como o desktop.
8. Comprovante em PDF, 80 colunas ou A4.
9. Comprovante e recibo personalizado: 142.02.
10. Título da mesma baixa que o usuário não pode ver fica de fora, e o comprovante avisa que é parcial.
11. Recibo personalizado: tipo `recibo_recebimento` nos Modelos de documentos; o item só aparece com modelo cadastrado.
12. Boleto personalizado: não migrado. No lugar, "Boletos da nota (todas as parcelas)" no layout padrão.
13. Boleto RF Solution: fora.
14. Índice próprio de `COD_BAIXA` (`scripts_banco/script_baixa_indices.sql`).
15. `documento_modelo.TIPO` é varchar(30): o tipo novo não muda a tabela.

## Regras do comprovante

- `COD_BAIXA` é único entre `contas_mvtos`, `caixas_mvtos`, `contas_cheques`, `contas_cred` e `caixas_cred`. O cartão não tem
  `COD_BAIXA`: os títulos ligam pelo mesmo lançamento de cartão.
- Só entram títulos do **mesmo cliente**: uma baixa em lote pode juntar clientes diferentes, e o papel vai para o cliente.
  Quando um lançamento é dividido com um título que ficou de fora, aparecem só os nomes das formas, sem valores.
- Com o caixa aberto, o Pix entra também em `contas_mvtos`: vale o lançamento do caixa.
- O troco sai à parte; baixa antiga com o dinheiro já sem o troco volta ao valor entregue.

Conferido na base de testes (só leitura) com 250 títulos recebidos sorteados: em 244 a soma das formas, menos o troco e o
crédito gerado, bate com o valor pago; nos outros 6 há lançamento dividido e os valores não aparecem.

## Correção feita junto

"Detalhes da baixa" consultava colunas que não existem (`mv_caixa.DATA`, `mv_caixa.ESPECIE` e `cheques.NUMERO`) e o erro era
ignorado: os lançamentos do caixa e os cheques nunca apareciam.
