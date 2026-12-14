# Previsão e realização no SAX Web — levantamento e decisões

- **Data:** 12/12/2026
- **Pedido:** "migre o previsão e realização de despesas contábeis"
- **Chamado:** sem chamado (Refatoração)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/u_relPrevistoRealizadoContabil.pas` e `.dfm` (TFrm_RelPrevistoRealizadoContabil, relatório `frxReportPREV` no próprio `.dfm`), `Forms And Units/FINANCEIRO/data_module/u_dm_previsao.pas` (`PR_SaldoPrevisto`, `PR_SaldoSuperiorPrevisto`), `Forms And Units/CONTABIL/FuncoesContabil.pas` (`FC_SaldoMVTOContabil`), `u_menucontabil.pas` (item "Previsão e Realização de Despesas Contábil"), `Resources/Permissoes/PERMISSOES.xml` (item 169); banco local (engepad e demo), só leitura.
- **Situação:** decisões aprovadas em 12/12/2026 ("todas ok"; na 7, "% realizado" = sim).

## Como o desktop faz

- Menu Contabilidade > "Previsão e Realização de Despesas Contábil" (`u_menucontabil.pas:496`), que confere 169.02 (169 - Previsão e Realização de receitas e despesas > Relatórios). A 169.01 (Lançamentos) não é usada aqui. O "Relatório Trimestral Previsto x Realizado" (`u_TrimestralPrevistoRealizadoContabil.pas`) usa a mesma 169.02, mas é outra tela.
- Filtros (`.dfm`): empresa (todas, sem conferir a liberação), exercício e competência (com "Aberto"/"Encerrado"), "Data lançamento" (de/até: só habilita os campos, não entra em cálculo nenhum — `.pas:497`), cenário (ao abrir e ao trocar empresa/ano: o último cenário da empresa no ano — `CarregaCenario`, `.pas:459`), Analítico/Sintético, exibir saldo zero, código reduzido, código contábil, "Listar todos os itens da Previsão", "Informações adicionais" (texto livre impresso no fim) e "Adicionar coluna do cenário" (mês/ano padrão = competência + 2 meses e o mesmo cenário se for do mesmo ano — `PreencheProxMes`, `.pas:726`).
- Contas (`RelatorioPrevisto`, `.pas:754`): `contabil_saldos` da competência + `plano_financeiro` (TIPO_CONTA = 'R' e TOTAL_RESULT = 'S') + `plano_contabil` + `cenario_previsao`, todos ligados pelo **código reduzido**. Só aparecem as contas com previsão no cenário e saldo gravado na competência: uma despesa realizada sem previsão não aparece.
- Previsto: analítica = valor do mês no cenário; sintética = soma das contas do plano financeiro com o código começando pelo dela, receita soma e despesa subtrai, só as que totalizam no resultado (todas com "Listar todos") — `u_dm_previsao.pas:1336`.
- Realizado: movimento só do mês, crédito − débito. Competência aberta: `ApurarSaldoContabil` (`.pas:138`) **regrava `contabil_saldos`** com o movimento do mês a cada emissão. Encerrada: lê os lançamentos sem os de encerramento (`TIPO_LANCAMENTO <> 'E'`; `BuscaSaldoRealizado`, `.pas:371`); a função de saldo `FC_SaldoMVTOContabil` exclui apuração e encerramento ('A' e 'E') nas contas de resultado.
- Diferença (script do relatório, regra de 13/03/2026): despesa = |previsto| − |realizado|; receita = |realizado| − |previsto| (positivo = favorável). Valores em módulo com D/C ao lado.
- Saldo final: soma das contas de nível 1 (previsto: receita + / despesa −; realizado: C + / D −) e a diferença total sempre em módulo (perde o sentido favorável/desfavorável).
- Coluna do cenário: a previsão de outro mês/cenário e o quadro "Valor previsto mm/aaaa", "Diferença a compensar" (= realizado total, regra de 12/08/2025) e "Saldo a ser rateado" (valor previsto + diferença quando os dois estão do mesmo lado D/C, senão a subtração).
- Código sem efeito: soma e subtração de contas de `contabil_parametros` (`frxDBDadosCheckEOF`, `.pas:636`) calculadas e nunca impressas.

## Revisão do banco

- `cenario_previsao`: PK `ID`, únicas `(FILIAL, CENARIO, ID_CONTA, ANO)` e `(CENARIO, ID_CONTA)`, chaves estrangeiras para `cenarios` e `plano_financeiro` (sem órfãos possíveis); valores `float(10,2)`.
- `contabil_saldos`: única `(FILIAL, LIG_ID_CONTA, EXERCICIO, COMPETENCIA)`. Não é usada pela web neste relatório.
- `contabil_lote`/`contabil_lote_mvto`: os índices e vínculos já revistos no Balancete.
- Nenhuma alteração de estrutura: a tela só lê. Nenhum script de banco.
- Bases locais (engepad e demo) sem cenário com movimento contábil: dados de teste gerados no demo (`demo/dados/previsto_realizado.js`, empresa 12). Na engepad, das 190 contas com o mesmo código reduzido nos dois planos, só 88 têm a mesma estrutura (a engepad não usa a contabilidade, mas a ligação pelo reduzido depende de os planos estarem alinhados).

## Decisões aprovadas

1. Tela Contábil > "Previsão e realização" (`accounting/forecast_actual`), no padrão do Balancete: filtros na tela, grid em árvore (recuo pela estrutura, sintéticas em destaque), saldo final, exportação XLSX/CSV/PDF com todos os registros. Sem seleção, filtro avançado, colunas escolhidas e prévia (relatório). O clique numa conta analítica abre o razão dela na competência (166.01).
2. Filtros: empresa (só as liberadas), competência com o selo da situação, cenário (os da empresa e os de todas as empresas; padrão = último do ano), analítico/sintético, contas zeradas, previsto das sintéticas (só os itens do resultado / todos), código reduzido e código contábil. (a) "Data lançamento" sai.
3. (a) Contas: todas as de resultado do plano contábil com previsto ou realizado (todas com "contas zeradas"), também as sem previsão; continuam de fora as que o plano financeiro marca para não totalizar no resultado.
4. Realizado calculado na hora, sem gravar (nada de `contabil_saldos`); competência não encerrada = provisório; sem os lançamentos de apuração e de encerramento (A e E).
5. (a) Previsão e conta contábil ligadas pelo código reduzido, como no desktop.
6. Previsto como no desktop, reaproveitando a regra das sintéticas dos Cenários.
7. Valores pela natureza (positivo do lado da conta); diferença por conta com a regra de 13/03/2026 (positivo = favorável, verde/vermelho); saldo final com a diferença **com sinal**; (a) coluna "% realizado".
8. Coluna de outro mês/cenário e quadro do rateio com os padrões do desktop; (a) "Diferença a compensar" = realizado total (regra de 12/08/2025). "Informações adicionais" saem no PDF, não são gravadas (ficam na sessão).
9. Permissão 169.02 (abre e exporta), conferida também na API; sem código novo nem alteração no `PERMISSOES.xml` (o item 169 já existe). Grupo 169 em `permissoes_grupos()`.
10. Fica de fora: a soma de `contabil_parametros` (não aparecia) e a gravação de `contabil_saldos`.
11. Outra etapa: Relatório trimestral previsto × realizado (apaga e regrava `contabil_saldos` e grava `previsao_realizado_diferenca`) e "Planejamento e Realização em Publicidade".
12. Ramo `tarefa/previsto-realizado-contabil` a partir de `tarefa/resumo-balancete` (serviços do Balancete): mesclar depois de api #109/#112 e saxweb3.0 #106/#109.
13. Dados no demo, testes (API e de tela), post na wiki, novidade e artefato.

## Implementação

- API: `services/contabil/previsto_realizado.js` (cálculo), `controllers/contabil/previsto_realizado.js` (169.02, 403/422), `routes/contabil/previsto_realizado.js` (`GET /contabil_previsto_realizado`, `/opcoes`, `/cenarios`), teste `test/contabil/previsto_realizado.test.js`.
- Front: `Accounting\Forecast_actual` (tela e exportação), `accounting/forecast_actual/{index,relatorio_pdf}.php`, `public/dist/js/accounting/forecast_actual/index.js`.
- Ao abrir, se a empresa do login não tiver cenário (nem de todas as empresas), a tela abre na primeira empresa liberada que tenha.
- Uma conta analítica com realizado e previsto zero (sem linha no cenário ou com zero) é marcada "sem previsão" e contada no aviso.

## Pendências

- Relatório trimestral previsto × realizado e Planejamento e realização em publicidade (outra etapa).
