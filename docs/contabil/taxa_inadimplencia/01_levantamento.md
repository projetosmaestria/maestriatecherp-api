# Taxa de inadimplência no SAX Web — levantamento e decisões

- **Data:** 12/12/2026
- **Pedido:** "migre a Taxa de Inadimplência para o saxweb"
- **Chamado:** sem chamado (Melhoria interna)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/u_relTaxaInadimplencia.pas` e `.dfm`, `Forms And Units/u_menucontabil.pas` (linha 726, sem conferência de permissão); histórico do git (chamados 42980, de 2023, e 42810, de 2025, ALAC); bancos locais (engepad e demo), só leitura.
- **Situação:** decisões aprovadas em 12/12/2026 (todas, com as opções recomendadas: 1a, 4a, 5a, 8a, 10a).

## Como o desktop faz

- Menu Contábil > Contabilidade > Taxa de Inadimplência (`TFRM_RelTaxaInadimplencia`), feito sob medida para o ALAC.
- Filtros: mês inicial e mês final (padrão: os últimos 12 meses). "Filtrar" monta uma linha por mês; o Excel sai por automação OLE.
- Colunas de cada mês:
  - **Condomínio / Publicidade / Total**: lançamentos contábeis a débito na conta 13 no mês; a empresa 1 entra como condomínio e qualquer outra como publicidade (linhas 315–334).
  - **Faturamento 12 meses**: a mesma soma nos 12 meses *anteriores* ao mês, sem ele (341–357).
  - **Vencido 12 meses**: títulos a receber com `VALOR_PAGO = 0`, competência entre o início da janela e o mês e vencimento até o mês, só das empresas 1 e 2 (360–386).
  - **Taxa** = vencido 12 meses ÷ faturamento 12 meses × 100.
  - **Vencido total**: títulos sem pagamento com vencimento até o mês, de qualquer competência (388–409).
  - **Média** = vencido total ÷ (faturamento 12 meses ÷ 12) × 100 (425–428).
- Só aparecem os meses com `contabil_saldos` STATUS E da conta 13.
- Sem permissão, sem menu de contexto, sem relatório especial e sem parâmetros `ZCAD_*`.

### Defeitos do desktop (só registrados)

1. Conta 13 e empresas 1 e 2 fixas no código (no engepad a conta 13 é "ICMS").
2. Mês sem saldo encerrado não aparece.
3. O vencido usa a situação de hoje (`VALOR_PAGO = 0`): a taxa de um mês antigo muda a cada consulta, e título com pagamento parcial fica fora.
4. Janelas desencontradas: faturamento em 12 meses sem o mês, vencido em 13 meses com ele.
5. "Vencimento até o mês" inclui títulos do mês corrente que ainda não venceram.
6. Títulos agrupados não são descontados; não há filtro de empresa liberada.
7. Coluna "Código" é só um contador, "Visualizar" não faz nada, "Média" não explica a conta.

## Decisões aprovadas

1. **Faturamento** (a): contas configuradas por empresa no parâmetro novo `empresa_parametros.inadimplencia_contas_faturamento` (Empresas > Parâmetros da empresa > "Contábil: taxa de inadimplência"), códigos reduzidos separados por vírgula; conta sintética soma as analíticas abaixo dela. Lançamentos a débito nessas contas, **pela competência do lote** (sem os lotes de apuração e de encerramento). Empresa sem contas aparece com faturamento zerado e um aviso. Só vale no SAX Web.
2. **Empresas**: uma ou várias, só as liberadas ao usuário; uma coluna de faturamento por empresa mais o total; o vencido soma as empresas escolhidas.
3. **Meses**: todos os do período (até 36), calculados na hora; mês não encerrado em alguma empresa sai como provisório. Nada é gravado.
4. **Janela** (a): os 12 meses que terminam no mês da linha, no faturamento e no vencido.
5. **Vencido** (a): posição no fim de cada mês — vencimento até o fim do mês (ou até ontem, no mês corrente) e sem pagamento até o fim do mês; sem títulos agrupados (`AGRUP_DESTINO = 0`).
6. **Vencido 12 meses**: pela competência do título (`MM/AAAA`) dentro da janela; sem competência válida, vale o mês do vencimento.
7. **Percentuais**: "Taxa" com o mesmo cálculo; "Média" passa a "Vencido total ÷ faturamento médio (%)", explicada na tela e na wiki.
8. **Permissão** (a): 169.02 (169 - Previsão e Realização de receitas e despesas > Relatórios). A janela de títulos exige também a 102.01 (Recebimentos > Consultar) e segue as restrições de visualização de Recebimentos.
9. **Recursos**: filtros na tela (empresas, mês inicial e final, guardados na sessão), exportação XLSX/CSV/PDF, clique no faturamento abre o Relatório razão do mês, clique no vencido abre os títulos (até 2.000), celular a partir de 390 px. Sem seleção, colunas, filtro avançado, prévia e "Mais ações" (é um relatório).
10. **Gráfico** (a): linha com a taxa mês a mês acima da grid, pontos provisórios em destaque.
11. **Desktop**: não alterado; entra só a versão do script da coluna nova.
12. **Entrega**: ramo `tarefa/taxa-inadimplencia` a partir de `tarefa/demonstrativo-anual-condominio`; dados fictícios no demo (`demo/dados/taxa_inadimplencia.js`), testes, post na wiki, novidade e item d030 no artefato.

## Implementação

- Banco: `scripts_banco/script_taxa_inadimplencia.sql` (coluna nova em `empresa_parametros`) e `versao_sax/script_taxa_inadimplencia.sql`.
- API: `services/contabil/taxa_inadimplencia.js`, `controllers/` e `routes/contabil/taxa_inadimplencia.js` (`GET /contabil_taxa_inadimplencia`, `/opcoes`, `/titulos`); parâmetro no catálogo (`utils/parametros_catalogo.js`, formato `contas_contabeis`) validado e conferido no plano de contas em `controllers/parametro/parametros_sistema.js`.
- Front: `accounting/delinquency_rate` (controller `Accounting/Delinquency_rate.php`, view, relatório PDF e `public/dist/js/accounting/delinquency_rate/index.js`).

## Pendências

- Tela "Condomínio e Publicidade a Receber" (d033), com as mesmas empresas fixas: fica para depois.
