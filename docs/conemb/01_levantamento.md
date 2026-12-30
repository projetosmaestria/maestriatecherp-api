# Importação do Arquivo CONEMB — levantamento e decisões (09/12/2026)

Tela do SAX desktop: **Compras > Arquivos Transportadora > Importação do arquivo CONEMB**
(`_Shared/uFrmImportacaoArquivoConemb.pas`, aberta por `u_menucompra.pas` `MenuImportacaoArquivoCONEMBClick`;
permissão 466.01, na árvore em *Aba Venda e Faturamento > Faturamento > 466 - Importação do Arquivo CONEMB*).
Fonte conferido: `C:\Sax` develop (8f0dc86a23).

O CONEMB (layout PROCEDA 3.1) é o arquivo que a transportadora manda com os conhecimentos de frete emitidos. A tela lê o
arquivo, mostra os conhecimentos e, com os dados do rodapé (empresa, transação, série, fornecedor emitente, embarcador,
comprador, plano de contas, centro de custo, forma e tipo de pagamento), lança cada conhecimento como nota de entrada
(CT-e), com os componentes do frete e as contas a pagar, e liga as notas de venda transportadas ao conhecimento,
marcando a coleta no rastreio do pedido.

## Escopo

| Desktop | SAX Web |
|---|---|
| Abrir arquivo e mostrar os conhecimentos (registros 000/320/321/322/329) | sim — prévia antes de gravar, com as notas da transportadora e os já lançados |
| Rodapé "Dados do faturamento" | sim, com busca de fornecedor e vendedor; emitente e embarcador sugeridos pelo CNPJ do arquivo |
| Gravar: cad_nf, mvto_cte, ct_pagar | sim, numa transação só |
| Nota referenciada (fatur_refer) e coleta no rastreio com histórico | sim |
| AnyMarket (pendência RASTREIO_TRANSPORTADORA) | sim |
| Fila da API SAX (RASTREIO_PEDIDO) | não: só a API do desktop a lia, e ela saiu de uso (30/12/2026) |
| Relatório do final (importados e já existentes) | sim — painel de resultado com impressão |
| Registros 323/324 (ocorrências e complementos de entrega) | ignorados, como no desktop |

## Tabelas

- `principal.cad_nf` — o conhecimento (`TABELA 'C'`, `CLI_FOR 'F'`, `FRETE` C/F, `TOTAL_NF = VALOR_FRETE`,
  `ID_EMITENTE`, `ID_REMETENTE`, `CODIGO_NUMERO_CHAVE_CTE`, `CHAVE_NFE`). Gravado só com as colunas que o banco tem
  (`nota_saida_nucleo/colunas`).
- `principal.mvto_cte` — PESO BASE DE CALCULO (tipo P, KG) e os componentes FRETE PESO, FRETE VALOR, OUTROS VALORES,
  PEDAGIO, GRIS/ADEME, SEC/CAT, ITR e DESPACHO.
- `financeiro.ct_pagar` — parcelas pela forma de pagamento; documento `SERIE-000001234` + `pp-tt`.
- `principal.fatur_refer`, `codigo_rastreamento`, `historico_codigo_rastreamento`, `pendencias_integracao`,
  `fila_api_sax` (com `parametro_api_sax.FILA_ATIVA`).

Nenhuma alteração de banco é necessária.

## Decisões e diferenças em relação ao desktop

1. **Uma transação por arquivo**: o desktop grava sem transação; se cair no meio, metade do arquivo fica lançada. Na
   web ou entra tudo, ou nada.
2. **Prévia antes de gravar**: mostra para cada conhecimento se já está lançado e a situação de cada nota (encontrada,
   não encontrada, mais de uma, sem série etc.).
3. **"Já lançado"** = mesma empresa + série + número **do mesmo fornecedor** (emitente do arquivo ou o escolhido), ou a
   mesma chave do CT-e. O desktop olhava só empresa+série+número e pulava conhecimento de outra transportadora com o
   mesmo número. Conhecimento repetido dentro do arquivo é gravado uma vez só.
4. **Contas a pagar só quando a transação gera financeiro**. O desktop gerava as parcelas sempre que havia forma de
   pagamento. O plano, a forma e o tipo de pagamento só são obrigatórios nesse caso.
5. **Endereço do fornecedor nas colunas certas**: o desktop gravava o bairro em `NUMERO_CLI_FOR`, o número em
   `CIDADE_CLI_FOR` e a cidade em `BAIRRO_CLI_FOR`.
6. **Plano e centro de custo**: o desktop gravava o centro de custo em `cad_nf.CENTRO_CUSTO`, que é a coluna do plano de
   contas. A web grava o plano em `CENTRO_CUSTO` e o centro de custo em `DEPART`, como as outras notas.
7. **Parcelas**: mesmo vencimento do desktop (1ª = emissão + dias de entrada; intervalo múltiplo de 30 soma meses, senão
   dias). O valor é arredondado em centavos e a diferença fica na última parcela, para a soma bater com o frete (o
   desktop gravava o valor sem arredondar, e a soma podia passar um centavo).
8. **Nota com série em branco** no arquivo é procurada só pelo número; o desktop pulava essa nota.
9. **Nota com mais de uma correspondência** (mesmo número, transportadora e empresa) não é ligada; aparece na prévia.
10. **Rastreio**: só muda o que não tem coleta nem entrega, como no desktop; o código vazio recebe o número do
    conhecimento e a previsão vem do pedido. A web não grava `MAGENTO_ID` com o código da nota (o desktop gravava).
11. **AnyMarket** só quando a integração está ativa com "Atualizar pedido com CONEMB" e o pedido veio do AnyMarket.
12. **Teto de gastos** aplicado às parcelas, como nas outras entradas do SAX Web.
13. Mantido como no desktop: "OUTROS VALORES" recebe o valor do ICMS com a alíquota.

## API

- `GET /conemb/opcoes` — empresas, transações (tipo H, entrada) com séries, planos, centros, formas, tipos de pagamento.
- `GET /conemb/fornecedores?q=`, `GET /conemb/vendedores?q=` — buscas do rodapé.
- `POST /conemb/previa` — `{ nome, conteudo (base64), dados? }`, até 5 MB.
- `POST /conemb/importar` — idem com `dados` completos; 201 com importados, existentes e resumo; 422 com a lista dos
  problemas; 403 sem a 466.01.

Código: `services/compras/conemb/{leitor,regras,consulta,gravacao}.js`, `controllers/compras/conemb.js`,
`routes/compras/conemb.js`. Testes: `test/compras/conemb.test.js`.
