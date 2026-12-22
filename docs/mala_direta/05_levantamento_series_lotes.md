# Mala direta de séries/lotes — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqSeriesLotes` (Utilitários > Etiquetas > Série/Lotes), permissão **349.01** (Acessar), na aba Venda e
Faturamento.

No SAX Web:

- API: `GET /mala_direta/series_lotes` (linhas), `/opcoes`, `/produto/:id/opcoes` e `/linha` (services/mala_direta/series_lotes/);
- etiquetas: `POST /etiquetas/gerar` com a origem **SERIE_LOTE** (uma etiqueta por linha × cópias, até 2.000 linhas) e o modelo
  pronto `SERIE_LOTE_PIMACO_6180`;
- tela: Parâmetros > Mala direta de séries/lotes (`param/mailing_lots`), no saxweb3.0.

As partes comuns às malas diretas ficam em services/mala_direta/comum.js (filtros, limites), services/mala_direta/banco.js (consulta) e
controllers/mala_direta/base.js (permissão e erros). No saxweb3.0: app/Controllers/Param/Mailing_base.php (página e exportação) e
public/dist/js/helpers/mala_direta/ (filtros, grid e página).

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Origem das linhas | Outros (cadastro), Orçamento, Pedido, Faturamento (nota de saída) e Lote de montagem |
| Filtros do cadastro | marca, grupo/subgrupo, situação, indexado e setor do local |
| Cópias | número fixo ou a quantidade do item do documento |
| Linha avulsa | produto (que controla lote/série) e uma série/lote dele, com a quantidade e as cópias |
| Impressão | térmica, matricial ou HTML com as variáveis abaixo |

Variáveis do desktop e a chave no SAX Web (services/etiquetas/variaveis.js, origem SERIE_LOTE):

| Desktop | SAX Web | O que é |
|---|---|---|
| B4 | `lote.codigo` | Código da série/lote |
| B5 | `lote.serie` | Série |
| B6 | `lote.lote` | Lote |
| B7 | `lote.fornecedor` | Fornecedor (código / razão social) |
| B8 | `lote.fabricacao` | Data de fabricação |
| B9 | `lote.validade` | Data de validade |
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
| — | `documento.tipo` | Origem da linha |
| — | `documento.numero` | Número do documento |
| P1 | `documento.pedido` | Pedido |
| — | `documento.item` | Item do documento |
| — | `documento.complemento` | Complemento do item |
| P2 | `documento.cliente_codigo` | Código do cliente |
| P3 | `documento.cliente` | Cliente / destinatário |
| — | `documento.cidade` | Cidade do cliente |
| — | `documento.uf` | UF do cliente |
| — | `documento.transportadora` | Transportadora |
| — | `documento.tipo_pedido` | Tipo de pedido |
| — | `documento.lote_montagem` | Lote de montagem |

## 2. Diferenças intencionais

1. **Busca** por palavras do produto, do lote ou da série.
2. **Na nota, só a série/lote do faturamento** (TIPO = 'F'): o desktop podia trazer a de outro movimento de mesma chave.
3. **Quantidade** da linha é a do item do documento.
4. **Ordem por validade**, com os lotes sem validade no fim.
5. Validade e fabricação vazias saem em branco (não 30/12/1899).
6. Consultas parametrizadas e só documentos das empresas liberadas.
7. O layout fixo de um cliente específico não foi portado: o cliente cria o modelo em Configurações de etiquetas.

## 3. Decisões

- A linha é a chave da geração, porque a mesma série/lote pode repetir em itens diferentes do documento.
- Enumerados: origem CADASTRO, ORCAMENTO, PEDIDO, FATURAMENTO, LOTE_MONTAGEM; cópias FIXO, QUANTIDADE_ITEM; ordem DESCRICAO, CODIGO, VALIDADE.
- O setor do local precisa estar liberado; sem ele, vale o do cadastro do colaborador.
- Custos só saem com a 009.11. A tela não manda valores: preço, lote e documento são lidos de novo na geração.
