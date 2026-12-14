# Balancete no SAX Web — levantamento e decisões

- **Data:** 11/12/2026
- **Pedido:** "Migre o balancete para o saxweb"
- **Chamado:** sem chamado (Refatoração)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/forms_relatorio/u_relBalanceteContabil.pas` e `.dfm`, `RELATORIO/arquivos_de_relatorio/relatorioBalanceteContabil.fr3`, `CONTABIL/FuncoesContabil.pas`, `u_menucontabil.pas`; banco de testes local (engepad) e demo, só leitura.
- **Situação:** decisões aprovadas em 11/12/2026 (todas; na 4, a opção a; na 6, todas as correções).

## Como o desktop faz

- Menu Contabilidade > Balancete (`u_menucontabil.pas:468`), com a permissão **167.01 – Relatório Balancete / Visualizar**, a única função do item 167 no `PERMISSOES.xml`.
- Filtros: empresa (padrão: a do login, `ZCAD_EMPRFILIAL`), ano, mês, Mensal ou Anual, Analítico ou Sintético, tipo de conta (`<Todos>`, Ativo, Passivo, Resultado, "Patrimônio Líquido" = A + P, Compensação), "Exibir código reduzido da conta" (marcado), "Ignorar lançamentos da apuração" (marcado) e "Exibir contas com movimento = 0 (zero) mas que tenham Saldo" (desmarcado).
- Mensal (`.fr3`, `MasterData1OnBeforePrint`): saldo anterior de `contabil_saldos` do mês anterior; débitos e créditos do mês em `contabil_lote_mvto` × `contabil_lote` (todos os lotes); sintética = soma das analíticas com `COD_CONTABIL LIKE 'código%'`; conta de resultado com saldo anterior zero; saldo atual = anterior − débitos + créditos, com D/C.
- Anual (`MasterData2OnBeforePrint`; Excel em `btnExcelClick`): saldos gravados (`contabil_saldos`) só das competências encerradas, um por mês, e o total.
- Efeitos escondidos: "Visualizar" num mês em aberto **apaga e regrava** `contabil_saldos` do mês (`ApurarSaldos`, linhas 543–661, sem transação); `FC_CompetenciaEncerrada` **cria** a competência quando não existe.
- Defeitos: saldo anterior do anual fixo em zero ("REFAZER SQL"); total do Excel anual soma o último mês duas vezes; `REL_BALANCETE` ignorado (filtro comentado); o relatório soma todos os lotes e a apuração só os do status da competência; plano sem filtro de empresa; sem estrutura da empresa (`contabil_estrutura` só tem FILIAL 0 na engepad) o relatório diz "ANUAL" e imprime como mensal; `TIPO_CONTA` tem o valor `L` (patrimônio líquido), que o filtro não usa.

## Revisão do banco

- `contabil_saldos`: chave única (FILIAL, LIG_ID_CONTA, EXERCICIO, COMPETENCIA); vazia na engepad; sem órfãos.
- `contabil_lote` e `contabil_lote_mvto`: os índices de que o balancete precisa (lote por FILIAL/EXERCICIO/COMPETENCIA, lançamentos por conta de débito e de crédito) já estão no `scripts_banco/script_contabil_lote.sql` (tela de Lotes); a engepad local ainda não o recebeu. Nenhum script novo.
- A engepad não tem lançamento contábil: os números foram conferidos no demo.

## Decisões (aprovadas em 11/12/2026)

1. Escopo: só o Balancete (167). "Resumo balancete" e "Cadastro contas p/ resumo do balancete" ficam para outra etapa.
2. Tela de relatório no padrão (filtros no topo, árvore de contas na grade; mensal e anual), sem caixa de seleção, prévia, escolha de colunas, filtro avançado e "Mais ações"; com filtros salvos, Limpar, Ajuda e Exportar.
3. Cálculo na API: `GET /contabil_balancete` (e `/opcoes`), com consultas agrupadas.
4. **Opção a**: só leitura. Saldo anterior = saldo gravado na última competência encerrada antes do período + lançamentos depois dela (a regra do Relatório razão). Nada é gravado.
5. "Ignorar lançamentos da apuração" vira "Acumular o saldo das contas de resultado": marcado, as contas de resultado levam o saldo anterior; desmarcado (padrão, como o relatório impresso do desktop), partem do zero.
6. Correções, todas: (a) anual com o saldo acumulado de cada mês e o total = saldo do último mês; (b) meses em aberto calculados e marcados; (c) só as contas marcadas para o balancete; (d) todos os lotes da competência; (e) sem estrutura da empresa, a de FILIAL 0, e sem nenhuma, mensal; (f) a web não cria competência. Também: sintética soma só as contas com o código dela seguido de separador; tipo de conta com Patrimônio líquido (`L`) e "Patrimoniais" (A, P e L).
7. Totais no rodapé: débitos, créditos e a diferença (destacada quando não fecha), mais o movimento em contas fora do balancete.
8. Exportação XLSX, CSV e PDF no servidor, com a 167.01.
9. Permissão 167.01, sem código novo; a API confere de novo.
10. Só as empresas liberadas ao usuário.
11. Clique na conta analítica abre o razão dela na competência (o Relatório razão já existe na web; a tela de lançamentos fica no menu da linha).
12. Competências: "Balancete desta competência" no "Mais ações".
13. Parâmetros: só a empresa padrão; nada no catálogo.
14. Índices: já cobertos pelo `script_contabil_lote.sql`.
15. Dados no demo, teste de tela, post da wiki, novidade e artefato.

## Pendências

- Comparar com o desktop numa base com lançamentos contábeis.
- Resumo balancete e Cadastro de contas para o resumo (outra etapa).
