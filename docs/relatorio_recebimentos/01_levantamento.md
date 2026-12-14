# Relatório de recebimentos (375) no SAX Web

Levantamento do desktop e decisões aprovadas em 11/12/2026 (sem chamado: refatoração).

## Origem no desktop

- Tela: `TFRM_RelRecebimentos` em `FINANCEIRO/forms_relatorio/u_relRecebimentos.pas` (≈17 mil linhas).
- Menu: Financeiro > Relatório Gerencial > Relatório de recebimentos (`u_menufinanceiro.pas`, `Permissao('375','01')`).
- Permissão: 375 - Relatório de recebimentos, só a função `.01 Visualizar` (`PERMISSOES.xml`, `FINANCEIRO-TREEVIEW.TRV`).
- Tabelas: `${DB_PREFIX}_financeiro.ct_receb` (títulos), `ct_rateio` (rateio por plano/centro/projeto), `tip_rece`,
  `ct_mvto` (conta de desconto); `_principal.plano_financeiro`, `centro_custo`, `empresas`, `cad_nf` (box), `parametros`;
  `_publico.cad_clie`, `cad_vend`, `projeto`, `projeto_atividades`, `clientes_subregiao`/`subregioes`.

### Regras levantadas

- Tipos Sintético, Analítico e Agrupado (o Agrupado usa o mesmo SQL do sintético).
- Totalizar por: centro de custo, cliente, conta de desconto (só os descontados), plano financeiro, tipo de recebimento,
  vendedor, vencimento, box, empresa, responsável/cobrador e nenhum.
- Situações: recebidos, pendentes (sem recebimento e fora de perdido, caução e cartório), perdidos, caução, cartório (com
  "só os pendentes"). `FILTRO_SITUACAO_CONTA_RECEBER` (`OPCAO_UNICA`/`OPCAO_MULTIPLA`) decide se o filtro é único ou múltiplo.
- Datas: vencimento, recebimento, lançamento e competência; "Retroativo" (posição em uma data).
- Títulos agrupados: "Gerados" = `AGRUP_DESTINO` nulo/0; "Originadores" = `AGRUP_ORIGEM` nulo/0.
- Clientes com vencidos (`getCodigosClientesVencidos`, `FuncoesFinanceiro.pas`): ao menos um título em aberto
  (`VALOR_PAGO = 0`, sem perdido/caução/cartório, `AGRUP_DESTINO` 0, `VALOR > DESCONTO`) vencido antes da data inicial do
  vencimento ou de hoje.
- Nome do cliente pelo parâmetro `EXIBIR_NOME_CLI_FOR`; empresas por `EXIBIR_NOME_FILIAL`.

### Defeitos encontrados no desktop (não reproduzidos)

1. Grava `JUROS_ATUALIZADO`/`VALOR_MULTA` em `ct_receb` a cada relatório (UPDATE durante a consulta).
2. O filtro de empresas liberadas ao usuário (`usuario_filial`) foi montado e nunca aplicado.
3. `P.TOTAL_RESULT = "S"` no INNER JOIN tira os títulos sem plano financeiro.
4. Juros sem carência e sem dias úteis do tipo de recebimento (diferente da baixa).
5. "Agrupado" é igual ao sintético.

## Revisão do banco (base de testes, só leitura)

- `ct_receb` tem índices em FILIAL, CLIENTE, VENCIMENTO, DATA_PGTO, DATA_LANCAMENTO, CENTRO_CUSTO, DEPART,
  TIPO_RECEBIMENTO, VENDEDOR, CONTA_DESCONTO, DATA_DESCONTO, AGRUP_ORIGEM, AGRUP_DESTINO, ID_PROJETO, ID_ATIVIDADE e
  RESPONSAVEL_ID: as consultas do relatório usam índices existentes.
- Órfãos: 1 plano financeiro e 1 centro de custo inexistentes; tipo de recebimento e cliente sem órfãos. O relatório
  mostra o código ("Código N") e não exige script.
- Sem alteração de estrutura: nenhum script de banco.

## Decisões aprovadas (11/12/2026)

1. Tela Financeiro > Relatórios gerenciais > Relatório de recebimentos (`financial/receipts_report`), permissão 375.01,
   resultado na tela agrupado com subtotais e total geral (molde do Resumo de faturamentos).
2. Tipos Sintético e Analítico (sem "Agrupado").
3. Totalizar por: os 11 do desktop + projeto e projeto/atividade (com o módulo de projetos ativo).
4. Situação sempre múltipla (padrão Pendentes); `FILTRO_SITUACAO_CONTA_RECEBER` só no desktop, no catálogo com a explicação.
5. Filtros na tela: situação, empresa, tipo de data + período, totalizar por, tipo e cliente; o resto no filtro avançado
   (catálogo de Recebimentos ampliado), com filtros salvos.
6. "Posição em" mantida.
7. Juros e multa dos títulos em aberto pelo serviço único (`services/financeiro/baixa/juros.js`, carência e dias úteis),
   sem gravar nada; recebidos com os gravados na baixa.
8. Colunas do analítico escolhidas pelo usuário; nome do cliente pelo `EXIBIR_NOME_CLI_FOR`, com troca na tela.
9. (9a) Por centro de custo, plano ou projeto, o título com rateio entra dividido na proporção.
10. (10a) Visibilidade igual à listagem de Recebimentos (empresas liberadas, 102.14/102.39, 141.07/154.01, 142.04).
11. "Incluir planos fora do resultado" desmarcado; títulos sem plano entram.
12. Exportação XLSX/CSV/PDF com cabeçalho, filtros e subtotais; acima de 1.000 linhas em segundo plano.
13. Ações: abrir título (102.01) e cliente (001.01); no sintético, o grupo abre Recebimentos filtrado; gráfico recolhível.
14. Imobiliária e Pedagógico (turma, status de contrato) ficam para outra etapa.
15. Permissão 375.01 existente; sem código novo nem mudança no desktop.
16. Entrega com catálogo de parâmetros, post na wiki, novidade, teste de tela e artefato.

## Implementação

- API: `controllers/financeiro/relatorio_recebimentos.js` (+ `_filtros.js`), `routes/financeiro/relatorio_recebimentos.js`
  (`GET /relatorio_recebimentos`, `/opcoes`, `/filtros`), telas em `grid_preferencia` e `filtro_salvo`, assunto
  `relatorio_recebimentos` em `utils/parametros_catalogo.js`, teste `test/financeiro/relatorio_recebimentos.test.js`.
- Front: `Financial/Receipts_report.php`, `financial/receipts_report/index.php`, `public/dist/js/financial/receipts_report/`.
- A consulta lê os títulos uma vez (até 100.000) e agrupa em memória: juros, rateio e subtotais ficam consistentes entre a
  grid, os quadros e a exportação. Resultado guardado 3 minutos por usuário e filtros (busca, ordem e páginas não
  consultam de novo).
- Diferença em relação ao "Retroativo" do desktop: na "Posição em", o título recebido depois da data aparece em aberto
  (sem o valor recebido) e o pendente também exclui os perdidos, em caução e em cartório até a data.
