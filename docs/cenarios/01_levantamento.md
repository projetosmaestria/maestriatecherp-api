# Financeiro > Cenários no SAX Web: levantamento e decisões

- Data: 06/12/2026
- Pedido: "migre a opção cenários do financeiro para o saxweb"
- Fontes: desktop `../newsax` (ramo develop), base de testes local (engepad, só leitura) e as 117 bases do servidor de
  testes 241 (só leitura, contagens; nenhum dado de cliente copiado).
- Situação: **aprovado em 06/12/2026** ("aprovado o plano"; sem chamado, migração de tela).

## O que o desktop faz

| Parte | Fonte | Resumo |
|---|---|---|
| Menu | `Forms And Units/u_menufinanceiro.pas:949` | Financeiro > Cenários > Cenários abre `TFRM_ConsultaCenario` (sem conferir permissão). Árvore de permissões: 168 Cenários, 169 Previsão e realização, 170 Relatório comparativo (`FINANCEIRO-TREEVIEW.TRV:92-94`). |
| Consulta | `FINANCEIRO/forms_consulta/u_consultacenario.pas` | Grid com código, descrição, ano, empresa, centro de custo, projeto, atividade e teto; embaixo, as contas do cenário com os 12 meses. Botões Novo, Alterar, Excluir, Previsão e Rel. previsto x realizado; menu "Duplicar cenário" e, nas contas, "Excluir esta conta". |
| Excluir | `u_consultacenario.pas:128-182` | Confere a permissão **114.03** (Bancos > Alterar, defeito); avisa se há valores; apaga `cenario_previsao` e depois `cenarios` sem transação. |
| Cadastro | `FINANCEIRO/forms_cadastro/u_cadastrocenario.pas:84-322` | Empresa, ano (padrão: o atual), descrição, centro de custo, projeto/atividade (só com o módulo de projetos; a atividade tem que ser do projeto), teto de gastos. Empresa obrigatória só sem centro, projeto e atividade; com `EXIGIR_EMPRESA`, vem a do login. Repetição: sem teto, um por centro de custo + ano + empresa; com teto, a inclusão procura entre os **sem** teto e a alteração entre os **com** teto (defeito). Ao incluir, grava uma previsão zerada para cada conta ativa e de resultado (`TOTAL_RESULT = 'S'`); ao duplicar, copia os valores. Log com o que mudou. |
| Previsão | `FINANCEIRO/forms_consulta/u_consultaprevisao.pas`, `data_module/u_dm_previsao.pas:768-983`, `controller/uPrevisaoCenario.pas` | Grade editável dos 12 meses nas analíticas; sintéticas em vermelho, com a soma das analíticas de resultado abaixo delas (receita soma, despesa subtrai), gravada ao salvar. Filtro por tipo de conta (A/P/R) e "Listar todas"; "Replicar valor para os meses seguintes"; "Atualizar contas" inclui **todas** as contas ativas (o incluir usa só as de resultado: defeito); exportar Excel. |
| Parâmetros | `u_consultaprevisao.pas:378`, `u_dm_cenario.pas:125`, `u_cadastrocenario.pas:440` | `EXIBIR_CONTASRESULTADOCENARIO` (sistema: só contas de resultado), `EXIGIR_EMPRESA` (sistema). `ATIVAR_TETO_GASTOS` é lido pela API no teto de gastos (`services/financeiro/teto_gastos.js`). |
| Permissões | `Resources/Permissoes/PERMISSOES.xml` (168) | 168 tinha uma função só, ".01 Acessar". |

## Revisão do banco (06/12/2026)

- `principal.cenarios`: PK `CODIGO`; sem índice além da PK. `principal.cenario_previsao`: PK `ID`, único
  `IDX_CENARIO_CONTA (FILIAL, CENARIO, ID_CONTA, ANO)`, FK `CENARIO → cenarios` e `ID_CONTA → plano_financeiro`
  (corrigida pelo 4.3.6.5). Valores em `float(10,2)` (limite de 99.999.999,99; precisão de float — mantido, o desktop
  lê como Float).
- 241: 25 bases com cenários (90 cenários, 35.986 previsões); 1 cenário de teto; nenhum com projeto; 178 contas
  repetidas no mesmo cenário (todas com uma linha zerada); 30.254 previsões com `ANO = 0`; 44 previsões de conta que
  não existe (bases sem o 4.3.6.5); 4 bases antigas sem `ID_PROJETO`, `ID_ATIVIDADE` e `TETO_GASTOS` (sem cenários).
- engepad local: tabelas com a estrutura atual, nenhum cenário.

## Decisões (aprovadas em 06/12/2026)

1. Listagem no padrão (Fornecedores): filtros na tela (busca, ano, empresa, centro de custo, teto Sim/Não), colunas,
   filtro avançado, exportar XLSX/CSV/PDF, seleção múltipla. Menu Financeiro, ao lado de DRE e Fluxo de caixa.
2. Cadastro e previsão numa página: "Dados do cenário" + "Previsão mensal" (plano em árvore, 12 meses editáveis nas
   analíticas, sintéticas calculadas, totais de receita, despesa e resultado), "Replicar para os meses seguintes",
   "Repetir o valor no ano", filtro de tipo de conta e "Listar todas", histórico.
3. Prévia lateral leve (opção a): totais por mês, dimensões e maiores receitas/despesas.
4. Mais ações: Duplicar cenário, Atualizar contas do plano; "Remover conta" na previsão. Previsto x realizado entra
   com o relatório 169.
5. Permissão 168: .01 Consultar (era "Acessar"), .02 Novo, .03 Alterar (inclui lançar a previsão), .04 Excluir,
   .05 Relatórios — script na API e `PERMISSOES.xml` do desktop.
6. Repetição: sem teto, um por empresa + ano + centro de custo (como o desktop); com teto, um por empresa + ano +
   centro + projeto + atividade entre os de teto. 422 com o código do existente.
7. Exclusão em transação, com aviso quando há valores; permissão 168.04 (não a 114.03).
8. Incluir e "Atualizar contas" com o mesmo critério: contas ativas e de resultado.
9. Visibilidade: só cenários das empresas liberadas; o de "Todas" (FILIAL 0) para todos.
10. Parâmetros no catálogo, assunto "Financeiro: cenários e teto de gastos" (nível sistema):
    `EXIBIR_CONTASRESULTADOCENARIO`, `EXIGIR_EMPRESA`, `ATIVAR_TETO_GASTOS`.
11. Banco: `scripts_banco/script_cenarios.sql` (repetidas, empresa/ano da previsão, chave única por cenário e conta,
    índice, colunas das bases antigas, permissões).
12. Fora desta tarefa: relatórios Previsto x realizado (169), Comparativo de cenários (170) e Previsto x realizado
    por centro de custo.

## Diferenças em relação ao desktop

- Sintéticas: a soma usa as analíticas cujo código contábil começa com o da sintética **seguido de ponto** (o
  desktop usava só o prefixo, o que juntaria "03.1" com "03.10"); na leitura a soma é recalculada, não lida.
- Duplicar grava a previsão com a empresa e o ano do novo cenário (o desktop copiava os do original).
- Alterar a empresa ou o ano do cenário acerta as mesmas colunas na previsão.
- Valor acima de 99.999.999,99 num mês é recusado (limite da coluna).
