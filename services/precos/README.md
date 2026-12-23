# Serviço único de custos e preços (`services/precos/`)

Toda gravação de **custo do produto**, **preço por tabela**, **desconto máximo**, **margem do produto**, **preço por grade**,
**histórico do custo** e **log de preços** passa por aqui (regra do `api/CLAUDE.md`, "Custos e preços"). Trava:
`node scripts/verificar_precos.js` (também em `npm test`, `test/precos/trava.test.js`).

```js
const precos = require('../../services/precos'); // index.js
```

| Arquivo | O que faz |
|---|---|
| `calculo.js` | Funções puras (sem banco), com a fórmula e a fonte do desktop em cada JSDoc |
| `tabelas.js` | Contexto do produto, recálculo de todas as tabelas, gravação em `prod_tabprecos`/`descmax_prod`/`log_prod`, cadastros de preço |
| `custo_medio.js` | Novo custo pela última compra (regra completa da transação), gravação do custo (`cad_prod`) e do histórico, compostos |
| `nota_entrada.js` | Custos pela nota de entrada de compra: `aplicar` (último custo, última compra, fornecedor do produto, custo médio e preços) e `desfazer` na exclusão da nota |
| `bloqueio.js` | Bloqueio para recálculo pela transação (`BLOQ_RECALC`) e a conferência nos documentos |
| `produto.js` | Bloco de preços do cadastro de produtos: estado de uma tabela, edições (preço, LBV, LBC, margem adicional, promoção, regra pelo custo, desconto por unidade), demonstrativo e `gravarEdicoes` (origem `P`) |
| `venda.js` | **Preço de venda do item para o cliente** (só leitura): tabela/promoção × índice × unidade × fator do cliente ± acréscimos e descontos do cliente e da forma, desconto do produto para o cliente, desconto máximo e preço mínimo (orçamento, pedido e OS do SAX Web e do aplicativo); `precoNaUnidade` dá o preço e a promoção da tabela numa unidade, sem cliente (Distribuição por unidade de Produtos) |
| `extensoes.js` | `aoGravarPreco` / `aoGravarCusto`: ponto de extensão das integrações — `aoGravarPreco` grava, na transação de quem gravou, a pendência `PRECO_PRODUTO` do Magento 2 (`INTEGRACOES`); as outras integrações do desktop entram quando forem refeitas |
| `recalculo_tabelas.js` | Tabelas de preços: copiar para outra, atualizar pela tabela base e atualizar as dependentes (prévia e gravação em lotes) |
| `banco.js` | Consultas na conexão da transação recebida, com o nome completo das tabelas |

## Cálculo (`precos.calculo`)

| Função | Fórmula |
|---|---|
| `precoPelaMargem(custo, lbv, comp = 0, fator = 1)` | custo ÷ (100 − (LBV + comp)) × 100 × fator; 0 sem margem possível |
| `lbvPeloPreco(preco, custo, comp = 0)` | ((preço − custo) ÷ preço) × 100 − comp |
| `lbcPeloLbv(custo, lbv)` / `lbvPeloLbc(custo, lbc)` | lucro sobre o custo ↔ sobre a venda |
| `pontoEquilibrio(custo, margemAdicional, fator = 1)` | custo ÷ (1 − margem adicional ÷ 100) |
| `descontoMaximo({ preco, fatorVal, perc, valor, ajuste })` | preço da unidade = preço × FATOR_VAL; ajuste 'P' recalcula o %, 'V' o valor |
| `arredondar(valor, casas)` / `corrigirArredondamento(valor, casasEmpresa)` | arredondamento final com `empresas.DECIMAL_PROD_UNIT` |
| `aplicarIndice(valor, indice, indexado, 'aplicar'|'remover')` | produto indexado: custo e preço guardados ÷ índice |
| `aplicarTabelaBase({ precoBase, lbvBase, precoAtual, tipo, valor, percentual, regra })` | tabela dependente (valor ou %; na regra por lucro o reajuste vai no LBV) |
| `composicao(margens)` | soma de `margem_prod` (percentual próprio > 0, senão o de `comp_margem`) |
| `regraAjuste(ajusteProduto, ajusteTabela)` | 'LUCRO' (mantém preço) ou 'PRECO' (mantém LBV) |

## Recalcular e gravar preços (`precos.tabelas`) — uso do Reajuste de preços

```js
await db_principal.transaction(async (transaction) => {
  const ctx = await precos.tabelas.contexto(produto, { transaction });            // ou contexto([..]) → Map
  const novas = precos.tabelas.recalcular(ctx, novoCusto, {
    tabelas: [1, 4],                    // opcional: só essas tabelas (as dependentes usam a base já recalculada)
    precosManuais: { 1: 59.9 },         // opcional: preço digitado (LBV/LBC acompanham)
  });                                    // puro: [{ tabela, descricao, regra, base, comp, antes, depois, alterou, ... }]
  await precos.tabelas.gravar(ctx, novas, { transaction, usuario: req.userId, origem: 'RA', somenteAlteradas: true });
});
```

- `gravar` atualiza `prod_tabprecos` (preço, LBV, LBC, ponto de equilíbrio, totais e a promoção marcada), os descontos
  máximos de cada unidade, grava `xlog.log_prod` (origem `RA` reajuste, `RC` recálculo/desbloqueio, `P` produto,
  `CP` composição, `FE` nota, `PR` produção) e chama `extensoes.aoGravarPreco`.
- `semZerarPreco(novas)` separa as linhas em que o recálculo zeraria um preço que existe (margem de 100% ou mais): a nota de
  entrada e os compostos gravam só `gravar` e mantêm as `mantidas`.
- Para custo + preços de uma vez: `precos.atualizarCustoEPrecos({ produto, novoCusto, precosManuais, desbloquear, ultRecalc, historico }, { transaction, usuario, origem })`.
- A auditoria (`utils/auditoria.js`) fica com quem chama (a tela sabe o que mostrar); o log de preços é do serviço.

## Copiar e atualizar tabelas (`precos.recalculoTabelas`)

- `previaCopia(origem, destino, { descontos })` / `copiarProdutos(lote, origem, destino, { descontos, transaction, usuario })`
- `lerTabelas(codigos)` → `previaDependente(tab)` / `atualizarProdutos(lote, tabs, { transaction, usuario })`: preço da base com o reajuste do cadastro.
- `planejarDependente` e `situacaoCopia` são puras e usadas na prévia e na gravação. Regras em `docs/tabelas_precos/recalculos.md`.

## Reajuste de preços (`precos.reajuste`)

A prévia é função dos dados do banco e da lista de ajustes da tela, na ordem (lote, edição de linha, planilha):

```js
const ctx = await precos.tabelas.contexto(produto, { transaction });
const inicial = precos.reajuste.estadoInicial(ctx, { tabela, unidade: { item, sigla, fator }, engenharia });
const final = precos.reajuste.aplicarAjustes(inicial, ajustes, { chave: `${produto}-${item}`, podeCusto }); // puro
const plano = precos.reajuste.planejar(ctx, inicial, final, { dependentes: true });                     // puro
await precos.reajuste.gravar(ctx, inicial, final, plano, { transaction, usuario, compostos });         // log_prod RA
```

- `AJUSTES`: custo médio/último custo (alterar, reajustar), custo pela engenharia, preço, LBV, LBC, margens adicionais,
  desconto máximo (% ou R$), promoção (validade, alterar, sobre o preço). Valores em reais na unidade da linha.
- `planejar`: a tabela da linha com os valores da tela (`tabelas.recalcular` com `linhasManuais`), as dependentes dela
  (opção) e, se o custo mudou, as outras tabelas pela regra de ajuste.
- `tabelas.gravarDescontoMaximo` (só a unidade editada) e `tabelas.trocarMargensProduto` (só a tabela do reajuste).
- Correções R1 a R6 no comentário de `reajuste.js` (unidade com fator, LBC das outras tabelas, margens apagadas em todas
  as tabelas, desconto igual em todas as unidades, engenharia de indexado, LBC digitado).

## Custo (`precos.custoMedio`)

- `novoCustoPelaUltimaCompra(produto, { transaction, ctx })` → `{ custoAtual, custoAnterior, novoCusto, manual, compra, estoque, componentes, variacao }`.
- `gravarCusto({ produto, custoMedio, ultCusto, ultRecalc, bloqueado, historico }, { transaction, origem })` — único ponto que altera
  `CUSTO_MEDIO`, `ULT_CUSTO`, `ULT_RECALC` e `BLOQ_RECALC`; `historico` = colunas de `historico_custo_produto`.
- `custoPelaComposicao(produto, { transaction })` → `{ temEstrutura, componentes, servicos, total, indexado, indice, custoAtual, novoCusto }`:
  Σ (quantidade + perda) × custo médio do componente (× índice no indexado) + serviços (`com_serv`); `novoCusto` ÷ índice no produto indexado.
  Gravação: `precos.atualizarCustoPelaComposicao(produto, { transaction, usuario })` (custo, tabelas com origem `CP` e os compostos em cascata),
  usada pelo cadastro de produtos (`compra/produto_estrutura.js`, permissão 009.24).
- `excluirHistorico(id)`, `marcarBloqueio(produtos, bloqueado)`, `atualizarCompostos(materiaPrima, { transaction, usuario })`,
  `CUSTO_PRODUTO_NOVO`, `semCamposDeCusto(obj)`.

## Bloqueio (`precos.bloqueio`)

- `conferir(codigos)` → mensagens dos bloqueados (vazio = liberados); `exigirLiberados(codigos)` lança `ErroProdutoBloqueado` (422).
- `transacaoConfere(transacao)` (venda, compra, transferência, permuta), `transacaoBloqueia(transacao, item)`, `marcarPelaNota(itens, transacao, { transaction })`.
- Mensagem única: "Produto X bloqueado para recálculo de preço: desbloqueie em Compras > Custos e preços > Desbloqueio de produtos."

## Cadastros (atalhos no `index.js`)

`gravarPrecoManual`, `criarLinhasTabela`, `duplicarTabela`, `excluirVinculosTabela`, `excluirPrecosProduto`, `duplicarPrecosProduto`,
`desvincularUnidade`, `gravarPrecoGrade`, `excluirPrecosGrade`, `gravarLinhasTabela`.

## Correções em relação ao desktop

C1 arredondamento com mais de 3 casas (nunca acontecia); C2 desconto máximo de unidade sem cadastro (zerava) e percentual
limitado a 0–100; C3 ponto de equilíbrio pela margem adicional (o recálculo usava o LBV); C4 preço sempre definido (o
CalcAuto do desbloqueio podia levar o preço da linha anterior); o desbloqueio passa a usar a regra completa da transação, a
tabela base e a gravar LBC, ponto de equilíbrio e descontos; os compostos somam todos os subprodutos (o desktop somava só
um grupo, indexados ou não). Testes: `npx jest test/precos`; conferência em massa (só leitura):
`node scripts/conferir_precos.js engepad`.

## Bloco de preços do cadastro (`precos.produto`)

```js
const dados = await precos.produto.carregar(produto, tabela, { transaction });           // contexto + unidades + modo
const i = precos.produto.estado(dados.ctx, { tabela, unidades: dados.unidades, modo: dados.modo });
const f = precos.produto.aplicar(i, [{ campo: 'lbv', valor: 40 }, { campo: 'desconto_perc', unidade: 3, valor: 5 }]); // puro
precos.produto.demonstrativo(f);                                                          // o que a tela mostra
await precos.produto.gravarEdicoes(produto, tabela, edicoes, { transaction, usuario });   // o mesmo cálculo, gravado
```

- Modo pelo parâmetro `CALCULO_PONTO_EQUILIBRIO`: `VENDA` (preço = custo ÷ (100 − (LBV + margem adicional)) × 100) ou `CUSTO`
  ("APENAS MARGEM ADICIONAL": preço = custo + margem adicional sobre o custo + LBC sobre (custo + margem)), como o
  `UCalculadorPrecosProduto.pas` do desktop. Grava também `AJUSTE_PELO_CUSTO_MEDIO`, `PROMOCIONAL_MARCADO` e `PRECO_MINIMO`
  (opções novas de `tabelas.recalcular`/`gravar` via `linhasManuais`) e as tabelas dependentes pelo preço novo.

## Preço de venda do item para o cliente (`precos.venda`)

Ponto único do preço do orçamento/pedido/OS (etapa 2 do lançamento de orçamento, `docs/vendas_orcamento_comparacao/`).
Só lê; a rota é `POST /pedidos_venda/precos` e a gravação (`POST/PUT /pedidos_venda`) confere com ele
(`controllers/vendas/pedido_venda_precos.js`).

```js
const venda = require('../../services/precos/venda');
const ctx = await venda.carregar({ filial, cliente, forma, tabela, produtos: [{ produto, tabela?, itemUnid?, fatorVal? }], servicos: [{ servico }] });
ctx.produto({ produto: 1, tabela: 1 }); // { unitario, desconto_perc, preco_tabela, minimo_unitario, desconto_maximo_perc, desconto_maximo_fonte, origem: [...] }
venda.calcularProduto({ ... });          // pura (testes em test/precos/venda.test.js)
```

Ordem (CadOrcamentos.pas LocalizaProdutos): tabela ou promoção (PROM_DIRETA) → × índice do indexado → × FATOR_VAL da
unidade → × VAL_FATOR do cliente → + acréscimos do cliente e da forma → − descontos do cliente e da forma no preço
(APLICAR_DESCONTO_CLIENTE 'E', só a forma com desconto e o desconto do produto para o cliente vão para o desconto do
item). Mínimo = preço do cliente com os descontos automáticos × (1 − desconto máximo): o do produto/tabela/unidade
(USAR_DESC = 'S', `descmax_prod`), senão o da forma (`cad_fpgt.DESC_MAXIMO`; sem forma, nenhum), ou o preço mínimo da
promoção. Correções do desktop: mínimo com índice, fator da unidade e do cliente; preço mínimo zerado não libera tudo;
índice 0 não zera o preço; desconto da forma não se perde com 'E'.
