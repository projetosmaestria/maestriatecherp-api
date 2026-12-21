# Mala direta de produtos — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqProdutos` (menu Utilitários > Etiquetas > Produtos), permissão **023.01** (Acessar), na aba
Venda e Faturamento. A tela também usa a **009.01** (busca de produtos) e a **017.36** (escolher outra tabela de preços).

No SAX Web:

- API: `GET /mala_direta/produtos` (linhas), `/opcoes`, `/produto/:id/opcoes` e `/linha` (controllers/mala_direta/produtos.js,
  services/mala_direta/produtos/); as funções comuns às malas diretas ficam em services/mala_direta/comum.js;
- etiquetas: `POST /etiquetas/gerar` com a origem **PRODUTO** (unidade DOCUMENTO: uma etiqueta por linha × cópias, até
  2.000 linhas) e o modelo pronto `PRODUTO_PIMACO_6180` (Produto com preço - Pimaco 6180);
- tela: Parâmetros > Mala direta de produtos (`param/mailing_products`), no saxweb3.0.

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Origem das linhas | Outros (cadastro), Orçamento (situação EA/RE), Pedido (BM/AI/AP/FI/FP), Faturamento (nota de saída) e Lote de montagem |
| Filtros do cadastro | grade/marca, grupo/subgrupo, situação, indexado e setor |
| Cópias | cadastro: estoque atual, geral ou real, ou um número fixo (linha com 0 cópias some); documentos: a quantidade do item arredondada |
| Item avulso | produto, unidade, tabela de preços, série/lote, quantidade, data e cópias |
| Estoque atual | soma de ESTOQUE × FATOR_QTDE dos setores com EST_ATUAL='X' e ativos (os do usuário ou o escolhido), dividida pelo fator da unidade PADR_SAI |
| Estoque geral | todos os setores do usuário |
| Estoque real | a fórmula do sistema (services/compras/setor.getEstoqueReal), várias consultas por produto |
| Impressão | configuração da impressora térmica/matricial/HTML com as variáveis abaixo |

Variáveis do desktop e a chave no SAX Web (catálogo completo em services/etiquetas/variaveis.js, origem PRODUTO):

| Desktop | SAX Web | O que é |
|---|---|---|
| A00 / A0 | `produto.codigo` | Código |
| A01 / A1 | `produto.codigo_barras` | Código de barras (nº do fabricante) |
| C30 | `produto.codigo_barras_unidade` | Código de barras da unidade |
| A02 / A2 | `produto.referencia` | Referência (nº original) |
| A03 | `produto.outro_codigo` | Outro código |
| A04 / A3 | `produto.descricao` | Descrição |
| A05 / D7 | `produto.descricao_reduzida` | Descrição reduzida |
| A09 | `produto.aplicacao` | Aplicação |
| A14 / E0 | `produto.grupo` | Grupo |
| E1 | `produto.subgrupo` | Subgrupo |
| A15 | `produto.marca` | Marca |
| E2 | `produto.grade` | Grade |
| J00 | `produto.ncm` | NCM |
| U01 | `produto.unidade` | Unidade |
| — | `produto.volumes` | Volumes (cadastro) |
| A21 / B3 | `produto.local` | Local do produto no setor |
| A18 / A6 | `produto.preco` | Preço de venda |
| A19 / A8 | `produto.promocao` | Preço promocional |
| A20 / B0 | `produto.validade_promocao` | Validade da promoção |
| — | `produto.preco_vigente` | Preço vigente (promoção válida ou preço de venda) |
| M01 / E14 | `produto.preco_minimo` | Preço mínimo |
| T00… | `produto.preco_2x` | Preço em 2x (preço ÷ 2) |
| T00… | `produto.preco_3x` | Preço em 3x (preço ÷ 3) |
| T00… | `produto.preco_4x` | Preço em 4x (preço ÷ 4) |
| T00… | `produto.preco_5x` | Preço em 5x (preço ÷ 5) |
| T00… | `produto.preco_6x` | Preço em 6x (preço ÷ 6) |
| T00… | `produto.preco_10x` | Preço em 10x (preço ÷ 10) |
| T00… | `produto.preco_12x` | Preço em 12x (preço ÷ 12) |
| — | `produto.tabela` | Tabela de preços |
| A16 / A4 | `produto.custo_medio` | Custo médio |
| A17 / A5 | `produto.ultimo_custo` | Último custo |
| Q00 / B2 | `linha.quantidade` | Quantidade (da linha) |
| — | `linha.copias` | Cópias da linha |
| A22 / D8 | `linha.dados_adicionais` | Dados adicionais (digitado na tela) |
| L00 / S00 | `linha.serie_lote` | Série/lote |
| L11 / L10 | `linha.validade_lote` | Validade do lote |
| — | `linha.fabricacao_lote` | Fabricação do lote |
| R00 / R0 | `linha.referencia` | Referência do produto (cadastro de referências) |
| — | `linha.codigo_barras_referencia` | Código de barras da referência |
| — | `documento.tipo` | Origem da linha |
| P44 / D3 | `documento.numero` | Número do documento |
| P44 / D3 | `documento.pedido` | Pedido |
| — | `documento.item` | Item do documento |
| D1 | `documento.complemento` | Complemento do item |
| P32 | `documento.cliente_codigo` | Código do cliente |
| P36 / D2 | `documento.cliente` | Cliente / destinatário |
| D4 | `documento.cidade` | Cidade do cliente |
| D5 | `documento.uf` | UF do cliente |
| D6 | `documento.transportadora` | Transportadora |
| P48 | `documento.tipo_pedido` | Tipo de pedido |
| P28 | `documento.lote_montagem` | Lote de montagem |

## 2. Diferenças intencionais (bugs do desktop corrigidos)

1. **Série/lote** da linha avulsa é o código do lote escolhido (o desktop gravava a DESCR_REDUZ e o lote saía 0).
2. **Índice** (parâmetro INDICE; 0 vale 1) aplicado **uma vez** nos produtos indexados (a térmica do desktop multiplicava duas vezes).
3. **Validade da promoção** vazia não imprime 30/12/1899: sai em branco.
4. **Subgrupo** filtra junto com o grupo (o código do subgrupo se repete entre grupos); subgrupo sem grupo é recusado.
5. **Tabela de preços**: o cadastro usa a tabela escolhida (o desktop usava sempre a padrão) e o lote de montagem não usa
   mais a tabela 1 fixa; linhas de documento usam a tabela, a unidade e a referência do item. Outra tabela que não a
   padrão do colaborador exige a 017.36 (403 com o caminho).
6. **Quantidade** da linha de documento é a do item (no desktop era sempre 1).
7. **Preço vigente** (`produto.preco_vigente`): a promoção quando maior que zero e dentro da validade (ou sem validade); senão o preço.
8. **Preços na etiqueta** com 2 casas até as casas da empresa e em branco quando zero (na base com 3 casas saía "0,000").
9. **Setor do local**: o escolhido precisa estar liberado; sem ele, o setor do colaborador (cad_vend.SETOR) se liberado.
   O desktop usava regras diferentes no filtro e na inclusão manual.
10. **Documento inválido** devolve 404 (inexistente) ou 422 (situação/nota de entrada), em vez de listar vazio sem aviso.
11. **Preço, promoção e tabela são lidos de novo na geração**: a tela não manda valores, só o produto, a linha e o documento.
12. **Estoque real** exige o setor e vale para até 300 produtos por vez (uma conta por produto); a listagem vai até 5.000.
13. Consultas parametrizadas (o desktop concatenava código, texto e sigla no SQL) e sem os joins/consultas sem uso.
14. Os layouts fixos específicos de clientes do desktop e o código morto não foram portados.

## 3. Decisões

- A linha é a chave da geração (`linha` = posição na lista), porque o mesmo produto pode repetir com outra unidade,
  série/lote, tabela ou documento; `registrosDoCorpo(corpo, { porLinha: true })` numera as linhas.
- Enumerados legíveis: origens CADASTRO, ORCAMENTO, PEDIDO, FATURAMENTO, LOTE_MONTAGEM; cópias QUANTIDADE_ITEM, FIXO,
  ESTOQUE_ATUAL, ESTOQUE_GERAL, ESTOQUE_REAL; ordem DESCRICAO, CODIGO, LOCAL; situação/indexado TODOS, S, N.
- Custos (`produto.custo_medio`, `produto.ultimo_custo`) só saem com a 009.11, como nas outras etiquetas.
- A emissão é registrada como nas demais origens, com o produto, a linha e o documento no detalhe.
