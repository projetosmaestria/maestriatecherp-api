# Juros, índice financeiro e atualização monetária dos títulos

Itens do menu de contexto do desktop em Recebimentos e Pagamentos, no SAX Web, e a baixa pelo valor corrigido. Decisões aprovadas em 22/12/2026.

## Onde fica

- Serviços: `services/financeiro/indice_titulo.js` (índice) e `services/financeiro/titulo_moeda.js` (moeda).
- API: `controllers/financeiro/titulos_correcao.js`.
  - `GET /contas_receber/:id/juros?data=`
  - `GET /contas_receber/:id/indice/simulacao` e `GET /contas_receber/:id/indice`
  - `GET|POST /contas_receber/:id/atualizacao_monetaria` e `GET|POST /contas_pagar/:id/atualizacao_monetaria`
- Baixa: `services/financeiro/baixa/receber.js` e `titulo.js`; retorno do banco em `services/financeiro/cobranca_bancaria/eventos.js`.
- Front: `financial/titulos_correcao.js` (Recebimentos, Cobranças e Pagamentos) e `financial/baixa/receber.js`.
- Desktop: `_Shared/CalcJuros.pas`, `uContaReceberUtils.pas` e `uFrmAtualizaTituloUnidadeMonetaria.pas`.

## Decisões

1. Juros: calculadora em "Mais ações" de Recebimentos, com data, dias, juros, multa e total. Não grava nada.
2. O cálculo é o da baixa do SAX Web (carência e dias úteis), sem o arredondamento diário do desktop. R$ 100,00 a 0,033% por 30 dias dá R$ 0,99 na web e R$ 0,90 no desktop.
3. Boleto com juros atualizados ficou fora. A calculadora leva para Cobranças, onde sai a 2ª via.
4. Simular o índice (102.29): título em aberto, mês a mês, até o mês atual.
5. Ver a atualização (102.30): título recebido, só o cálculo gravado. Sem cálculo, a janela avisa.
6. A baixa usa o valor corrigido quando `ATUALIZAR_TITULOS_INDICE_FINAN` = 'S' e o título tem índice. Vale também para o retorno do banco, que avisa a diferença entre o pago e o corrigido.
7. O estorno volta o valor original e apaga o cálculo.
8. Atualização monetária só em título em aberto com moeda, com cotação original, atual e diferença.
9. A cotação sugerida é a última de `indice_moeda`; o usuário pode digitar outra. O cadastro de moedas continua no desktop.
10. A diferença só vai para a conta com a opção marcada, com conta e plano obrigatórios. Título e lançamento na mesma transação.
11. Permissões do desktop: 102.32 em Recebimentos e 143.08 em Pagamentos. Nenhum código novo.
12. Título com boleto registrado, agrupado ou descontado: atualização monetária bloqueada, com o motivo.
13. As ações de índice só aparecem com o parâmetro ligado; a atualização monetária, só em título com moeda.
14. Correção na baixa e atualização monetária entram no histórico do título.

Sem script de banco.

## Cálculo do índice

- Entram os meses do índice depois do vencimento e até a data da baixa. O desktop não tinha esse limite: um mês futuro já cadastrado entrava na conta.
- Simples: valor anterior + valor original × %. Capitalizado: valor anterior × (1 + %).
- Juros e multa incidem sobre o valor original.
- Na baixa: `VALOR` = corrigido, `VALOR_SEM_ATUALIZACAO` = original, e o mês a mês em `calculo_indice_financeiro` e `item_calculo_indice_financeiro`.

## Regras de detalhe

- Baixa parcial: o restante mantém o vencimento e é gravado sem a correção, que é refeita na baixa dele. Se o parâmetro põe o vencimento do restante na data do recebimento, ele já fica corrigido.
- Título agrupado: os originadores guardam o valor original e recebem a parte do pago pelo corrigido.
- Título em moeda com baixa parcial: `VALOR_MOEDA_CONVERTIDO` é dividido na mesma proporção.
- Retorno do banco: o que o banco recebeu a menos que o corrigido vira desconto; a mais, multa. O evento e os avisos mostram a diferença.
- Conciliação do extrato, marketplace, link de pagamento e transação de pagamentos com recebimentos continuam pelo valor do título, porque recebem um valor já combinado.
- Atualização monetária em Pagamentos: título em remessa do banco é bloqueado, e o aumento respeita o teto de gastos.
- O sinal do lançamento é o do desktop: a receber que diminui e a pagar que aumenta saem da conta.
- Se o valor do título mudou depois que a janela abriu, a API recusa (409).

## Diferenças do desktop

- O desktop lançava a diferença na conta mesmo com a opção desmarcada.
- `indice_moeda.VALOR` é `decimal(5,2)`: a cotação cadastrada tem duas casas. A digitada na janela aceita quatro.
