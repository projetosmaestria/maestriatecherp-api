# Previsão e realização trimestral no SAX Web — levantamento e decisões

- **Data:** 12/12/2026
- **Pedido:** "migre o relatório trimestral previsto x realizado"
- **Chamado:** sem chamado (Refatoração)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/u_TrimestralPrevistoRealizadoContabil.pas` e `.dfm` (TFRM_TrimestralPrevistoRealizadoContabil), relatório `relatorioTrimestrePrevistoRealizadoContabil.fr3`, `u_menucontabil.pas:736` (item "Relatório Trimestral Previsto x Realizado"), `Resources/Permissoes/PERMISSOES.xml` (item 169); banco local (engepad e demo), só leitura.
- **Base:** a tela mensal "Previsão e realização" (`01_levantamento.md`), cujo cálculo é reaproveitado.
- **Situação:** decisões aprovadas em 12/12/2026 ("todas ok"; 1, 2 e 11 na opção a).

## Como o desktop faz

- Menu Contabilidade > "Relatório Trimestral Previsto x Realizado" (`u_menucontabil.pas:736`), conferindo 169.02 (a mesma permissão do relatório mensal).
- Filtros (`.dfm`): empresa (todas, sem conferir a liberação), data inicial (a final é calculada: até 3 meses no mesmo ano — `TratarMesAno`, `.pas:757`; novembro e dezembro param em dezembro), cenário (o último da empresa no ano — `LocalizaCenario`, `.pas:663`). Mais de 3 meses: "É possível visualizar no máximo 3 meses" (`.pas:348`).
- Visualizar (`btnVisualizarClick`, `.pas:339`): `ListaMesAno` (`.pas:638`), `VerificarAbertos` e `ApurarPrevistoRealizado` (`.pas:107`).
  - `ApurarSaldos` (`.pas:176`) recalcula a competência aberta: **apaga todos os `contabil_saldos` do mês da empresa** (`.pas:195`), inclusive das contas patrimoniais, e grava de novo só as de resultado a partir do saldo do mês anterior.
  - `ApurarPrevistoRealizado` apaga e regrava `previsao_realizado_diferenca` do usuário (`.pas:118` e `.pas:151`): previsto do cenário, realizado de `contabil_saldos`, `DIFERENCA = previsto − realizado` e `PERC_ANALISE = 100`, centro de custo 0.
  - O acumulado do ano (`qrySaldosBeforeOpen`, `.pas:732`) soma `previsao_realizado_diferenca` do ano: só os meses que o usuário já calculou antes.
- Imprimir (`ImprimirRelatorio`, `.pas:611`) abre `relatorioTrimestrePrevistoRealizadoContabil.fr3`, que é uma cópia do balancete anual (não mostra o trimestral). Excel (`GerarExcel`, `.pas:406`) é a saída útil: meses agrupados no cabeçalho com previsto, realizado e diferença e o acumulado no ano.

### Defeitos do desktop (só registrados; decisão 11a)

1. O recálculo apaga todos os `contabil_saldos` do mês, inclusive das contas patrimoniais.
2. "Visualizar" imprime uma cópia do balancete anual.
3. Realizado zerado quando não houve apuração anterior (`contabil_saldos` vazio).
4. O acumulado do ano só soma os meses que o usuário já calculou.
5. `ApurarSaldos` com dezembro volta para janeiro do ano anterior (`.pas:180`: `iMesAnt := 01`), e a lista de meses não avança o ano ao passar de dezembro.

## Revisão do banco

- `cenario_previsao`: PK `ID`, únicas `(FILIAL, CENARIO, ID_CONTA, ANO)` e `(CENARIO, ID_CONTA)`, chaves estrangeiras para `cenarios` e `plano_financeiro`; valores `float(10,2)`. Já revisto na tela mensal.
- `previsao_realizado_diferenca`: tabela de trabalho do desktop por usuário. A web não lê nem grava.
- `contabil_saldos`: a web não lê nem grava (o realizado é calculado dos lançamentos).
- Nenhuma alteração de estrutura e nenhum script de banco: a tela só lê.

## Decisões aprovadas (12/12/2026)

1. (a) Tela própria em Contábil e Escrita > Contabilidade > "Previsão e realização trimestral" (`accounting/forecast_actual_quarterly`), reaproveitando o cálculo da previsão e realização. É relatório: sem seleção, colunas escolhidas, filtro avançado, prévia, histórico e auditoria.
2. (a) Mês inicial + atalhos do 1º ao 4º trimestre; até 3 meses no mesmo ano (novembro mostra 2, dezembro 1).
3. Filtros: empresa (só as liberadas), cenário (da empresa ou de todas; padrão = último do ano), contas Todas / Totalizadoras / Operacionais (padrão Todas), contas zeradas (zerada = previsto e realizado do ano zerados), código reduzido e busca por conta.
4. Mesmas regras de contas e de previsto da tela mensal: contas de resultado ligadas pelo código reduzido, sintéticas somando as analíticas, fora as que o plano financeiro marca para não totalizar no resultado.
5. Realizado calculado na hora, sem os lotes de apuração e de encerramento (A e E); competência aberta = provisória, por mês. Nada é gravado (nem `previsao_realizado_diferenca` nem `contabil_saldos`).
6. Colunas: em cada mês Previsto / Realizado / Diferença; depois "Acumulado no ano" (janeiro até o último mês mostrado) com Previsto, Realizado, Diferença e %. Diferença pela natureza da conta: positivo = favorável (verde), negativo = desfavorável (vermelho).
7. Totais de receitas, despesas e resultado por mês e no ano.
8. Exportação: XLSX com os meses agrupados no cabeçalho (como o Excel do desktop), CSV e PDF paisagem.
9. O clique numa conta abre o razão do período (166.01).
10. Só a permissão 169.02; sem código novo nem alteração no `PERMISSOES.xml`.
11. (a) Defeitos do desktop só registrados (lista acima), sem correção no desktop.
12. Centro de custo e percentual de análise vertical ficam de fora.
13. Ramo `tarefa/previsto-realizado-trimestral` a partir de `tarefa/previsto-realizado-contabil`; merge depois de api #115 e saxweb3.0 #111.
14. Dados no demo (condomínio e cenários 2026/2027 da tela mensal), testes, post na wiki `saxweb-previsao-e-realizacao-trimestral`, novidade e item d027 no artefato.

## Implementação

- API: `services/contabil/previsto_realizado_trimestral.js` (período, previsão e realizado do ano numa consulta cada, montagem por mês e acumulado), reaproveitando de `services/contabil/previsto_realizado.js` as contas de resultado, o previsto das sintéticas e o cenário da empresa; `GET /contabil_previsto_realizado/trimestral` e `/trimestral/opcoes` (169.02, 403/422); teste `test/contabil/previsto_realizado_trimestral.test.js`.
- Front: `Accounting\Forecast_actual_quarterly` (tela e exportação XLSX/CSV/PDF), `accounting/forecast_actual_quarterly/{index,relatorio_pdf}.php`, `public/dist/js/accounting/forecast_actual_quarterly/index.js`. No celular a grid mostra a conta e a diferença do ano; as demais colunas abrem pelo "+".
- Conta analítica com realizado no ano e previsto zero é marcada "sem previsão" e contada no aviso.

## Pendências

- Planejamento e realização em publicidade (outra tela).
