# Relatório de Transferências — levantamento e decisões (15/12/2026)

Tela do SAX desktop: **Compras > Estoque > Relatório de Transferências** (`VENDAS/RelMvtoInterno.pas`, `TRel_MvtoInterno`,
título "Transferências/Movimentos Internos"). Aberta pelo menu de Compras (`u_menucompra.pas` `MenuRelTransferenciasClick`)
e pelas telas de Requisições, de Transferências entre setores e de Movimentos internos, sempre com a permissão
**052.01** (Movimentação interna > 052 - Relatório > Acessar). O menu de Compras e a tela de Transferências abrem com o
tipo "Transferências"; a de Requisições, com "Requisições".

O botão Imprimir monta um relatório em texto (132 colunas). Quando há relatórios FastReport cadastrados para o formulário
(`relatorio_formularios`), ele vira um botão com menu; nenhuma das bases conferidas tem relatório cadastrado para
`Rel_MvtoInterno`, então o que os clientes usam é o relatório em texto.

## Regras do desktop mantidas

- Movimentações internas (`principal.movinterno`) pela data do movimento (`DATA_MOV`), com os filtros de tipo
  (Transferências `T`, Requisições `Q` ou todas), situação, requerente, setor de origem (na requisição, o setor da baixa),
  setor de destino (na requisição, o setor requisitante) e centro de custo.
- Ordem: situação (ordem do enum A, C, E, X, R), data do movimento, data da efetivação e código.
- Colunas: código, tipo, data do movimento, requerente, data da efetivação/cancelamento, responsável, origem, destino e
  situação.
- "Exibir produtos": os produtos de cada movimentação (`principal.prod_movint`) com código, referência ou código de barras,
  descrição e quantidade; com o valor "Custo médio" (053.08) o custo gravado no item e o total; com "Preço de venda"
  (053.09) o preço da tabela escolhida (`prod_tabprecos.PRECO`) e o total. Sem a permissão, só a quantidade.
- Totais: total de itens e total de cada movimentação; no fim, o total de movimentações e o total geral.

## Diferenças de propósito

| Desktop | SAX Web | Por quê |
|---|---|---|
| Valor = quantidade na unidade do item × custo (ou preço) | Quantidade na unidade base (× fator da unidade) × custo ou preço | O custo e o preço são da unidade base; é a conta das telas de Requisições e de Transferências do SAX Web. Nas bases conferidas os itens usam unidade com fator 1, então os valores batem |
| Tabelas de preço: só as marcadas como padrão (`PADRAO = 'S'`), filtradas pelas do vendedor | As tabelas ativas do vendedor (`tabprecos_vendedor`); o supervisor vê todas | Na base com mais transferências (32 mil) nenhuma tabela é padrão: no desktop o preço de venda não tinha tabela para escolher. Mesma regra da Planilha do estoque geral |
| Sem a permissão do valor, o relatório saía só com a quantidade | O valor só aparece para quem tem a permissão; quem não tem não vê a opção (a API responde 403) | Padrão das telas do SAX Web |
| Datas podiam ficar em branco (todas as datas) | Período obrigatório (padrão: mês atual) e exportação até 20.000 movimentações | Evita uma consulta de anos sem querer; o relatório na tela é paginado |
| Total geral só com "Exibir produtos" | Totais do filtro inteiro sempre (movimentações, itens e, com valor, o valor) | Padrão das telas de relatório |
| Visibilidade: todas as movimentações | Só de setores das empresas liberadas, com as regras das telas de Requisições e de Transferências | Visibilidade por empresa do SAX Web |
| Filtros de pedido e de ordem de produção e "Exibir séries/lotes" | Não entram | Só eram usados pelos relatórios FastReport, que nenhuma base cadastrou |
| Só impressão | Grid paginada, PDF (agrupado como o desktop, com os produtos), Excel e CSV | Padrão das telas de relatório |

## Banco

Só leitura, sem script novo. O índice de `DATA_MOV` já vem do `scripts_banco/script_movinterno_indices.sql`
(`IDX_MOVINTERNO_DATA_MOV`, presente em 51 bases do servidor). Uso conferido em 15/12/2026: eletran2015 com 32.597
movimentações (quase todas transferências), line2015 com 25.511, zangraf com 14.109; na eletran2015, outubro/2026 com
171 transferências e 439 itens; o ano de 2026 inteiro com produtos (3.137 movimentações, 6.928 itens) em menos de 0,1 s.

## API

`GET /relatorio_transferencias` (filtro, página, produtos e totais) e `GET /relatorio_transferencias/opcoes` (tipos,
situações, setores das empresas liberadas, centros de custo, permissões do valor e tabelas de preço). A visibilidade usa
`requisicoes.condicaoVisivelDosDoisTipos`, a mesma das duas telas. Testes em `test/compra/relatorio_transferencias.test.js`.
