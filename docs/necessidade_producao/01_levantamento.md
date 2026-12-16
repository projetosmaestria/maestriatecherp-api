# Necessidade de compra para produção (TFRM_NecessidadeCompraProducao)

Desktop: `_Shared/u_necessidadecompra.pas` / `.dfm`, aberto em Compras > Compras > Necessidade de Compra para Produção
(`NecessidadeCompraClick`). O item só aparece com o **módulo PPCP** liberado (`CAD.GetPPCP`, de
`principal.empresas_liberacao.ppcp`) e **não confere permissão**.

SAX Web: Compra e Estoque > Compras > Necessidade para produção (`purchase/production_purchase_needs`).

- API: `GET /necessidade_producao`, `GET /necessidade_producao/opcoes`, `GET /necessidade_producao/fornecedores` e
  `POST /necessidade_producao/cotacao`;
- código: `controllers/compra/necessidade_producao.js` e `services/compras/necessidade_producao.js`;
- compartilhado com a Necessidade de compra: `services/compras/fornecedores_sugeridos.js` (fornecedores sugeridos) e
  `utils/chamar_handler.js` (chama o handler de outra rota, aqui o `POST /cotacoes_compra`);
- testes: `test/compra/necessidade_producao.test.js`.

## O que o desktop faz

Entrada: uma grid com os produtos a produzir (Item, Código, Descrição, Produzir; quantidade inteira), o setor
(obrigatório) e "Descontar produtos e matérias primas em estoque".

"Calcular" monta duas listas:

1. **Lista de subprodutos/matérias-primas necessários** (`GradProdutos`): explode `publico.com_prod` em todos os níveis.
   BAIXAR = QUANTIDADE da engenharia × a quantidade do produto da lista; com o desconto, QNTDA = estoque real do setor
   (`TEstoqueReal.funEstoqueReal`) e TOTAL = máx(0, BAIXAR − QNTDA);
2. **Lista de matérias-primas necessárias** (`MateriaPrima`): os componentes de cada item da lista 1, com necessidade =
   TOTAL do item × QUANTIDADE e Comprar = necessidade − estoque (só a primeira ocorrência de cada produto).

Colunas: Código, Descrição, UND, Necessário, Seu estoque, Comprar. "Exportar" gera um Excel com as duas listas;
"Imprimir" usa o fr3 "NECESSIDADE DE COMPRA PARA PRODUÇÃO" (produtos e lista de matérias-primas); "Enviar" manda os
itens da lista 2 com Comprar > 0 para o cadastro de cotação, na unidade base, com o último custo.

### Problemas encontrados no desktop

- nos níveis abaixo do primeiro, a quantidade é multiplicada pela do produto da lista, e não pela do pai;
- o componente repetido (usado por mais de um pai) é multiplicado de novo em vez de somado;
- a UND é a sigla da unidade do produto pai (`unid_prod` do pai);
- a matéria-prima ligada direto ao produto da lista nunca chega à cotação (a lista 2 só vê os componentes dos itens da
  lista 1);
- a sugestão de fornecedor procura em `for_prod` usando os códigos de `ULT_FORNECEDOR` como produto;
- a perda da engenharia (`com_prod.PERDA`) é ignorada;
- um ciclo na engenharia (produto que se compõe dele mesmo, direta ou indiretamente) trava a recursão.

## Bases consultadas (só leitura, 192.168.100.241)

| Base | Linhas em com_prod | Com perda | Produtos com subproduto composto | Ciclos diretos | PPCP |
|---|---|---|---|---|---|
| cloa | 259.881 | 1.290 | 11 | — | liberado |
| mega | 119.343 | 0 | 3.232 (vários níveis) | — | sem `empresas_liberacao` |
| revtex | — | — | 1.406 | 1 | liberado |
| hadoli2015 | — | — | 14 | 2 | não |

No cadastro do produto (aba Engenharia), a perda é uma quantidade absoluta por unidade: quantidade total = QUANTIDADE +
PERDA.

Tempo do cálculo com 5 produtos de engenharia grande: 0,5 a 0,9 s sem o estoque; 1,6 a 5,6 s descontando o estoque real
(a fórmula do estoque real é a da Movimentação de estoque).

## Decisões no SAX Web

- **Conta de MRP por nível**: cada componente recebe (QUANTIDADE + PERDA) × o que o pai ainda precisa produzir, somado
  entre todos os pais; um componente só é calculado depois de todos os pais (ordem topológica);
- **estoque**: com o desconto, o estoque real positivo do setor abate a necessidade de cada componente **uma única
  vez**; o subproduto só explode para os componentes no que falta produzir. O estoque negativo não soma necessidade;
- a quantidade pedida dos produtos da lista é produzida inteira (o estoque do próprio produto não abate);
- **duas listas**: subprodutos (têm engenharia → a produzir) e matérias-primas (sem engenharia → a comprar); a
  matéria-prima ligada direto ao produto da lista entra normalmente;
- **ciclos**: a ligação que fecha o ciclo é ignorada e a tela avisa; a árvore para em 20.000 produtos diferentes (aviso);
- **unidades**: quantidades na unidade base do próprio produto; a matéria-prima mostra também a quantidade na unidade de
  compra (padrão de entrada), arredondada para cima em 3 casas;
- até 100 produtos na lista; quantidade decimal (o desktop só aceitava inteiro);
- **cotação**: as matérias-primas marcadas viram uma cotação em aberto pelo `POST /cotacoes_compra` (mesma validação,
  gravação e auditoria), na unidade de compra, com a empresa do setor, o usuário como comprador, os fornecedores
  sugeridos pelo cadastro de fornecedores do produto e a origem "Gerada pela Necessidade de compra para produção em
  dd/mm/aaaa por Fulano" nas observações;
- **permissões**: módulo PPCP contratado (`utils/modulos_cliente.ativo('ppcp')`, como o desktop) e 060.01 (Necessidade
  de compra > Acessar) para calcular e exportar; 029.02 (Cotação > Novo) para gerar a cotação; 009.11 para ver o último
  custo e o custo estimado da compra;
- **exportação**: PDF como o fr3 (produtos a produzir, lista de matérias-primas e, a mais, os subprodutos), Excel com
  as abas Matérias-primas, Subprodutos e Produtos a produzir, e CSV com as duas listas (coluna Tipo);
- só leitura no cálculo: nada é gravado até gerar a cotação.
