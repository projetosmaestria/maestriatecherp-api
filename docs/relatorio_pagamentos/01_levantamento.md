# Relatório de pagamentos (386) no SAX Web

Levantamento do desktop e decisões aprovadas em 11/12/2026 (sem chamado: refatoração).

## Origem no desktop

- Tela: `TForm_RelPagamentos` em `FINANCEIRO/RelPagamentos.pas`, modelos `relatorioPagarAnalitico*.fr3`.
- Menu: Financeiro > Relatório Gerencial > Relatório de pagamentos (`Permissao('386','01')`).
- Permissão: 386 - Relatório de pagamentos, só a função `.01 Visualizar`.
- Tabelas: `${DB_PREFIX}_financeiro.ct_pagar` (títulos), `ct_rateio` (rateio por plano/centro/projeto), `tip_rece`,
  `contas_cheques`/`che_emit`/`ct_mvto` (cheques emitidos); `_principal.plano_financeiro`, `centro_custo`, `empresas`,
  `series`, `parametros`; `_publico.cad_forn`, `bancos`, `cad_vend` (comprador), `cad_ativ`, `projeto`, `projeto_atividades`.

### Regras levantadas

- Tipos Sintético e Analítico; totalizar por fornecedor, centro de custo, plano financeiro, centro/plano, tipo de
  pagamento, vencimento, data de pagamento, comprador, empresa, projeto, projeto/atividade e nenhum.
- Situações: pagos, pendentes e perdidos; datas de vencimento, pagamento, lançamento, competência e perda;
  "Retroativo" (posição em uma data).
- Títulos agrupados: "Gerados" = `AGRUP_DESTINO` nulo/0; "Originadores" = `AGRUP_ORIGEM` nulo/0.
- Nome do fornecedor pelo parâmetro `EXIBIR_NOME_CLI_FOR`; empresas por `EXIBIR_NOME_FILIAL`.
- Opções de impressão: dados bancários/PIX do fornecedor, histórico, crédito do fornecedor e cheques a pagar.

### Defeitos encontrados no desktop (não reproduzidos)

1. A ligação com `usuario_filial` foi acrescentada a outra consulta (`ZQUERY7`): a restrição de empresas nunca valia.
2. `relatorioPagarSintetico.fr3` não existe: a impressão do sintético novo falha.
3. A impressão em FastReport não calcula juros nem multa dos títulos em aberto.
4. As permissões 143.07/162.01 (origem do título) e a lista de fornecedores do colaborador não são aplicadas.
5. O filtro "Atividade" filtra pela atividade do cadastro do fornecedor (não pela atividade do projeto).
6. A faixa de valores obriga o tipo Analítico.

## Revisão do banco (base de testes, só leitura)

- `ct_pagar` (49.389 títulos) tem índices em todas as colunas filtradas (FILIAL, FORNECEDOR, VENCIMENTO, DATA_PGTO,
  DATA_LANCAMENTO, CENTRO_CUSTO, DEPART, TIPO_PAGAMENTO, COMPRADOR, AGRUP_ORIGEM, AGRUP_DESTINO, ID_PROJETO).
- Plano financeiro: 11 títulos com plano inexistente e 27 sem plano (entram no relatório; o órfão aparece pelo código).
- `ct_rateio` de pagar: 1.451 linhas em 981 títulos; 74 linhas órfãs; 76 títulos com soma do rateio diferente do valor
  (o relatório divide na proporção das linhas, então o total do título se mantém).
- 112 cheques emitidos ligados a títulos.
- 20 títulos com valor pago negativo (desconto maior que o valor, com data de pagamento): somem das situações da
  listagem de Pagamentos; no relatório contam como pagos.
- Nenhum título em aberto tem desconto: no contas a pagar o desconto só é gravado na baixa.
- Sem alteração de estrutura: nenhum script de banco.

## Decisões aprovadas (11/12/2026)

1. Tela Financeiro > Relatórios gerenciais > Relatório de pagamentos (`financial/payments_report`), permissão 386.01.
2. Sintético e Analítico.
3. Totalizar por: os 12 do desktop, com projeto e projeto/atividade só com o módulo de projetos ativo.
4. Situação múltipla (pagos/pendentes/perdidos), padrão Pendentes.
5. Filtros na tela: situação, empresa, tipo de data + período, totalizar, tipo, tipo de pagamento e fornecedor; o resto
   no filtro avançado (catálogo de Pagamentos ampliado), com filtros salvos.
6. "Posição em" no lugar do Retroativo.
7. Juros e multa dos pendentes pelo serviço único (`services/financeiro/baixa/juros.js`), sem gravar; pagos com os
   gravados; perdidos sem juros; dias de atraso.
8. Colunas escolhidas, inclusive dados bancários/PIX, histórico, crédito do fornecedor e cheques; nome pelo
   `EXIBIR_NOME_CLI_FOR`, com troca na tela.
9. (9a) Rateio proporcional.
10. (10a) Visibilidade igual à listagem de Pagamentos: empresas liberadas, fornecedores do colaborador, 143.07/162.01 e,
    sem a 115.23, só os aprovados nas empresas com aprovação (o aprovador da alçada vê os da cadeia dele).
11. Planos fora do resultado desmarcado; títulos sem plano entram.
12. Exportação XLSX/CSV/PDF; acima de 1.000 linhas em segundo plano.
13. Ações: abrir título (115.01) e fornecedor (002.01); no sintético, o grupo abre Pagamentos filtrado.
14. Parâmetros: assunto "Financeiro: relatório de pagamentos" com `EXIBIR_NOME_FILIAL` e `EXIBIR_NOME_CLI_FOR`.
15. (15a) Ramo a partir de `tarefa/relatorio-recebimentos`, com o motor comum extraído
    (`services/financeiro/relatorio_titulos.js`); os pull requests dependem dos do relatório de recebimentos.
16. Entrega com catálogo de parâmetros, wiki, novidade, teste de tela, artefato e este levantamento. Sem mudança no desktop.

## Implementação

- API: `services/financeiro/relatorio_titulos.js` (motor comum aos dois relatórios: período, situações, empresas,
  filtro avançado, rateio, agrupamento, cache e resposta), `controllers/financeiro/relatorio_pagamentos.js`
  (+ `_filtros.js`), `routes/financeiro/relatorio_pagamentos.js` (`GET /relatorio_pagamentos`, `/opcoes`, `/filtros`),
  telas em `grid_preferencia` e `filtro_salvo`, assunto `relatorio_pagamentos` em `utils/parametros_catalogo.js`,
  teste `test/financeiro/relatorio_pagamentos.test.js`. O relatório de recebimentos passou a usar o motor comum.
- Front: `Financial/Payments_report.php`, `financial/payments_report/index.php`, `public/dist/js/financial/payments_report/`.
- "Posição em": o título pago depois da data aparece em aberto, sem o valor pago e sem o desconto (gravado na baixa), com
  juros e multa até a data; o perdido depois da data também aparece em aberto.
