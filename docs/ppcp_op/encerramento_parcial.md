# Encerramento parcial da ordem de produção e estorno (424.08 e 424.09)

Levantamento e decisões aprovadas em 22/12/2026. Desktop: `PCP/u_consultaOrdemProducao.pas`
(`EncerramentoParcial1Click`, `EstornarEncerramentoParcial1Click`) e `PCP/u_dm_ordem_producao.pas`
(`MovimentarEstoqueProdutoAcabado`, `informarLoteSerieProducao`). Código: `services/ppcp/encerramento_parcial.js`.
Sem mudança no banco: `apontamento_detalhe.ENCERRAMENTO_PARCIAL` e `ENCERRAMENTO_PARCIAL_ID` (em `mvto_produtos` e
`mvto_lotes_series`) já existem.

## Erros do desktop que não foram copiados

1. Produto com lote: cada apontamento somava ao estoque a quantidade da OP inteira, e o estorno tirava só a parcial.
2. Sem transação: uma falha no meio deixava estoque e apontamento diferentes.
3. Primeiro apontamento com produzido 0: o parcial era recusado, mesmo com outros válidos.
4. Encerramento final depois de um parcial: entrava "quantidade da OP − parcial", e não o produzido.

## Decisões

| # | Decisão | Regra |
|---|---|---|
| 1 | O que encerrar | Todos os apontamentos pendentes com produção na última operação, mostrados antes de confirmar |
| 2 | Produzido igual ou maior que a OP | Encerramento normal (424.06) |
| 3 | Setor de entrada | O único setor do usuário, o da OP ou o escolhido (OP sem setor) |
| 4 | Custo da entrada | Custo × (previsto + perdido) ÷ quantidade da OP, como o desktop |
| 5 | Custo médio do produto | Não muda no parcial, só no encerramento |
| 6 | Produto com lote | Lotes de cada apontamento; soma só a quantidade parcial |
| 7 | Encerramento final | Produzido na última operação − encerrado parcialmente |
| 8 | Estorno | Um apontamento por vez, o último |
| 9 | Estorno que deixaria o estoque negativo | Recusado se a empresa não permite negativo; lote que já saiu é sempre recusado |
| 10 | Parcial com lote feito no desktop | Estornado só no desktop |
| 11 | Excluir apontamento já encerrado | Bloqueado (409) até o estorno |

"Estornar encerramento" (424.07), com a OP encerrada, continua desfazendo tudo, inclusive os parciais.
