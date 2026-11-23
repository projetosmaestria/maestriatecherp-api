# Movimentação de estoque: filtro avançado, colunas e painel personalizável

Tela: Compras > Estoque > Movimentação de estoque (`purchase/stock_movement` no SAX Web).
API: `controllers/compra/movimentacao_estoque.js` (consultas) e `controllers/compra/movimentacao_estoque_filtros.js`
(catálogos). Permissão da tela: 051 - Produtos nos setores (051.01 consultar, 051.02 relatórios/exportar); custos:
009.11 (Cadastro de produtos > Visualizar custos).

## 1. Levantamento do desktop

Consulta "Produtos nos setores" (`Forms And Units/VENDAS/PRODSETOR.pas/.dfm`, `TForm_ProdSetor`) e a lista simples
"Produtos do setor" (`_Shared/ProdutosSetor.pas/.dfm`, `TForm_ProdutosSetor`).

| Item | Desktop | SAX Web |
|---|---|---|
| Fonte | `prod_setor` + `setores` + `cad_prod` + `unid_prod` (unidade da linha do setor) | Idem, com o estoque real pela fórmula de Parâmetros e o período de `mvto_produtos` |
| Filtros | Setor (combo), Produtos ativos (todos/ativos/inativos), Situação do estoque (todos/negativo/positivo/zerado), texto (código, código de referência, descrição, código de barras, NUM_ORIGINAL) | Os mesmos na barra da tela + filtro avançado |
| Colunas | Setor, nome do setor, filial, produto, descrição, código de barras, NUM_ORIGINAL, controla lote/série, local do produto (`prod_setor.LOCAL_PRODUTO`), ativo, unidade, estoque | Catálogo de colunas (seção 3); "Localização no setor" e "Controla lote/série" entram como colunas e campos do filtro |
| Painéis da linha | Lotes/séries do produto no setor (`lote_serie_setor`), referências (`cad_prod_referencia`, com custo médio e último custo), volumes (`produtos_volumes`) | Lotes/séries nas movimentações; referências e volumes não entram (fora do escopo) |
| Menu | Distribuição nos lotes/séries; endereçamento no armazém (586.01); consulta de endereçamento | Sem mudança nesta etapa |
| Restrição de setores | Não supervisor só vê os setores de `setores_vendedor` | Igual (`lerFiltros`), mais as empresas liberadas (`usuario_filial`) |
| `ProdutosSetor` | Produto, descrição, custo médio, estoque no setor, unidade (padrão de entrada) | Custo médio e valor seguem a 009.11 |

### Parâmetros lidos

| Parâmetro | Nível | Uso no desktop | No SAX Web |
|---|---|---|---|
| `ZCAD_PARA ATIVAR_RECURSOS_WMS` | Sistema (`principal.parametros`) | Destaca em verde os produtos endereçados no armazém (`amz_historico`) e mostra a contagem `FLAG_ENDERECO` | Não usado (o SAX Web não tem o armazém nesta tela); já está no catálogo de parâmetros como "só no desktop" |
| `ZCAD_EMPR DECIMAL_PROD_QTDE` | Empresa (`principal.empresas`, a do login no desktop) | Casas decimais da coluna Estoque (`FormatoDec`) | Aplicado (seção 6): todas as quantidades da tela e da exportação; citado no assunto Estoque do catálogo de parâmetros |
| `FORMULA_ESTOQUE_REAL` | Sistema | (Consulta de solicitações) | Já usado pela tela para o estoque real e já citado no catálogo |

`mvto_produtos` não tem coluna de usuário: o campo "usuário" previsto nas decisões não existe no movimento e não entrou.

## 2. Filtro avançado (decisão 1)

Duas telas de filtros salvos (`controllers/geral/filtro_salvo.js`): `estoque_posicao` e `estoque_movimentos`.
Catálogo para a tela: `GET /movimentacao_estoque/filtros/:visao` (`produtos` | `movimentos`), com opções das listas
e filtros prontos. As listagens aceitam `avancado` (JSON; 422 se inválido) e `somente_total=1`.

- **Posição por produto**: campos do cadastro do produto (código, descrição, código de barras, identificações 1 e
  2, ativo, tipo, grupo, subgrupo, marca, categoria, unidade de venda, NCM, controla lote/série, lote econômico,
  localização no setor, fornecedor do produto, fornecedor e data da última compra, último custo, data de cadastro)
  e campos **calculados** (estoque atual, estoque real, mínimo, máximo, data do último movimento, saldo inicial,
  entradas, saídas, saldo final, quantidade de movimentações, custo médio, custo de venda, valor do estoque).
- **Movimentações**: data, tipo, entrada/saída, empresa, setor, quantidade (unidade base), CFOP, valor total, custo
  médio do movimento, número da nota, nº do documento interno, fornecedor/cliente da nota, lote ou série, validade
  do lote + os campos do produto (grupo "Produto: ...") e o custo médio do cadastro.

Desempenho e coerência (decisão 7): campos do cadastro filtram no SQL (`cad_prod p`); calculados filtram depois do
cálculo da posição (`montarPosicao`), em memória, antes da contagem, da paginação e da exportação — os três batem.
Definição só com campos do cadastro = uma consulta com o filtro inteiro; misturada (ex.: grupo "qualquer uma" com
cadastro e calculado) = uma consulta por condição do cadastro (conjunto de códigos) e as calculadas por linha, com
a mesma regra de grupos vazios do SQL. A validação é sempre a de `utils/filtro_avancado.js` (nada fora do catálogo);
o `sql` dos calculados é só um marcador para a validação e nunca roda. Filtrar pela data do último movimento lê a
data de todos os produtos (agrupamento da tabela inteira, cerca de 1 s a mais).

Movimentações: tudo no `WHERE` da própria consulta (aliases `m`, `p`, `s`).

## 3. Colunas da grid (decisão 2)

Telas `estoque_posicao` e `estoque_movimentos` em `controllers/geral/grid_preferencia.js` (preferência em
`configuracao_grid_usuario`, `FORMULARIO = 'SAXWEB:<tela>'`). Padrão = as colunas de antes. Colunas com `dado`
vêm na linha; as com `sql` são lidas só quando escolhidas (`col_<chave>`) e ordenáveis. A exportação XLSX/CSV segue
as colunas e a ordem do usuário (Produto = Código + Produto; Estoque real = cada parte da fórmula + o estoque real;
Data = Data + Hora; Tipo = Tipo + Entrada/saída; Setor = Setor + Empresa; Quantidade = Quantidade + Unidade); o PDF
mantém o layout do relatório.

## 4. Painel personalizável (decisões 3, 4 e 5)

Tela `estoque_painel` em `grid_preferencia` (por usuário, sem tabela nova). Botão "Personalizar painel" usa o mesmo
seletor das colunas (`abrirSeletorColunas` com textos próprios): marcar, ordenar e "Restaurar padrão". Os
indicadores ficam no bloco deles (posição ou período) na ordem escolhida; os gráficos, lado a lado.

| Item | Padrão |
|---|---|
| 8 indicadores da posição, 4 do período, "Entradas e saídas por dia/mês", "Por tipo de movimentação" | Sim (painel de antes) |
| Produtos mais movimentados (já calculado no resumo) | Não |
| Valor do estoque por setor (`graficos=valor_setor`) | Não |
| Saídas por grupo de produto (`graficos=saidas_grupo`, os 10 maiores) | Não |

O resumo só calcula os gráficos novos quando pedidos. Valor por setor = soma, por linha do setor, do saldo positivo
× custo médio do cadastro (pode diferir um pouco do indicador "Valor do estoque", que usa o saldo positivo somado do
produto); saídas por grupo = quantidade na unidade exibida e valor = quantidade × custo médio gravado no movimento.

## 5. Custos (decisão 6)

Tudo que é custo segue a 009.11: campos do filtro aparecem "(sem permissão)" e desabilitados (a API responde 422 se
vierem num filtro salvo); colunas e o valor dos gráficos mostram o cadeado (a API não devolve o valor nem lê as
colunas de custo do cadastro); as quantidades dos gráficos aparecem para todos.

## 6. Busca, casas decimais e exportação em segundo plano (pendências aprovadas em 23/11/2026)

- **Busca**: o campo de busca (produto na posição; produto ou nº do documento nas movimentações) e o de lote/série
  (só nas movimentações) foram para a barra de filtros (`.tela-filtros`, busca em `.filtro-largo` com
  `.campo-busca-icone`). Comportamento igual: espera de 350 ms ao digitar, guardado na aba (sessionStorage), "Limpar"
  esvazia. O teste de tela passa sem marcação de busca.
- **Casas decimais**: `DECIMAL_PROD_QTDE` da empresa escolhida no filtro da tela ou, sem ela, da empresa do login (CNPJ
  ou a primeira ativa); sem o parâmetro preenchido, 3 casas. A API devolve `casas_quantidade` no resumo e nas duas
  listagens; a tela mostra até essas casas (só as necessárias) nas grids, nos indicadores, nos gráficos e nas dicas; o
  relatório em PDF formata com elas e a planilha/CSV arredondam as quantidades nelas. As quantidades já vêm da API
  arredondadas em 4 casas, então um parâmetro acima de 4 (ex.: 7 na engepad) mostra no máximo 4.
- **Exportação acima de 1.000 registros**: o menu Exportar usa `abrirExportacao` (`helpers/exportacao.js`). O total é
  o da grid em uso ou, para a outra visão, a contagem da API (`somente_total`); acima de 1.000 a exportação é agendada
  (`Notificacoes::exportar`), roda o mesmo `Stock_movement::exportar()` com os filtros, o filtro avançado, a ordem e as
  colunas, e o sino avisa. O limite de 1.500 movimentações do PDF continua (aviso na tela e no servidor).

## 7. Desempenho medido (engepad, leitura, MySQL local, 23/11/2026)

Base: 372.641 movimentos, 221.735 linhas de `prod_setor`, 12.449 produtos; período de um mês, todos os setores.

| Consulta | Tempo |
|---|---|
| Posição por produto, sem filtro (6.286 produtos) | 680 ms |
| Contagem (`somente_total`) | 470 ms |
| Filtro só do cadastro (descrição + lote/série) | 720 ms |
| Filtro calculado (estoque atual > 0; 3.529, igual à situação "positivo") | 640 ms |
| Misto "qualquer uma" (calculado + cadastro) | 500 ms |
| Último movimento há mais de 180 dias (contagem) | 1,6 s |
| Colunas do cadastro escolhidas + ordenar por Marca | 890 ms |
| Movimentações: base / com filtro e 3 colunas extras / contagem | 24 / 28 / 11 ms |
| Resumo sem e com os dois gráficos novos | 550 ms / 990 ms |

## 8. Testes

- `test/estoque/movimentacao_filtros.test.js`: 422 (campo desconhecido, JSON quebrado, valor faltando, operador
  inválido), custos sem a 009.11 (422 no filtro, bloqueio no catálogo, coluna fora do SELECT), colunas inválidas
  ignoradas, ordenação por coluna do cadastro, catálogo do painel, filtros calculados batendo com total/página/
  exportação/situação, misto, último movimento, gráficos opcionais com e sem custos, casas decimais da empresa.
- Teste de tela: a rota saiu de `FORA_DO_TESTE` e entrou na lista de Compras do `tests/telas/rotas.js`
  (`semSelecao`: consulta sem ação sobre os selecionados); passa no desktop e no celular.
