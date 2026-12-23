# Nota de entrada: lançar pelos Documentos fiscais recebidos (entrega 4)

Decisão 17 do [levantamento](01_levantamento.md) e etapa 6 do [manifesto do destinatário](../manifesto_destinatario/README.md). Sem mudança de estrutura no banco.

## Como ficou

- **NF-e:** "Lançar a entrada" (prévia e "Mais ações") abre a nota de entrada na empresa do documento. Ao escolher a transação, a conferência da [importação do XML](03_importar_xml.md) abre com o XML já gravado.
- **CT-e:** "Lançar o frete" abre uma janela com os dados do lançamento e a conferência de cada conhecimento. O botão "Lançar CT-e" faz o mesmo com vários marcados, até 50, de uma empresa por vez.
- **Código:** `services/compra/documento_recebido/` (`regras`, `cte`, `xml`, `vinculo`); no front, `sales/received_documents/utils/lancar_cte.js` e `financial/billings/utils/importar_xml_nota.js`.

| Rota | O que faz |
|---|---|
| `GET /dfe/documentos/:id/entrada` | XML da NF-e para a tela da nota |
| `POST /dfe/documentos/cte/conferir` | Listas da janela e o que será lançado, sem gravar |
| `POST /dfe/documentos/cte/lancar` | Grava as notas de frete e devolve o resultado de cada CT-e |

As três exigem 1043.04 (Lançar entrada) **e** 032.01 (Entradas), além da consulta do tipo do documento.

## Regras

| Assunto | Regra |
|---|---|
| Não pode lançar | Cancelado, denegado, já lançado, sem o XML completo, NF-e desconhecida ou não realizada, CT-e em desacordo. A API devolve o texto em `motivo_sem_lancar`; a gravação da nota de entrada recusa a mesma chave por qualquer tela |
| Já lançado | Nota não cancelada **da mesma empresa** com a chave. Antes, a nota de saída de uma filial marcava como lançada a NF-e recebida pela outra |
| Transação do frete | Tipo H de entrada, da empresa, com série de terceiros modelo 57 |
| Valor | `vRec`; zerado, `vTPrest` |
| CFOP | Relação da transação; sem ela, o escolhido (inicia com o padrão da empresa); sem escolha, o final do CFOP do CT-e. O primeiro dígito segue o do CT-e (5→1, 6→2, 7→3) |
| ICMS | Só quando a transação credita o tributo, com os valores do XML |
| Transportadora | Precisa estar cadastrada e ativa como fornecedor |
| CT-e de anulação | Não é lançado |
| Frete pago por outra empresa | Pede confirmação em cada CT-e |
| Contas a pagar | Quando a transação gera financeiro: um título, uma parcela, com o teto de gastos conferido |
| Notas transportadas | As que já estão no SAX, da mesma empresa, ficam referenciadas na nota de frete |
| Vários CT-e | Cada um na própria transação do banco: o que falha não impede os outros |
| Exclusão da nota | Solta o documento, que pode ser lançado de novo |

Parâmetro novo na tela Parâmetros da empresa: **CFOP padrão de entrada do CT-e** (`param_cte.CFOP_CTE_PADRAO_ENTRADA`, já existente no desktop).

## Revisão do banco (consulta na base de testes)

| Tabela | Situação |
|---|---|
| `nfe_destinadas` | `NOTA_FISCAL_CTE_ID` todo nulo; índices de empresa e chave já existem. Ao soltar, a web grava `NULL` (o desktop grava `0`; os dois são lidos como "não lançado") |
| `cad_nf` | Índice em `CHAVE_NFE`. Nas notas de frete, `NUMERO_NF` é o `nCT` e `CTE_NUMERO`, o `cCT` |
| `mvto_cte` | Componentes do frete (S) e medidas da carga (P) |
| `fatur_refer` | 344 de 400 notas de frete têm notas referenciadas |

## Diferenças em relação ao desktop

- Lançar **não** registra a confirmação da operação na SEFAZ. O desktop confirma sozinho; na web a manifestação continua sendo uma ação da pessoa.
- Remetente ou destinatário sem cadastro só gera aviso; o desktop recusa o CT-e.
- CST e valores vêm do XML de cada CT-e, e não de um valor único para todos.
- Frete pago por outra empresa pede confirmação; o desktop não confere.
- A nota de frete lançada (inclusive pelo CONEMB) pode ser excluída pela web. A coleta de rastreio que o CONEMB marcou não é desfeita.

## Demonstração

`demo/dados/documentos_recebidos.js` (documentos pelo simulador da SEFAZ) e `demo/dados/nota_entrada_frete.js` (série modelo 57 e uma das duas transportadoras cadastrada).
