# Perda com produto destino: entrada no estoque ao encerrar a OP

Decisões aprovadas em 23/12/2026 (completa a decisão 12 de `docs/ppcp_ajuste_empenho/decisoes.md`).

1. A entrada acontece no encerramento **total** da OP, para todas as perdas do ajuste de empenho cujo produto destino é
   diferente do componente. O encerramento parcial não dá essa entrada.
2. Quantidade da perda, na unidade base do destino, sem arredondar.
3. Setor do produto acabado (o da OP, o único do usuário ou o escolhido na janela Encerrar).
4. Entrada sem valor: o custo do produto acabado e o custo médio do destino não mudam.
5. O estorno do encerramento retira exatamente o que entrou.
6. As OPs já encerradas não são alteradas.
7. A janela Encerrar mostra as entradas antes de confirmar.

Detalhes:

- Movimento `TIPO = 'PED'`, `CHAVE_MVTO` = OP e `ITEM` = item da perda (`apon_perda.ITEM`), pela rotina única de estoque. No destino
  que controla lote o tipo é `P`, como o retalho: `mvto_lotes_series.TIPO` não tem o `PED`.
- A perda apontada na operação não tem destino e fica de fora.
- Destino que controla lote/série entra no lote informado na perda. Sem lote, o encerramento responde 422 com o caminho.
- Desktop (`PCP/Producoes.pas`): só a primeira perda da OP, quantidade arredondada para inteiro e sem movimento gravado. O
  estorno do SAX Web desfaz os movimentos; a OP encerrada no desktop com perda não tem PED para desfazer.
