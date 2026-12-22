# Mala direta de grades — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqGrades` (Utilitários > Etiquetas > Grades), permissão **018.01** (Acessar), na aba Venda e
Faturamento.

No SAX Web:

- API: `GET /mala_direta/grades` (linhas), `/opcoes` e `/linha` (services/mala_direta/grades/); filtros da origem em
  services/mala_direta/origem.js, os mesmos das séries/lotes;
- etiquetas: `POST /etiquetas/gerar` com a origem **GRADE** (uma etiqueta por linha × cópias, até 2.000 linhas) e o modelo pronto
  `GRADE_PIMACO_6180`;
- tela: Parâmetros > Mala direta de grades (`param/mailing_grids`), no saxweb3.0.

As partes comuns às malas diretas ficam em services/mala_direta/comum.js (filtros, limites), services/mala_direta/banco.js (consulta) e
controllers/mala_direta/base.js (permissão e erros). No saxweb3.0: app/Controllers/Param/Mailing_base.php (página e exportação) e
public/dist/js/helpers/mala_direta/ (filtros, grid e página).

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Origem das linhas | Outros (cadastro), Orçamento, Pedido e Faturamento (nota de saída) |
| Filtros do cadastro | marca, grupo/subgrupo, situação e indexado |
| Cópias | número fixo ou a quantidade do item do documento |
| Grade avulsa | por código, código de barras, referência ou outro código, com a quantidade e as cópias |
| Preços | tabela padrão e as tabelas marcadas como Consulta 1 e Consulta 2 |
| Impressão | etiqueta posicional: cada linha do modelo diz o campo que sai |

Variáveis no SAX Web (services/etiquetas/variaveis.js, origem GRADE). Na etiqueta posicional do desktop, só os campos fixos têm código:

| Desktop | SAX Web | O que é |
|---|---|---|
| — | `grade.codigo` | Código |
| — | `grade.codigo_barras` | Código de barras (nº do fabricante) |
| — | `grade.referencia` | Referência (nº original) |
| — | `grade.outro_codigo` | Outro código |
| — | `grade.descricao` | Descrição |
| — | `grade.descricao_reduzida` | Descrição reduzida |
| — | `grade.grupo` | Grupo |
| — | `grade.subgrupo` | Subgrupo |
| — | `grade.marca` | Marca |
| — | `grade.local` | Local |
| — | `grade.preco` | Preço de venda |
| — | `grade.promocao` | Preço promocional |
| — | `grade.validade_promocao` | Validade da promoção |
| — | `grade.preco_vigente` | Preço vigente (promoção válida ou preço de venda) |
| — | `grade.tabela` | Nome da tabela de preços |
| — | `grade.preco_consulta1` | Preço de venda (tabela de consulta 1) |
| — | `grade.promocao_consulta1` | Preço promocional (tabela de consulta 1) |
| — | `grade.validade_promocao_consulta1` | Validade da promoção (tabela de consulta 1) |
| — | `grade.preco_vigente_consulta1` | Preço vigente (promoção válida ou preço de venda) (tabela de consulta 1) |
| — | `grade.tabela_consulta1` | Nome da tabela de preços (tabela de consulta 1) |
| — | `grade.preco_consulta2` | Preço de venda (tabela de consulta 2) |
| — | `grade.promocao_consulta2` | Preço promocional (tabela de consulta 2) |
| — | `grade.validade_promocao_consulta2` | Validade da promoção (tabela de consulta 2) |
| — | `grade.preco_vigente_consulta2` | Preço vigente (promoção válida ou preço de venda) (tabela de consulta 2) |
| — | `grade.tabela_consulta2` | Nome da tabela de preços (tabela de consulta 2) |
| — | `grade.custo_medio` | Custo médio |
| — | `grade.ultimo_custo` | Último custo |
| — | `linha.quantidade` | Quantidade (da linha) |
| Z99 | `linha.copias` | Cópias da linha |
| — | `linha.dados_adicionais` | Dados adicionais (digitado na tela) |
| — | `documento.tipo` | Origem da linha |
| — | `documento.numero` | Número do documento |
| — | `documento.pedido` | Pedido |
| — | `documento.item` | Item do documento |
| — | `documento.cliente_codigo` | Código do cliente |
| — | `documento.cliente` | Cliente / destinatário |
| — | `documento.cidade` | Cidade do cliente |
| — | `documento.uf` | UF do cliente |
| — | `documento.transportadora` | Transportadora |
| TP1–TP5 | `documento.tipo_pedido` | Tipo de pedido |

## 2. Diferenças intencionais (bugs do desktop corrigidos)

1. **Preço de cada grade na tabela certa**: o desktop ligava grade_tabprecos.GRADE ao código da tabela.
2. **Empresa da nota**: o filtro usa a empresa da nota (o desktop usava uma tabela que não estava na consulta).
3. **Tabela padrão** é a do colaborador (tabprecos_vendedor), como nas outras telas da web.
4. **Quantidade** da linha de documento é a do item.
5. **Preço vigente**: a promoção maior que zero e dentro da validade (ou sem validade); senão o preço. Promoção sem validade não
   imprime 30/12/1899.
6. **Dados adicionais** digitados por linha e **preencher marcados**.
7. Consultas parametrizadas e só documentos das empresas liberadas.

## 3. Decisões

- A linha é a chave da geração, porque a mesma grade pode repetir em itens diferentes do documento.
- Enumerados: origem CADASTRO, ORCAMENTO, PEDIDO, FATURAMENTO; cópias FIXO, QUANTIDADE_ITEM; ordem DESCRICAO, CODIGO.
- A quantidade do item vira as cópias arredondada, no mínimo 1 e no máximo 999.
- Custos só saem com a 009.11. O preço é lido de novo na geração: a tela não manda valores.
