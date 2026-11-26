# SAX Web: cadastro de setores de estoque (rascunho da revisão — 18/11/2026, não publicado)

Slug: `saxweb-cadastro-de-setores-de-estoque` · Categorias: SAXWEB, Compra / Estoque
Prints (dados fictícios do ambiente de demonstração): `setores_listagem.png`, `setores_colunas.png`,
`setores_filtro_avancado.png`, `setores_mais_acoes.png`, `setores_formulario.png`, `setores_bloqueio_exclusao.png` e as
versões `_390` (celular), na pasta de prints da sessão.

## Introdução

Setor de estoque é o lugar onde o estoque de uma empresa fica guardado: loja, depósito, produção, avarias... Cada
produto tem saldo em cada setor, e as vendas, compras, transferências e acertos dizem de qual setor sai ou entra.

**Onde fica:** Compras e Estoque > Cadastros > Setores de Estoque.

## Listagem

- **Buscar:** nome ou código (digite o código seguido de `*`, ex.: `12*`, para o código exato).
- **Empresa:** só aparecem as empresas liberadas para você (Colaboradores > Liberação de filial). O nome da empresa
  segue o parâmetro "Nome das empresas nas listas" (Parâmetros > Parâmetros do sistema > Estoque: setores): razão
  social, nome fantasia ou nome reduzido.
- **Situação:** Ativos, Inativos ou Todos.
- **Filtro avançado:** combine condições com qualquer campo, inclusive os que não aparecem na grid: nome, código,
  empresa, ativo, data de cadastro, cada marcação (compõe o estoque atual, real nas vendas, necessidade de compra,
  padrões, gerar lote de produção, site, dropship, gerar BI), produtos com estoque, movimentos de estoque e
  colaboradores com acesso. Filtros prontos: **Com estoque**, **Sem uso (sem estoque nem movimentos)** e **Fora da
  necessidade de compra**. O filtro pode ser salvo só para você ou para todos.
- **Colunas:** cada usuário escolhe as colunas e a ordem. Padrão: Setor, Empresa, Produtos com estoque, Marcações
  (resumo em selos) e Situação. Opcionais: código, data de cadastro, cada marcação em separado, movimentos,
  colaboradores com acesso, estoque (unidade base) e **valor do estoque pelo custo médio** (esta só para quem tem
  "Visualizar custos", 009.11).
- **Exportar:** planilha (XLSX), CSV (com as colunas e a ordem da sua grid) e relatório em PDF, com todos os setores
  dos filtros atuais.
- **Mais ações (▾ na linha):**
  - **Produtos do setor** — abre Cadastros > Produtos já filtrada pelos produtos com saldo no setor (permissão 050.07,
    a mesma do "Produtos do setor..." do desktop).
  - **Movimentação do setor** — abre Compras > Movimentação de estoque com a empresa e o setor escolhidos, no período
    do mês (permissão 051.01).
  - **Transferências do setor** — abre Transferências entre setores com o setor na origem ou no destino, em todas as
    situações (permissão 053.01).

## Cadastrar

| Campo | Para que serve |
|---|---|
| Nome | Até 20 caracteres; não pode repetir o nome de outro setor (sem diferenciar maiúsculas de minúsculas). |
| Empresa | Empresa dona do estoque do setor (só as liberadas para você). |
| Setor ativo | Setor inativo não aparece nas escolhas das outras telas. |
| Compõe o estoque atual | O saldo do setor entra no estoque atual do produto. Mudar pede a permissão 050.06. |
| Estoque real nas vendas | O saldo do setor conta no estoque real mostrado nas vendas. |
| Considerar na necessidade de compra | O setor entra na necessidade de compra (SAX desktop e SAX Web). |
| Setor padrão de vendas / compras / produção | Setor sugerido em cada rotina. Mudar pede a permissão 050.06. |
| Gerar lote de produção | O estoque dos produtos do setor é conferido no lote de produção do SAX desktop. |
| Site | Setor usado pelas integrações de loja virtual. |
| Dropship | Estoque de fornecedor que entrega direto ao cliente. |
| Gerar BI | O setor entra nos dados enviados ao BI. |

Ao salvar um setor novo, todos os **produtos ativos** passam a ter o setor (com saldo zero), como o desktop faz.

## Consultar e alterar

A tela do setor mostra onde ele é usado (produtos com estoque, movimentos, pedidos, colaboradores, integrações...) e,
para quem tem a permissão de Log de usuário (065.01), o **Histórico de alterações** com quem mudou o quê e quando.

## Pontos de atenção

- **Exclusão:** é tudo ou nada. Se algum setor selecionado **compõe o estoque atual** ou está em uso (estoque,
  movimentos, pedidos, cotações, transferências, colaboradores, integrações...), nenhum é excluído e a mensagem lista
  o motivo de cada um. Para um setor que compõe o estoque atual, desmarque a opção antes (permissão 050.06); para um
  setor em uso, o caminho é **inativar**.
- **Troca de empresa:** só enquanto o setor não tem movimentos de estoque (no SAX desktop a empresa nunca muda
  depois de gravada).
- **Empresas liberadas:** setores de empresas que não estão liberadas para você não aparecem na lista e não abrem.
- **Setores por colaborador:** quem não é supervisor vê só os setores liberados a ele em Colaboradores (se tiver
  algum liberado).
- **Permissões** (Cadastros > Colaboradores > Permissões de Acesso > Aba Venda e Faturamento > Cadastros > 050 -
  Setores): 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios, 06 Alterar setores padrões e de estoque
  atual, 07 Produtos do setor. Sem a permissão, o botão continua visível e o clique mostra o caminho para liberar.

## No celular

Filtros em duas colunas, grid com o botão "+" para ver as demais colunas da linha e o menu ▾ com as mesmas ações.
