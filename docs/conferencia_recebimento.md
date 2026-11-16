# Conferência do recebimento (separação do pedido de compra)

Compras > Pedidos > **Conferência do recebimento**: conferir o que chegou do fornecedor antes da nota de entrada.
O aplicativo é o caminho principal; o SAX Web tem as mesmas condições (leitor e digitação). Substitui, na web,
a "Separar produtos" (F7) dos pedidos de compra do SAX desktop (`VENDAS/SeparPedido.pas` com `COMP_VEND = 'C'`).

## Decisões aprovadas (13/11/2026)

| # | Decisão |
|---|---|
| 1 | Na tela o nome é "Conferência do recebimento" (permissões do desktop: 028.09 Separar produtos, 028.10 Alterar setor). |
| 2 | Aplicativo como caminho principal; o SAX Web com as mesmas condições. |
| 3 | Conferência às cegas com parâmetro próprio da empresa (`empresa_parametros.conferencia_cega_compra`), separado do da venda. |
| 4 | Produto lido fora do pedido (e as demais leituras recusadas) vira ocorrência, para mensurar depois (tela Ocorrências da separação, 1017, tipo de pedido "Compra"). |
| 5 | Fotos de avaria entram agora (ocorrência AVARIA + fotos). |
| 6 | O lote/série é criado na conferência (lote novo nasce com o fornecedor do pedido). |
| 7 | Cada leitura soma a quantidade do código de barras (a embalagem), convertida para a unidade do item. |
| 8 | Conferir acima do pedido segue o parâmetro do sistema `SEPAR_SUPERIOR_COMPRA`. |
| 9 | A separação automática (`SEPAR_AUTO_COMPRA`) não separa itens reprovados. |
| 10 | A baixa manual do pedido zera a quantidade separada dos itens. |
| 11 | Os defeitos do desktop não são corrigidos no desktop. |
| 12 | O faturamento de entrada continua no desktop, usando o que a conferência gravou. |
| — | Sem correção dos dados antigos (itens com separado negativo, pedidos baixados com separado). |

## Onde grava

Os mesmos campos que a nota de entrada do desktop lê (com `transacoes.VERIF_SEPAR_PROD = 'S'` só entra o
separado; os lotes da nota vêm de `lotes_series_comp`):

| Campo | O quê |
|---|---|
| `pro_comp.QTDE_SEPARADA` | conferido do item, na unidade do item |
| `lotes_series_comp` | lotes/séries conferidos (pela rotina única de estoque: `estoque.separarLotesCompra`) |
| `cad_comp.SIT_SEPAR` | N nada conferido, P falta algum item, I tudo conferido |
| `cad_comp.SETOR` / `DATA_INICIO_SEPARACAO` | setor da conferência e início |
| `xlog.separacao_sessao` / `separacao_ocorrencia` (`TIPO_PEDIDO = 'C'`) | sessões, leituras e ocorrências |
| `principal.fotos_separacao` (`TIPO_PEDIDO = 'C'`) | fotos de avaria |

Script: `scripts_banco/script_conferencia_recebimento.sql` (aplicar antes de subir a API: o model de
`fotos_separacao` passa a ler `TIPO_PEDIDO`).

## Regras

- Só pedido **AI**, **AP** ou **FP**; só itens aprovados (`APROVADO = 'A'`) com saldo ou já conferidos.
- **Disponível** = `QUANTIDADE - QTDE_MOV` (o que ainda não entrou por nota). Conferido acima disso só com
  `SEPAR_SUPERIOR_COMPRA = 'S'` (senão 422 e a leitura vira ocorrência `ACIMA_DO_VENDIDO`, mostrada como "Acima do pedido").
- **Leitura** (decisão 7): cada item traz `codigos: [{ codigo, quantidade, origem }]`, já com a quantidade que a
  leitura soma na unidade do item: `unid_prod.FATOR_QTDE` da embalagem do código ÷ `pro_comp.FATOR_QTDE`. Códigos
  de `pro_comp_cod_barras` usam o fator da unidade pela sigla; código, nº do fabricante, nº original e outro código
  do produto somam 1 unidade básica. Comparação sem diferenciar maiúsculas. Código em mais de um item: o primeiro
  com saldo.
- **Lotes**: produto com `CONTR_LOTE_SERIE = 'S'` informa os lotes do conferido (soma igual; série vale 1). Lote
  existente do produto (código ou produto + lote + série) é reaproveitado; o novo nasce com o fornecedor, fabricação e
  validade (obrigatória com `EXIGIR_PRAZO_VALIDADE_LOTE_MONT`). Tipo do controle em `parametros.tipo_lote`
  (L lote, S série, A lote e série). Lote deste pedido que deixa de ser usado e não tem saldo, movimento nem outro
  documento sai do cadastro.
- **Setor**: o do pedido; senão `empresas.SETOR_PADRAO_SEPAR_PED`. Trocar exige 028.10.
- **Às cegas**: com `parametros.conferencia_cega = true`, a tela não mostra pedido, saldo nem já recebido; só o
  conferido. As diferenças aparecem no resumo final.
- Tudo numa transação, com auditoria (`log_alteracao` + log do desktop) e o histórico no pedido.

## Endpoints (todos exigem 028.09)

| Método | Rota | Corpo / retorno |
|---|---|---|
| GET | `/conferencia_recebimento?texto=&empresa=&conferencia=N,P&offset=&limit=` | `{ total, data: [{ codigo, fornecedor_nome, fornecedor_cidade, empresa_nome, data_pedido, data_recebimento, pedido_fornecedor, situacao_rotulo, sit_separ, conferencia_rotulo, itens, itens_conferidos }] }` |
| GET | `/conferencia_recebimento/:id` | cabeçalho, `conferivel`/`motivo_bloqueio`, `setor`, `setores`, `sessao_em_andamento`, `parametros { permitir_acima, tipo_lote, exigir_validade_lote, setor_padrao, separacao_automatica, conferencia_cega }`, `permissoes { trocar_setor }`, `itens: [{ sequencia, produto, descricao, referencia, unidade, fator, fracionavel, quantidade, ja_recebido, disponivel, conferido, controla_lote, produto_ativo, codigos, lotes: [{ lote_serie_id, lote, serie, validade, fabricacao, quantidade }], fotos }]` |
| POST | `/conferencia_recebimento/:id/iniciar` | `{ origem: 'APLICATIVO' \| 'SAX_WEB', estacao, versao_app }` → `{ sessao_id }` (reaproveita a sessão aberta do usuário) |
| POST | `/conferencia_recebimento/:id/ocorrencias` | `{ sessao_id, ocorrencias: [{ tipo, codigo_lido, produto, sequencia, quantidade_pedido, quantidade_conferida, fator, mensagem, data_hora }] }` → `{ gravadas }` |
| PUT | `/conferencia_recebimento/:id` | `{ sessao_id, setor, itens: [{ sequencia, quantidade, lotes }], encerrar, leituras }` → `{ situacao_conferencia, conferencia_rotulo, setor, faltas, sobras, lotes, avisos, itens }`; itens não enviados ficam como estão; com `encerrar` fecha a sessão e grava FALTA dos itens abaixo do saldo |
| POST | `/conferencia_recebimento/:id/cancelar` | `{ sessao_id, leituras }`: fecha a sessão sem gravar |
| GET | `/conferencia_recebimento/:id/fotos?sequencia=` | fotos com `imagem_base64` |
| POST | `/conferencia_recebimento/:id/fotos` | `{ sessao_id, sequencia, descricao, fotos: ['data:image/jpeg;base64,...'] }` (até 5, 8 MB cada; mande comprimidas) → ocorrência AVARIA + fotos |
| DELETE | `/conferencia_recebimento/:id/fotos/:foto` | exclui a foto |

Erros: 403 (sem permissão, mensagem com o caminho), 404 (pedido de empresa não liberada ou inexistente),
409 (situação), 422 (`message` + `problemas`).

Leitura de código que não é de nenhum item: mande `NAO_ENCONTRADO` só com `codigo_lido`; a API identifica o produto
pelo código e grava `FORA_DO_PEDIDO` (com o produto) quando ele existe no cadastro.

Tipos de ocorrência: `NAO_ENCONTRADO`, `FORA_DO_PEDIDO`, `ACIMA_DO_VENDIDO` (acima do pedido), `LOTE_SERIE`,
`PRODUTO_INATIVO`, `AVARIA`, `FALTA`, `OUTRO`.

## Parâmetros (catálogo, assunto "Compras: conferência do recebimento")

Sistema: `SEPAR_SUPERIOR_COMPRA`, `EXIGIR_PRAZO_VALIDADE_LOTE_MONT`. Empresa: `conferencia_cega_compra` (só web),
`SETOR_PADRAO_SEPAR_PED`, `UTILIZA_LEITOR` (só desktop), `SEPAR_AUTO_COMPRA`.

## Defeitos do desktop (não replicados; decisão 11: não corrigidos no desktop)

A trava de faturado/baixado olha `SIT_SEPAR`; a separação de compra mexe no pedido de venda de mesmo número
(status, `movimento_pro_orca`, `lotes_series_orca`); a separação de venda com leitor (`uSeparPedidoComLeitorFaturamento`)
apaga `lotes_series_comp` da compra de mesmo número; sem transação; a baixa não zerava o separado; a automática
separava reprovados; o leitor ignora o fator; lote novo sem fornecedor; a nota pode deixar o separado negativo.
