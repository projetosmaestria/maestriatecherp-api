# Faturamento de entrada pelo app, fotos, aprovação de pagamentos e WhatsApp (XKEYchat)

Contrato da API usado pelo SAX Web (Gerenciador de faturamentos, Pagamentos, Parâmetros > Empresas)
e pelo aplicativo (Compras e Estoque > Faturamento de entrada).

Todas as rotas exigem os headers `token-api-sax` e `x-access-token`, exceto o webhook do XKEYchat.
Erros sempre em JSON `{ "message": "..." }` (texto em pt-BR, pode conter HTML simples `<br>`, `<b>`, `<small>`):

| Código | Quando |
|---|---|
| 401 | Sem token / token inválido (middleware `verificarjwt`) |
| 403 | Sem permissão. `message` traz o caminho para liberar e o código (ex.: `115.16`) |
| 404 | Registro não encontrado |
| 409 | Conflito/vínculo: o registro não pode ser excluído/alterado (`message` + `bloqueados: [...]` quando houver lista) |
| 422 | Dados inválidos. `message` com todos os problemas e `erros: ["...", ...]` com a lista |
| 500 | Erro inesperado (`message`). A API não cai em erro de banco nesses controllers |

Banco: script `scripts_banco/script_faturamento_app_whatsapp.sql` (ver o fim deste arquivo).

---

## 1. Faturamento de entrada

### `POST /faturamentos`

Grava **numa única transação** o cabeçalho (`cad_nf`), os itens (`mvto_produtos` + estoque em `prod_setor`),
os tributos (`mvto_tributos`), o vendedor da nota (`vend_nf`), o número na série (`series.ULT_NF`) e as
parcelas em contas a pagar (`ct_pagar`). Se algo falhar, nada é gravado. Registra auditoria (`cad_nf`, inclusão).

Permissão: transação de **entrada** (`transacoes.ENT_SAI = 'E'`) exige `032.01` (Nota fiscal - entrada > Acessar).

Corpo (campos existentes continuam valendo; novos em **negrito**):

```json
{
  "filial": 1,
  "serie": 3,
  "transacao": 12,
  "cli_for": "F",
  "codigo_cli_for": 845,
  "dt_saida_entrada": "2026-10-28",
  "data_emissao": "2026-10-25",      // **novo, opcional**: emissão da nota do fornecedor (padrão: hoje)
  "chave_nfe": "3526...",            // **novo, opcional**: chave da NF-e do fornecedor (44 dígitos)
  "atualizar_custo_medio": "S",      // **novo, opcional**: resposta da pergunta da transação (S/N)
  "atualizar_situacao_pedido": "S",  // **novo, opcional**: resposta da pergunta da transação sobre o pedido de compra (S/N)
  "depart": 4,                       // centro de custo (opcional)
  "centro_custo": 210,               // plano financeiro
  "setor_id": 1,                     // setor de estoque dos itens
  "vendedor_id": 7,
  "usuario_faturamento_id": 7,
  "observacoes": "texto",
  "total_produtos": 150.00,
  "desc_prod": 0,
  "total_nf": 150.00,
  "val_prod_manip": 150.00,
  "origem": "APP",                   // **novo, opcional**: "APP" = lançado pelo aplicativo
  "itens": [                         // **novo, opcional** (ver compatibilidade)
    { "produto_id": 1001, "quantidade": 2, "valor_unitario": 50.00, "valor_desconto": 0,
      "cfop": "1.102", "unidade": "UN",
      "pedido": { "codigo": 276, "item": 1 } }   // **novo, opcional**: item do pedido de compra recebido
  ],
  "valor_outras_despesas": 50.00,    // **novo, opcional**: outras despesas acessórias da nota
  "composicao_despesas": [           // **novo, opcional**: despesas que compõem as outras despesas
    { "despesa": 1, "valor": 30.00 }, { "despesa": 3, "valor": 20.00 }
  ],
  "tributos": {                      // **novo, opcional**: dados gerais dos tributos dos itens
    "indicador_presenca": 0, "frete": "S"
  },
  "contas_pagar": [
    { "parcela": 1, "valor": 100.00, "vencimento": "2026-11-28", "tipo_pagamento": 3,
      "documento": "1-", "historico": "", "id_projeto": null }
  ]
}
```

Regras:

- `itens[]`: `produto_id` e `quantidade > 0` obrigatórios; `valor_unitario >= 0`; `valor_desconto` em valor (R$);
  o `TOTAL` gravado no item é o bruto (`quantidade * valor_unitario`), como o desktop, com o desconto à parte (o `total`
  do corpo é ignorado desde 05/12/2026); `cfop` escolhido na tela (gravado com ponto) ou, sem ele, o da regra de CFOP;
  `unidade` padrão `UN`. Estoque: mesma regra de `POST /prod_notas` (movimenta `prod_setor` do `setor_id` quando a
  transação e o produto movimentam saldo; `MOV_ESTOQUE` da transação por tipo de produto). Produto repetido na nota
  é recusado (422) quando a empresa tem `VER_REPETIDO = 'S'`.
- Tributos (desde 05/12/2026, etapa 0 do faturamento): a API calcula pelas regras fiscais e grava, na mesma transação,
  as regras e alíquotas dos itens, uma linha por item em `mvto_tributos`, o IBS/CBS e os totais da nota, com o
  `total_nf` do cálculo (`services/fiscal/tributacao/nota.js`); impostos mandados pelo front são ignorados.
  `itens[].tributos` (opcional) digita os impostos do item: `cst` (origem + CST/CSOSN), `aliquota_icms`,
  `incidencia_icms` (padrão 100), `aliquota_st`, `margem_st`, `incidencia_st`, `cst_ipi`, `aliquota_ipi`, `tipo_ipi`
  (`A`/`V`), `cst_pis`, `aliquota_pis`, `cst_cofins`, `aliquota_cofins`, `aliquota_fcp` — só com a transação de impostos
  digitados (`TRANSF_IMPOSTOS = 'S'`) ou a permissão 033.19 (403 com o caminho); inválidos dão 422. Soma das parcelas
  diferente do total calculado gera aviso (não bloqueia). `tributos` do cabeçalho: `indicador_presenca` e `frete`
  (`S`, `C`, `F`, `T`, `R`, `D`) vão para o cabeçalho. No fluxo antigo (sem `itens`) não há cálculo.
- **Outras despesas** (como o faturamento do desktop): `valor_outras_despesas` digitado direto ou montado pela
  `composicao_despesas` (despesas de Vendas > Cadastros > Composição de outras despesas; `GET /composicao_despesa`
  lista as ativas). Com a composição, a soma tem de bater com `valor_outras_despesas` (sem ele, a soma passa a ser o
  valor); cada despesa precisa existir e estar ativa, sem valor negativo nem repetida. As de tipo aduaneira somam em
  `DESP_ADUAN` e as de IOF em `IOF` da nota (as duas já estão dentro de outras despesas). Outras despesas, aduaneira e
  IOF são repartidas entre os itens pelo líquido de cada um (2 casas, sobra no último item com valor) em
  `mvto_produtos.OUTRAS_DESP/DESP_ADUAN/IOF`; o total da nota (calculado quando `total_nf` não vem) soma as outras
  despesas; a composição fica em `desp_fatur` (só as de valor maior que zero). Exige itens com valor. Sem os campos,
  nada muda.
- **Emissão e chave** (desde 22/12/2026): `data_emissao` até hoje e até a data de entrada (422); diferente de hoje exige
  `032.02` (403). `chave_nfe` só em série de terceiros (`ORIGEM = 'T'`), com dígito verificador, modelo e número da nota
  conferidos (422); já lançada na mesma empresa: 409 com `campo: "chave_nfe"`. CNPJ diferente do fornecedor só avisa.
- **Custos** (desde 22/12/2026): transação de compra de entrada atualiza, na mesma transação, custo médio, último custo,
  última compra, fornecedor do produto e preços por tabela, pelas regras da transação (`docs/nota_entrada/01_levantamento.md`).
  `atualizar_custo_medio: "N"` só vale quando a transação pergunta (`PERGUNTAR_ATUALIZAR_CUSTO_MEDIO = 'S'`). Os produtos
  recalculados voltam em `custos_atualizados`.
- **Pedido de compra** (desde 22/12/2026): `itens[].pedido` dá baixa no item do pedido, na mesma transação; as regras estão em
  `docs/nota_entrada/02_pedido_de_compra.md` (422 com o motivo). A resposta traz `pedidos_compra: [{ pedido, situacao }]`.
  Transação que exige pedido: com `origem: "APP"` só avisa. Os pedidos e os itens a trazer vêm de
  `GET /faturamentos/entrada/pedidos` e `GET /faturamentos/entrada/pedidos/itens`.
- **XML do fornecedor** (desde 22/12/2026, opcional): `importacao_xml: { xml, confirmar_destinatario }` na nota e `itens[].xml_item`
  (número do item no XML), com `produto_novo` ou `unidade_nova` quando for o caso. A conferência é `POST /faturamentos/entrada/xml`;
  a resposta da gravação traz `produtos_criados: [{ codigo, descricao }]`. Regras em `docs/nota_entrada/03_importar_xml.md`.
- **Cliente, ordem de compra e rateio** (desde 23/12/2026, opcionais): `cli_for: "C"` com `nota_devolvida` e `itens[].item_origem`,
  `itens[].ordem_compra`/`item_ordem_compra` e `contas_pagar[].rateio`. O aplicativo segue com `cli_for: "F"` e nada muda para ele.
  Regras em `docs/nota_entrada/05_cliente_e_lote.md`.
- **Financeiro**: as parcelas de `contas_pagar` só são gravadas se a transação tiver `GERA_FINANCEIRO = 'S'`.
  Caso contrário são ignoradas e a resposta traz `financeiro_gerado: false`.
  Cada parcela: `valor > 0`, `vencimento` (AAAA-MM-DD) e `parcela` obrigatórios. Os demais campos (filial, fornecedor,
  plano, centro de custo, série, comprador, competência, data de lançamento) são preenchidos pela API a partir do
  cabeçalho quando não vierem. `DOCUMENTO` = `<documento><numero_nf>/<parcela>-<total>` (como hoje).
- **`origem: "APP"`**: as parcelas nascem **não aprovadas** (`LIBERADO_PAGAMENTO = 'N'`) e, depois de gravar, a API
  dispara o WhatsApp de confirmação ao fornecedor (seção 4) — assíncrono, nunca derruba o lançamento.
  Sem `origem` (SAX Web), as parcelas seguem como hoje (padrão do banco, `LIBERADO_PAGAMENTO = 'N'`, sem WhatsApp).
- Validação (422, lista completa em `erros`): empresa, série, transação (da empresa), fornecedor (`cad_forn`),
  plano financeiro, produtos e setor existentes; parcelas válidas; itens obrigatórios quando a transação tem
  `PRODUTOS = 'S'` e o corpo traz `itens` (no fluxo antigo, sem `itens`, não é exigido).

Resposta 200: o cabeçalho gravado (como hoje, `numero_nf` em texto) mais:

```json
{ "codigo": 34710, "numero_nf": "1532", "...": "...",
  "itens_gravados": 1, "financeiro_gerado": true,
  "parcelas": [ { "codigo": 59270, "parcela": 1, "documento": "1-1532/01-01", "valor": "100.00",
                  "vencimento": "2026-11-28", "liberado_pagamento": "N" } ],
  "whatsapp": { "agendado": true },
  "total_nf": 112.5,
  "tributos": { "BASE_ICMS": 100, "VALOR_ICMS": 12, "VALOR_IPI": 5, "TOTAL_NF": 112.5, "...": "..." },
  "custos_atualizados": [ { "produto": 1001, "descricao": "...", "custo_medio_anterior": 48.1, "custo_medio": 49.02 } ],
  "avisos": [] }
```

`whatsapp.agendado` = `true` quando o envio foi disparado (origem APP, parâmetro ligado, integração ativa e houve
parcelas); senão `false` com `motivo`.

**Compatibilidade / decisão**: o corpo único (`itens` no `POST /faturamentos`) é o fluxo recomendado — o app usa só ele e o
web deve migrar (a gravação fica atômica). O fluxo antigo continua aceito: sem `itens`, o `POST /faturamentos` grava
cabeçalho + parcelas (também em transação) e o cliente chama `POST /prod_notas` e `POST /mvto_tributo` depois.
Não mande `itens` **e** chame `/prod_notas` para a mesma nota (duplicaria itens e estoque).

### `GET /faturamentos`

Filtros de sempre (`data_inicial`, `data_final`, `filial`, `vendedor`, `cli_for`, `offset`, `limit`, `ordem`...) mais:

| Parâmetro | Valor | Filtro |
|---|---|---|
| `ent_sai` | `E` ou `S` | `transacoes.ENT_SAI` da transação da nota |
| `fornecedor` | código | `CLI_FOR = 'F'` e `CODIGO_CLI_FOR` |
| `serie` | código da série | `cad_nf.SERIE` |
| `situacao_nfe` | `N`, `T`, `R`, `P`, `A`, `D`, `C` (ou lista: `A,C`) | `cad_nf.SITUACAO_NFE` (N não transmitida, T transmitida, R rejeitada, P pendente, A autorizada, D denegada, C cancelada) |
| `texto` | palavras | cada palavra precisa aparecer na empresa, série, número da NF, data **ou no nome**: fornecedor (`RAZAO_SOCIAL`/`NOME_FANTASIA`) quando `CLI_FOR='F'`, cliente (`NOME`/`APELIDO`) quando `'C'`. Terminado em `.` (ex.: `34705.`) busca pelo código da nota |

Ordenação: `ordem=[{"campo":"cli_for_nome","ordem":"asc|desc"}]` ordena pelo nome do fornecedor/cliente
(fornecedor: nome fantasia, ou razão social quando a fantasia é só símbolos; cliente: nome). Os demais campos do model
continuam valendo (`codigo`, `numero_nf`, `dt_saida_entrada`, `total_nf`...). Padrão: `codigo` desc.

Cada registro traz `serie`, `cliente`/`fornecedor` (como hoje), **`cli_for_nome`** (mesmo nome usado na ordenação) e
**`transacao_info: { codigo, nome, ent_sai, gera_financeiro }`**.

Desempenho medido na engepad (30.413 notas, `limit=3` com total): sem filtro ~90 ms; `serie`/`situacao_nfe` ~90 ms
(índices `SERIE` e `SITUACAO_NFE`); `texto` com nome ~120–230 ms; ordenação por `cli_for_nome` ~150–180 ms.

### `GET /faturamentos/:id`

```json
{
  "codigo": 34710, "filial": 1, "numero_nf": 1532, "dt_saida_entrada": "2026-10-28", "total_nf": "150.00", "...": "...",
  "observacoes": "texto",
  "serie": { "codigo": 3, "descricao": "..." },
  "cliente": null,                       // cli_for = 'C'
  "fornecedor": { "codigo": 845, "razao_social": "...", "nome_fantasia": "...", "chave_pix": "...", "celular": "..." },
  "transacao_info": { "codigo": 12, "nome": "COMPRA", "ent_sai": "E", "gera_financeiro": "S" },
  "itens": [ { "codigo": 1, "item": 1, "produto_id": 1001, "descricao": "PRODUTO X", "unidade": "UN", "cfop": "1.102",
               "quantidade": "2.00", "valor_unitario": "50.00", "valor_desconto": "0.00", "total": "100.00" } ],
  "parcelas": [ { "codigo": 59270, "parcela": 1, "documento": "1-1532/01-01", "valor": "100.00",
                  "vencimento": "2026-11-28", "valor_pago": "0.00", "data_pagamento": null,
                  "liberado_pagamento": "N", "aprovado": false, "aprovador": null, "data_aprovacao": null } ],
  "fotos": [ { "id": 5, "nome": "nota.jpg", "data": "2026-10-28 10:15:00", "usuario": "JOAO", "tamanho": 183422,
               "mime": "image/jpeg", "url": "/faturamentos/34710/fotos/5/arquivo" } ],
  "whatsapp": [ { "id": 3, "status": "APROVADO", "telefone": "5543999990000", "data_envio": "...",
                  "data_resposta": "...", "resposta": "Sim" } ]
}
```

Parcelas: entrada → `ct_pagar`; saída → `ct_receb` (sem campos de aprovação). `url` das fotos é relativa à API.

### Fotos do faturamento

Gravadas em disco (pasta = `.env` `CAMINHO_FOTOS_FATURAMENTO`; se vazio, `parametros.FOTOS` + `/FATURAMENTO`;
se também vazio, `<pasta da API>/uploads/fotos_faturamento`), uma subpasta por nota. Registro em `cad_nf_fotos`.
Auditoria na inclusão e na exclusão (tabela `cad_nf`, campo "Foto").

Permissão: incluir/excluir exige `032.01` para notas de entrada (mesma do lançamento); consultar não é bloqueado.

- `POST /faturamentos/:id/fotos` — `multipart/form-data`, um ou vários arquivos (qualquer nome de campo, ex.: `fotos`).
  Aceita **JPG e PNG** (conferido pelo conteúdo), até **10 MB** cada, até 20 por chamada. HEIC não é aceito: o app deve
  converter para JPG antes de enviar. Resposta 200: `{ "fotos": [ ...lista completa como no GET... ] }`.
  422 se nenhum arquivo, tipo inválido ou tamanho excedido (nada é gravado se algum arquivo for inválido).
- `GET /faturamentos/:id/fotos` — `{ "fotos": [...] }`.
- `GET /faturamentos/:id/fotos/:foto/arquivo` — o arquivo (stream, `Content-Type` do arquivo, `Content-Disposition: inline`;
  `?download=1` → `attachment`). Exige os headers de autenticação (use `fetch` + `blob` no web/app).
- `DELETE /faturamentos/:id/fotos/:foto` — remove registro e arquivo. Resposta `{ "fotos": [...] }`.

### `DELETE /faturamentos/:ids` — tudo ou nada

`:ids` aceita vários códigos separados por vírgula. Permissões: **033.09** (Excluir - Entrada) para notas de entrada,
**033.04** (Excluir - Saída) para as de saída e **033.43** quando um balanço encerrado depois da data da nota abrange
algum produto dela (403 com o caminho).

O SAX Web só exclui o que sabe desfazer, numa transação: `cad_nf`, itens (`mvto_produtos` tipo `F`, devolvendo o
estoque em `prod_setor` pela regra do lançamento), `mvto_tributos`, `obs_mvto_prod`, `vend_nf`, `rejeicao_nf`,
`nota_fiscal_comunicacoes`, `cad_nf_fotos` (e os arquivos), `whatsapp_aprovacao_pagamento` e os títulos em aberto
(`ct_pagar`/`ct_receb` com `CHAVE_MVTO` da nota). Bloqueiam a nota (409, `bloqueados: ["nº 1532 (empresa 1, série 3):
motivos"]`, **nada** é excluído): NF-e diferente de não transmitida/rejeitada, título pago ou com baixa/caixa/crédito/
cheque/cobrança/anexo, serviços, lotes/séries, saldos, custo que mudou depois da nota, comissões, contabilização, CT-e/MDF-e, GNRE, SPED,
etiquetas e integrações (lista em `services/financeiro/faturamento_exclusao.js`). Esses casos são excluídos pelo
SAX desktop. Auditoria `E` da nota (`cad_nf`) e de cada título excluído. O número da série não volta.

### `POST /faturamentos/transmitir`

Exige **033.20** (Nota Fiscal Eletrônica (NF-e)); sem ela, 403 com o caminho.

---

## 2. Contas a pagar

### `GET /contas_pagar`

Filtros de sempre (`situacao`, `data_inicial`, `data_final`, `tipo_data`, `filial`, `projeto`, `offset`, `limit`, `ordem`)
mais:

- **`aprovado=S|N`** (`LIBERADO_PAGAMENTO`);
- **`fornecedor=<código>`**;
- **`chave_mvto=<código da nota>`** (títulos de um faturamento);
- `texto`: código (terminado em `.`), documento ou nome/razão social do fornecedor.

O filtro de plano financeiro com `TOTAL_RESULT = 'N'` (transferências) agora é feito no banco: o `total` bate com a lista
e a paginação funciona (`incluir_transferencias=S` continua desligando o filtro).

Cada registro traz, além do que já vinha (`fornecedor` objeto, `filial` objeto):
`fornecedor_nome`, `chave_pix` (do cadastro do fornecedor), `numero_nf` e `cad_nf` (faturamento de origem por `CHAVE_MVTO`,
`null` se não houver), `liberado_pagamento` (`S`/`N`), `aprovado` (booleano), `aprovador: { codigo, nome } | null`,
`data_aprovacao` (`AAAA-MM-DD HH:MM:SS` | null).

Permissões (decisão): a listagem **não** exige 115.01 porque também alimenta dashboards e a conciliação; mas quem não tem
**115.23 (Visualizar pagamento sem aprovação)** — e não é supervisor/acesso restrito — só recebe títulos aprovados
(`LIBERADO_PAGAMENTO = 'S'`), em qualquer tela. Hoje todos os usuários com 115.01 também têm 115.23.

### `GET /contas_pagar/:id`

Exige **115.01**. Traz os mesmos campos novos. Título não aprovado sem 115.23 → 403.

### `POST /contas_pagar` — **115.02**

Valida (422 com lista): empresa, fornecedor (`cad_forn`), valor > 0, vencimento. Erro de chave estrangeira do banco vira
422; nunca derruba a API. `LIBERADO_PAGAMENTO`, `APROVADOR_ID`, `DATA_APROVACAO` não são aceitos no corpo
(use a rota de aprovação). Colunas obrigatórias não enviadas recebem o padrão do banco (`parcial` N, `desconto`/`juros`
0, `chave_mvto`/`depart`/`serie`/`comprador`/`centro_custo`/`tipo_pagamento` 0, `parcela` 1, `data_lancamento` hoje,
`competencia` MM/AAAA atual). Auditoria (inclusão).

### `PUT /contas_pagar/:id` — **115.03**

Mesmas validações. **Não altera** `CHAVE_MVTO` de título gerado por faturamento (o valor do corpo é ignorado),
nem os campos de aprovação. Auditoria (alteração, campo a campo).

### `DELETE /contas_pagar/:ids` — **115.04**, tudo ou nada

`ids` separados por vírgula. Se algum não existir → 404; se algum estiver **baixado** (valor pago/data de pagamento),
tiver **lançamento em conta** (`contas_mvtos`) ou foi **gerado por faturamento** (`CHAVE_MVTO > 0`) → **409** com
`bloqueados: [{ codigo, documento, motivo }]` e **nada** é excluído. Senão exclui todos numa transação e grava um log `E` por título.

### `PUT /contas_pagar/:id/aprovacao` — **115.16** (Aprovar pagamento)

Corpo `{ "aprovado": true | false }`. `true` → `LIBERADO_PAGAMENTO='S'`, `APROVADOR_ID` = usuário, `DATA_APROVACAO` = agora;
`false` → `'N'`, `APROVADOR_ID` e `DATA_APROVACAO` nulos. Auditoria. Resposta: o título no formato do `GET /:id`.
422 se `aprovado` não for booleano; 409 se o título já estiver baixado e o pedido for desaprovar.

---

## 3. Parâmetros da empresa

### `GET /empresa_parametros/:empresa_id`

Campos novos:

```json
{
  "whatsapp_faturamento_entrada": "N",
  "mensagem_whatsapp_faturamento": "texto (o padrão quando vazio)",
  "mensagem_whatsapp_padrao": "texto padrão",
  "marcadores_mensagem": ["{fornecedor}", "{empresa}", "{numero_nf}", "{valor_total}", "{parcelas}", "{chave_pix}"],
  "whatsapp_webhook_url": "https://<api>/whatsapp/xkeychat/webhook/<chave>",
  "xkeychat": { "configurado": true, "ativo": "S", "url": "https://api.painel.xkeysti.com.br", "acesso_configurado": true }
}
```

A chave do webhook é criada na primeira consulta e fica gravada (`empresa_parametros.whatsapp_webhook_chave`).
O token do XKEYchat nunca é devolvido (`acesso_configurado` diz se há token; o filtro de credenciais da API remove campos com "token" no nome). A URL usa `API_URL_PUBLICA` do `.env` se existir, senão o host da requisição.

### `POST|PUT /empresa_parametros`

Aceita `whatsapp_faturamento_entrada` (`S`/`N`) e `mensagem_whatsapp_faturamento` (texto; vazio = padrão; até 2000
caracteres; maior → 422). **Qualquer** campo não enviado (inclusive os de separação) mantém o valor atual — a aba do
WhatsApp pode gravar só os campos dela. Texto igual ao padrão é gravado vazio (segue o padrão). Auditoria (`empresa_parametros`).

### `POST /empresa_parametros/:empresa_id/whatsapp_chave`

Gera uma nova chave do webhook (a antiga deixa de funcionar). Resposta: o mesmo objeto do GET.

### `POST /empresa_parametros/:empresa_id/whatsapp_previa`

Corpo `{ "mensagem": "texto com marcadores" }` → `{ "texto": "mensagem com exemplo preenchido" }` (pré-visualização).

---

## 4. WhatsApp (XKEYchat)

Configuração por empresa em `integracao_xkeychat_v2` (desktop): `ATIVO='S'`, `URL` (padrão `https://api.wts.chat`), `TOKEN`.

Envio (após `POST /faturamentos` com `origem: "APP"`, parâmetro `whatsapp_faturamento_entrada='S'` e integração ativa):
`POST {URL}/chat/v1/send/text` com `Authorization: Bearer {TOKEN}` e `{ to: "55DDDNUMERO", text }`.
Telefone = `cad_forn.CELULAR` (só dígitos, com 55); se vazio, `TELEFONE`. Sem telefone válido → registro `FALHA` com o motivo.
Cada envio fica em `whatsapp_aprovacao_pagamento` (status `ENVIADO`, `RESPONDIDO`, `APROVADO`, `RECUSADO`, `FALHA`, `EXPIRADO`).

Marcadores do texto: `{fornecedor}`, `{empresa}`, `{numero_nf}`, `{valor_total}`, `{parcelas}` (uma linha por parcela:
`1/2 - vence 28/11/2026 - R$ 100,00`), `{chave_pix}` (ou "não cadastrada").

### `POST /whatsapp/xkeychat/webhook/:chave` (público, sem token; o endereço antigo continua valendo, fora da documentação)

Configurar no XKEYchat (Integrações > Webhooks) a URL exibida em Parâmetros > Empresas, evento `MESSAGE_RECEIVED`.
Responde **200 na hora** (`{ "recebido": true }`) e processa depois. Chave desconhecida → 404 (sem processar).

Processamento de `MESSAGE_RECEIVED` (`content` pode ser a mensagem ou vir em `content.message` / `content.lastMessage`):
1. Só mensagens recebidas do contato (`direction = TO_HUB`, quando informado).
2. Idempotente: a mesma mensagem (`id`) nunca é processada duas vezes.
3. Localiza o envio pendente mais recente (`ENVIADO`/`RESPONDIDO`/`RECUSADO`) da empresa pelo `sessionId`
   (ou pelo telefone do contato, se vier).
4. **Confirma a mensagem no XKEYchat** (`GET {URL}/chat/v1/message/{id}`): precisa existir, ser da mesma sessão e `TO_HUB`;
   o texto usado é o devolvido pelo XKEYchat.
5. Texto normalizado (sem acento, pontuação, emoji e espaços, minúsculo — `Sim.`, `SIM`, `sim 👍` viram `sim`;
   só um 👍 não aprova): `sim` ou `s` → **APROVADO**: títulos do faturamento
   com `LIBERADO_PAGAMENTO='S'`, `DATA_APROVACAO`=agora, `APROVADOR_ID` = usuário que lançou; acrescenta ao `HISTORICO`
   `Pagamento liberado pelo WhatsApp do fornecedor (<telefone>) em dd/mm/aaaa hh:mm - resposta: "<texto>"`; auditoria
   (origem `WHATSAPP`, "liberado pelo WhatsApp do fornecedor"); responde agradecendo pelo XKEYchat.
   `nao`/`n` → **RECUSADO** (sem aprovar). Outro texto → **RESPONDIDO** (continua aguardando).
   Um "sim" depois de RESPONDIDO/RECUSADO ainda aprova; depois de APROVADO nada muda.

---

## 5. Conciliação bancária (correção)

`POST /conciliacoes/ofx/conciliar_lote`: cada item (e cada título de `titleList`) aceita
`ajuste: { desconto, juros, multa, obs }` — o ajuste feito em "Ajustar" na tela. Na baixa a API grava, além de
`DATA_PGTO`/`VALOR_PAGO` (valor do extrato), `DESCONTO`, `JUROS` e `VALOR_MULTA` no título, com auditoria campo a campo.
Sem `ajuste`, nada muda em relação a antes. O front (`ofx_view.js`) passou a enviar o `ajuste`.

## 6. Banco (`scripts_banco/script_faturamento_app_whatsapp.sql`)

- `${DB_PREFIX}_financeiro.ct_pagar`: `DATA_APROVACAO datetime NULL`.
- `${DB_PREFIX}_principal.cad_nf_fotos` (ID, NF_ID, NOME_ARQUIVO, CAMINHO, TAMANHO, MIME, USUARIO_ID, DATA_HORA).
- `${DB_PREFIX}_principal.whatsapp_aprovacao_pagamento` (+ `ERRO`, `RESPOSTA_MENSAGEM_ID`; status também `RESPONDIDO`).
- `${DB_PREFIX}_principal.whatsapp_mensagem_processada` (idempotência do webhook).
- `${DB_PREFIX}_principal.empresa_parametros`: `whatsapp_faturamento_entrada`, `mensagem_whatsapp_faturamento`,
  `whatsapp_webhook_chave` (+ colunas de separação que o model já usava e faltavam no banco).
