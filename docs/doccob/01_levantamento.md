# Importação do Arquivo DOCCOB — levantamento e decisões (14/12/2026)

Tela do SAX desktop: **Compras > Arquivos Transportadora > Importação de Arquivo DOCCOB**
(`_Shared/uFrmImportacaoArquivoDoccob.pas`, leitor em `_Shared/objetos/uArquivoDoccob.pas`, aberta por `u_menucompra.pas`
`MenuImportacaoArquivoDOCCOBClick`; permissão 491.01, "Arquivo DOCCOB", na árvore em *Aba Venda e Faturamento > Compra >
Arquivos Transportadora*).

O DOCCOB (layout PROCEDA 3.0A) é o arquivo de cobrança que a transportadora manda: cada documento de cobrança (fatura)
traz os conhecimentos de frete cobrados e as notas de cada conhecimento. A tela lê o arquivo, mostra os conhecimentos
(em vermelho os que não têm nota de entrada de conhecimento de transporte com o mesmo número) e, com a empresa, a
transportadora, o plano financeiro, o tipo de pagamento, a data de lançamento, o vencimento e a competência, lança a
fatura como conta a pagar.

## Uso

Numa base conferida (só leitura, contagem), 252 títulos gerados pela tela entre 06/2024 e 02/2026, quase sempre um
documento por arquivo, com 1 a 43 conhecimentos; dois documentos foram lançados duas vezes.

## Escopo

| Desktop | SAX Web |
|---|---|
| Abrir o arquivo (registros 000/350/351/352/353/354) | sim, com prévia antes de gravar; o 355 é lido para conferir o total |
| Transportadora pelo CNPJ do 351 | sim, sugerida (sem ela, pelo emissor do primeiro conhecimento) |
| Cliente do destinatário pelo CNPJ/CPF | sim |
| Conhecimento em vermelho sem nota de entrada tipo H | sim — "CT-e não lançado" |
| Pergunta quando já há título com o documento | sim — os já lançados ficam de fora, a não ser que o usuário marque para lançar de novo |
| Gravar `ct_pagar` e o log | sim, numa transação, com auditoria |

## Tabela

- `financeiro.ct_pagar` — DOCUMENTO `COB` + número do documento, FORNECEDOR = transportadora, VALOR = valor do
  documento, VENCIMENTO, CENTRO_CUSTO = plano financeiro, DEPART = centro de custo (opcional), PARCELA 1, SERIE 0,
  COMPRADOR = usuário, DATA_LANCAMENTO, TIPO_PAGAMENTO, COMPETENCIA, HISTORICO "Arquivo <nome>" + "(Cte: n/ Valor: x)".
  Gravado só com as colunas que o banco tem (`nota_saida_nucleo/colunas`).
- Leituras: `empresas` (CNPJ), `cad_forn`, `cad_clie` (CPF), `cad_nf` + `transacoes` (CT-e lançado), `plano_financeiro`
  (TIPO 'O'), `centro_custo`, `tip_rece`.

Nenhuma alteração de banco é necessária.

## Decisões e diferenças em relação ao desktop

1. **Um título por documento de cobrança**: o desktop guardava os campos do último 352 lido e lançava um título só,
   mesmo com vários documentos no arquivo (os conhecimentos dos outros iam para o histórico, mas o valor não). A web
   lança um título para cada documento.
2. **Uma transação por arquivo**: ou entram todos os títulos, ou nenhum.
3. **Documento já lançado** (`ct_pagar.DOCUMENTO` = `COB<número>`, em qualquer empresa e fornecedor, como o desktop):
   aparece na prévia com os títulos encontrados e não é lançado, a não ser que o usuário marque "Lançar de novo"
   (o desktop perguntava "Deseja continuar?").
4. **Documento com ação "E"** (a transportadora excluiu a cobrança), **sem valor** ou **repetido no arquivo** não é
   lançado. O desktop não olhava a ação e deixava o botão desabilitado só com valor zero.
5. **Registro 354 nas posições do layout**: série na posição 4 (3) e emissão na 15 (8). O desktop lia a série a partir da
   posição 3 (levando o "4" do identificador) e o ano da emissão a partir da 18.
6. **Nota no conhecimento certo**: cada 354 fica no 353 anterior. O desktop casava conhecimento e nota pela posição na
   lista e dava erro quando um conhecimento tinha mais de uma nota ou nenhuma.
7. **Data limite em branco ou zerada** fica vazia (o desktop parava com "data inválida").
8. **CT-e lançado** = nota de entrada de transação tipo H com o número do conhecimento, não cancelada, nas empresas
   liberadas e da transportadora escolhida. O desktop olhava só o número, em qualquer empresa e de qualquer fornecedor.
9. **Vencimento por documento**: vem o do arquivo e pode ser mudado na prévia (o desktop deixava mudar o do único
   título).
10. **Histórico** com o nome do arquivo (o desktop gravava o caminho inteiro no computador do usuário).
11. **Centro de custo** opcional, gravado em `DEPART` (o desktop gravava 0); conta no teto de gastos, conferido antes
    de gravar como nas outras entradas do SAX Web.
12. **Empresa sugerida** pelo CNPJ do remetente das notas, entre as empresas liberadas; só empresas liberadas podem ser
    escolhidas (o desktop listava todas).
13. **Total do 355** diferente da soma dos documentos vira aviso na prévia (arquivo possivelmente incompleto).
14. Mantido como no desktop: desconto, juros e ICMS do documento aparecem na prévia, mas o título é lançado pelo valor
    do documento, sem desconto.

## API

- `GET /doccob/opcoes` — empresas liberadas, planos analíticos, centros de custo, tipos de pagamento e os padrões
  (data de lançamento de hoje e a competência do mês).
- `POST /doccob/previa` — `{ nome, conteudo (base64), dados? }`, até 5 MB.
- `POST /doccob/importar` — idem com `dados` completos (`empresa`, `fornecedor`, `plano`, `centro_custo`,
  `tipo_pagamento`, `data_lancamento`, `competencia`, `vencimentos`, `confirmar_existentes`); 201 com os títulos e os
  documentos não lançados; 422 com os problemas ou sem documento a lançar; 403 sem a 491.01 ou pelo teto de gastos.

Código: `services/compras/doccob/{leitor,regras,consulta,gravacao}.js`, `controllers/compras/doccob.js`,
`routes/compras/doccob.js`. Testes: `test/compras/doccob.test.js`.

### Exemplo de prévia (dados fictícios, resumido)

```json
{
  "arquivo": { "nome": "DOCCOB_TESTE.txt", "transportadora": { "cnpj": "11222333000181", "nome": "TRANSPORTES TESTE LTDA" } },
  "resumo": { "documentos": 1, "importar": 1, "existentes": 0, "valor_importar": 150.5, "conhecimentos": 2,
              "conhecimentos_lancados": 1, "total_fretes": 150.5, "notas": 2, "total_confere": true, "erros": 0 },
  "sugestoes": { "fornecedor": { "codigo": 23, "nome": "TRANSP TESTE" }, "empresa": { "codigo": 1, "nome": "01 - MATRIZ" } },
  "documentos": [{
    "numero": "4321", "titulo": "COB4321", "emissao": "2026-12-10", "vencimento": "2026-12-20", "vencimento_titulo": "2026-12-20",
    "valor": 150.5, "total_fretes": 150.5, "diferenca": 0, "situacao": "importar", "situacao_texto": "Será lançado", "existentes": [],
    "conhecimentos": [{ "numero": "1234", "valor_frete": 100.25, "cliente": { "codigo": 501, "nome": "CLIENTE TESTE", "uf": "PR" },
                        "lancado": { "nota": 900, "empresa": 1 }, "notas": [{ "serie": "1", "numero": "1501", "valor": 1500 }] }]
  }],
  "erros": []
}
```
