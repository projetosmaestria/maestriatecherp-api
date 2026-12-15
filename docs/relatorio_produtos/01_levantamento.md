# Relatório de produtos (TRel_Produtos)

Desktop: `_Shared/RelProdutos.pas` / `.dfm` (caption "Produtos"), aberto em Compras > Relatórios > Produtos e no botão
Relatório do cadastro de produtos, com a permissão **009.05** (Cadastros > Produtos > 009 - Cadastro > Relatórios).

SAX Web: Compras e Estoque > Estoque > Relatório de produtos.

- API: `GET /relatorio_produtos` e `GET /relatorio_produtos/opcoes`;
- código: `controllers/compra/relatorio_produtos.js`, `services/estoque/relatorio_produtos.js`;
- testes: `test/compra/relatorio_produtos.test.js`.

## O que o desktop faz

O desktop monta uma consulta sobre `publico.cad_prod` com estas ligações:

- unidade de fator 1 (`unid_prod`);
- `prod_setor` dos setores com `EST_ATUAL = 'X'`;
- classificação fiscal, último fornecedor, foto 1, subgrupo, grupo, marca e categoria;
- `prod_tabprecos` da tabela padrão do usuário.

O resultado sai em HTML, texto ou Excel.

### Filtros

| Filtro | Como o desktop aplica |
|---|---|
| Código | De/até |
| Grupo | Inicial/final |
| Subgrupo, marca, último fornecedor, classificação fiscal (código), setor, categoria | Um valor de cada |
| Local do produto | `PS.LOCAL_PRODUTO` |
| Situação | (TODAS) / ATIVO / INATIVO |
| Indexado, no site, com fotos, com observações | (TODOS) / SIM / NÃO |
| Tipos de produto | 12 caixas |
| Data | De cadastro ou de recadastro |
| Lançamento | "Somente em lançamento", com período |
| Promoção | "Somente em promoção", na tabela padrão e com validade vigente |
| Integração | Canal de integração, com a opção "não integrados" |

### Ordem, agrupamento e estoque

- **Ordem:** código, código de barras, referência, descrição ou local.
- **Agrupar:** grupo, marca, classificação fiscal ou categoria.
- **"Separar estoque por setor":** sem `GROUP BY`, uma linha por produto × setor.

### Campos

São 26 campos (`clbCampos`), e o desktop marca só a descrição:

| Nº | Campo | Nº | Campo |
|---|---|---|---|
| 1 | Código | 14 | Data da última compra |
| 2 | Cód. barras/Núm. fabricante | 15 | Grupo |
| 3 | Identificação 1 | 16 | Subgrupo |
| 4 | Identificação 2 | 17 | Garantia |
| 5 | Descrição | 18 | Peso |
| 6 | Descrição reduzida | 19 | Controle lote/série |
| 7 | Indexado | 20 | Curva |
| 8 | Local | 21 | Ativo |
| 9 | Unidade | 22 | Classificação fiscal |
| 10 | Estoque atual | 23 | Descrição da classificação fiscal |
| 11 | Custo médio (× índice nos indexados) | 24 | Estoque mínimo |
| 12 | Último custo | 25 | Marca |
| 13 | Último fornecedor | 26 | Aplicação |

### Exibir

Estas seções saem só no modo texto:

- **Composição:** `com_prod`.
- **Serviços:** `com_serv`.
- **Associados:** `assoc_prod`.
- **Clientes que compraram no período:** notas de venda (transação V) não canceladas, por cliente. Mostra:
  - quantidade;
  - valor unitário médio;
  - total com desconto;
  - última venda e série-número.
- **Fornecedores que venderam no período:** notas de compra (transação C), por fornecedor. Mostra telefone, fax, valor
  unitário e data. O desktop criava uma tabela temporária por produto.

## Uso nas bases

As contagens foram feitas só com SELECT.

| Base | Produtos | Composição | Serviços | Associados | Cripto do custo | Indexados |
|---|---|---|---|---|---|---|
| eletran2015 | 619 (352 ativos) | 0 | 0 | 0 | 0 | 0 |
| zangraf_xkey | 3.660 | 2.272 | 31 | 0 | 0 | 0 |

Outros dados:

- **eletran2015:**
  - 76 produtos no site e 238 com lançamento;
  - 55 unidades com código Mercos;
  - tabelas de integração quase vazias;
  - 1,6 milhão de movimentos.
- **zangraf_xkey:** 4 locais e 5 categorias.
- **Demais bases do servidor 192.168.100.241:** não responderam (tabelas sem os arquivos de dados).

## Como ficou no SAX Web

- **Mesmos filtros.** A diferença é que grupo, subgrupo, marca, categoria e último fornecedor são listas de escolha
  múltipla, no lugar da faixa ou do valor único. A classificação fiscal é pelo **NCM**, com "começa com", no lugar do
  código interno.
- **Setores:** o estoque e o local vêm só dos setores **liberados ao usuário**. Sem setor escolhido, são os que compõem
  o estoque atual. O desktop somava os setores `EST_ATUAL = 'X'` de todas as empresas.
- **Saldo pela unidade base:** `unidades.sql.saldoBase`. O desktop dividia pelo fator da unidade base, que é sempre 1.
- **Local:** todos os locais distintos do produto nos setores, separados por vírgula. O desktop mostrava um qualquer.
- **Custos:** o custo médio e o último custo só saem com **009.11** (Visualizar custos). O desktop não conferia.
- **Integrações:** a lista mostra só os canais com produtos ligados na base.
  - O desktop mostrava os de integração ativa no login.
  - O "MKX" ficou de fora porque é o mesmo que o filtro "No site".
- **Campos:** o padrão traz código, descrição, unidade e estoque atual. O desktop trazia só a descrição.
- **Separar estoque por setor:** vira a seção "Estoque por setor" de cada produto. As exportações em planilha saem com
  uma linha por setor, como o Excel do desktop.
- **Clientes e fornecedores:**
  - o período é obrigatório e tem no máximo **2 anos**;
  - só entram as notas das **empresas liberadas** ao usuário;
  - para os fornecedores, o valor e a data são os da **última** compra (o desktop pegava uma linha qualquer do
    `GROUP BY`) e a resposta inclui também a quantidade de compras.
- **Desempenho:**
  - **Paginação:** feita no banco, com subtotais (quantidade de produtos) por grupo numa consulta agregada.
  - **Seções:** uma consulta por seção para a página inteira.
  - **Clientes e fornecedores:**
    - a consulta sai em lotes de 100 produtos;
    - ignora os índices `TIPO` e `CANCELADA` de `mvto_produtos`. Com eles, o MySQL 5.6 cruzava os dois índices e lia
      quase a tabela toda: 57 s para 200 produtos em 1,6 milhão de movimentos. Sem eles, começa pela data da nota ou
      pelo produto;
    - em base sem esses índices, repete a consulta sem a dica.
- **Exportação:** até 20.000 produtos, ou 3.000 com seções por produto. Acima disso, a resposta é 400 com o pedido para
  restringir os filtros.
- **Ficaram de fora:**
  - "Criptografar custo médio": nenhuma base consultada usa `CRIPTO_CUSTO`;
  - linhas em branco, escolha de impressora e formatos HTML/texto/Excel: o SAX Web exporta em PDF, XLSX e CSV.
