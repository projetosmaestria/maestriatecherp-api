# Planejamento e realização em publicidade no SAX Web — levantamento e decisões

- **Data:** 12/12/2026
- **Pedido:** "migre o planejamento e realização em publicidade"
- **Chamado:** sem chamado (Refatoração)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/u_PlanejamentoRealizacaoPublicidade.pas` e `.dfm` (TFRM_PlanejamentoRealizacaoPublicidade), `u_menucontabil.pas:710`, `FuncoesContabil.pas` (`GetUltimaCompetenciaEncerrada`, linha 439; `GetSaldoPublicidadeAcumuladoAnterior`, linha 458), `u_ApuracaoResultados.pas:461`, `Resources/Permissoes/PERMISSOES.xml` (item 169); banco local (engepad e demo), só leitura.
- **Base:** as telas "Previsão e realização" (`01_levantamento.md`) e "Previsão e realização trimestral" (`02_trimestral.md`), cujo cálculo do realizado é reaproveitado.
- **Situação:** decisões aprovadas em 12/12/2026 ("todas ok"; 1, 4, 8, 12 e 14 na opção a).

## Como o desktop faz

- Menu Contabilidade > "Planejamento e Realização em Publicidade" (`u_menucontabil.pas:710`), conferindo 169.02.
- Filtros: empresa, ano e "até a competência" (a última encerrada — `GetUltimaCompetenciaEncerrada`).
- Seleção das contas: duas listas (receitas e despesas) gravadas em `contabil_publicidade` (FILIAL, ID_CONTA, DEB_CRE), apagando e incluindo de novo, sem transação.
- Saldo anterior: digitado na tela e gravado em `contabil_competencia.SALDO_ACUMULADO_PUBLICIDADE` da competência 12 do ano anterior (`GetSaldoPublicidadeAcumuladoAnterior`).
- Valores: `contabil_saldos` com situação E (gravados pela apuração, `u_ApuracaoResultados.pas:461`, com o movimento do mês em valor absoluto).
- Saída: botão Excel com CONTA, D/C, DESCRIÇÃO, CÓDIGO, JAN a DEZ e TOTAL, blocos de receitas e despesas, saldo do mês e saldo acumulado. "Visualizar" não faz nada (o `.fr3` não existe).

### Defeitos do desktop (só registrados; decisão 14a)

1. A consulta das despesas traz todas as contas de natureza D (`.pas:578`): a seleção das despesas é ignorada.
2. Os valores entram pela ordem das linhas, não pelo mês (`.pas:528`): mês sem movimento desloca os seguintes.
3. Usa `contabil_saldos` em valor absoluto (sem sinal; estorno vira despesa) e o mês aberto fica zerado.
4. Os totais somam só as contas de nível 2.
5. A conta 134 é fixa como recuperação de despesa; códigos lidos com 3 dígitos; empresa fixa 2 em um trecho.
6. O cabeçalho da planilha mostra a empresa do login, não a escolhida.
7. O TOTAL da linha do acumulado soma os acumulados dos meses.
8. Sem a competência 12 do ano anterior, o saldo anterior digitado se perde sem aviso.
9. "Visualizar" não faz nada; o form fecha depois do Excel; a seleção é gravada sem transação.

## Decisões (aprovadas em 12/12/2026)

1. **(a)** Tela em Contábil e Escrita > Contabilidade > "Planejamento e realização em publicidade" (`accounting/advertising_fund`): relatório com o botão "Contas da publicidade" para marcar as contas da empresa. Sem seleção na grid, escolha de colunas, filtro avançado nem prévia (relatório).
2. Filtros: empresa (só as liberadas ao usuário), ano, até a competência (padrão: a última encerrada do ano, ou o mês atual), contas todas/totalizadoras/operacionais, contas zeradas e busca de conta.
3. Só as contas marcadas aparecem, inclusive as despesas (corrige o defeito 1).
4. **(a)** Cada receita marcada pode ser "recuperação de despesa": coluna nova `contabil_publicidade.RECUPERACAO` (S/N, padrão N). O desktop não conhece a coluna e volta a N ao regravar.
5. Realizado calculado na hora pelos lançamentos (sem os lotes de abertura e encerramento), pela natureza e com sinal; competência aberta = provisório; sintética soma as analíticas; não usa `contabil_saldos`.
6. Saldo do mês = receitas + recuperações − despesas, contando cada conta analítica uma vez só (sintética e analítica marcadas juntas não somam em dobro).
7. Saldo acumulado = saldo anterior + saldos dos meses; o Total da linha do acumulado é o acumulado do último mês (corrige o defeito 7).
8. **(a)** Saldo anterior editável e gravado como no desktop, em `contabil_competencia.SALDO_ACUMULADO_PUBLICIDADE` da competência 12 do ano anterior; sem ela, aviso na tela e 422 ao gravar. Auditoria no histórico da publicidade da empresa.
9. Colunas: conta, janeiro a dezembro (na tela, só os meses até a competência; na exportação, os seguintes em branco) e total; blocos Receitas e Despesas, depois Saldo do mês e Saldo acumulado.
10. Exportação: XLSX no layout do desktop com a empresa escolhida, CSV e PDF na horizontal.
11. O clique numa conta analítica abre o razão dela de janeiro até o fim da competência (166.01).
12. **(a)** 169.02 para ver e exportar; 169.01 (Lançamentos) para gravar as contas e o saldo anterior. Sem código novo e sem mudança no XML do desktop.
13. Script `script_contabil_publicidade.sql`: repetidos removidos, chave única (FILIAL, ID_CONTA), órfãos → NULL e a coluna nova; gravação em transação, com auditoria, histórico na tela e Log de usuário.
14. **(a)** Defeitos do desktop só registrados.
15. Ramo `tarefa/publicidade-contabil` a partir de `tarefa/previsto-realizado-trimestral`; dados do demo (fundo de promoção na empresa 12), testes, post da wiki `saxweb-planejamento-e-realizacao-em-publicidade` e novidade.

## Revisão do banco

- `contabil_publicidade` (`_principal`): ID (chave), FILIAL, ID_CONTA, DEB_CRE, sem índice além da chave. Tabela vazia nas bases locais (engepad e demo). Sem chave estrangeira (o desktop grava 0); a API valida empresa, conta e natureza ao gravar (422 com a lista).
- `contabil_competencia.SALDO_ACUMULADO_PUBLICIDADE` decimal(10,2): já usada pelo desktop; o script só a cria se faltar.
- Script `scripts_banco/script_contabil_publicidade.sql` e versão do desktop `scripts_banco/versao_sax/script_contabil_publicidade.sql` (versao_script_sax 4.4.0.5, id 3433).

## Implementação

- API: `services/contabil/publicidade.js`, `controllers/contabil/publicidade.js`, `routes/contabil/publicidade.js` (`GET /contabil_publicidade`, `/opcoes`, `/contas`; `PUT /contas`, `/saldo_anterior`), testes em `test/contabil/publicidade.test.js`, dados do demo em `demo/dados/publicidade.js`.
- Front: `Accounting\Advertising_fund` (tela e exportação), `accounting/advertising_fund/index.php` e `relatorio_pdf.php`, `public/dist/js/accounting/advertising_fund/index.js`.
