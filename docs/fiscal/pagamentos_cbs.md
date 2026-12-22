# Pagamentos de CBS (pagamentos e recolhimentos da Apuração Assistida)

Etapa 2 do plano da Apuração Assistida da CBS. As 18 decisões foram aprovadas em 22/12/2026 (sem chamado: melhoria interna).
Esta etapa vem depois dos débitos (`docs/fiscal/debitos_cbs.md`) e do DARF (`docs/fiscal/darf_cbs.md`), e usa a credencial
dos créditos (`docs/fiscal/creditos_cbs_ibs.md`, permissão 1052.06).

Tela: Contábil e Escrita > Relatórios gerenciais > **Pagamentos de CBS** (`accounting/cbs_payments`), API `/pagamento_cbs`.
Permissão **1063**: .01 Consultar, .02 Buscar na Receita, .03 Ligar e desligar título, .04 Relatórios.

## API da Receita (documentação v1.5 de 11/12/2026)

| | Pagamentos | Recolhimentos |
|---|---|---|
| Chamada | `POST /apuracao-cbs/v2/pagamentos/{raiz}` (produção restrita: `/prr-apuracao-cbs/...`) | `POST /apuracao-cbs/v2/recolhimentos/{raiz}` |
| Corpo | `{ "urlRetorno": "" }` (sem webhook) | igual |
| Funcionamento | tíquete → situação → `urlAssinada` (48 h), como débitos e créditos | igual |
| Cota | 4 por dia, por credencial e por API (separada de débitos e créditos) | 4 por dia |
| Janela | o que mudou desde a última busca concluída nos últimos 3 meses, no máximo 8 dias; sem ela, desde o dia 1º do mês | igual |
| Conteúdo | os pagamentos que quitam a CBS da empresa: tipo 2 = PCONT (a empresa pagou o saldo do período); tipo 1 = RAD (um **cliente** recolheu a CBS de uma nota nossa) | o que a empresa recolheu **como compradora** (RAD) pelas notas dos fornecedores; só tipo 1 |

Arquivo:

```
{ tiqueteSolicitacao, ni, niConsumidor, geradoEm,
  apuracao: [ { dataArrecadacao: "AAAA-MM-DD",
                pagamentos: [ { numeroDARF (17), tipo (1 RAD | 2 PCONT), niAdquirente (tipo 1), niContribuinte (tipo 2),
                                composicao: [ { sequencial, pa: "MM/AAAA", vencimento, niContribuinte (tipo 1), niFornecedor (recolhimentos),
                                                chaveDFE (RAD), principal, multa, juros, total } ] } ] } ] }
```

Não vêm: código de barras, banco ou agência, nem qual débito foi quitado.

## Decisões

| # | Decisão |
|---|---|
| 1 | Tela nova "Pagamentos de CBS", um registro por número de DARF, com um seletor de três opções: "Pagos pela empresa" (PCONT), "Recolhidos por clientes" (RAD sobre as nossas notas de venda) e "Recolhidos pela empresa" (RAD sobre as notas dos fornecedores). |
| 2 | Permissão 1063 (.01 consultar, .02 buscar na Receita, .03 ligar e desligar título, .04 relatórios), também no XML e no TRV do desktop. A credencial continua na 1052.06. |
| 3 | Mesma credencial. A rotina da manhã (06:00) pede pagamentos e recolhimentos, cada um na sua cota. "Buscar na Receita" pede as duas APIs, e a conferência continua a cada 5 minutos, sem webhook. |
| 4 | Tabelas `cbs_pagamento_consulta`, `cbs_pagamento`, `cbs_pagamento_item` e `cbs_pagamento_historico`, e a coluna `cbs_darf.NUMERO_DARF` (script `script_pagamentos_cbs.sql`). |
| 5 | Trocar o ambiente da credencial apaga os pagamentos recebidos do ambiente anterior. |
| 6 | Ligação com o DARF do SAX: primeiro pelo número do DARF; na falta dele, pela comparação (tipo, raiz, período ou chaves com o valor por nota, total, arrecadação até a data máxima). Com mais de um candidato, nada é ligado sozinho e o pagamento fica "A conferir". |
| 7 | Pagamento ligado: o DARF passa a `PAGO`, com a data de arrecadação e o número. O "pago segundo a Receita" pelo saldo (etapa do DARF) fica só para o que não for ligado. |
| 8 | "Sem DARF no SAX": com a 1063.03, o usuário liga o pagamento a um título do Contas a pagar ou a um dos DARFs candidatos. Ligar e desligar ficam no log. |
| 9 | Nunca baixa o título. "Pago na Receita, título em aberto" vem com o atalho para o título e um aviso no sino. |
| 10 | Situações: ver abaixo. "Baixado sem pagamento na Receita" (DARF com título baixado sem pagamento ligado depois de 3 dias úteis) passa a ser feito pelo pagamento. |
| 11 | Recolhido por cliente: selo na nota em Débitos de CBS. Se o título a receber da nota estiver aberto sem o desconto, a tela e o sino avisam. Sem desconto automático. |
| 12 | Recolhido pela empresa: a nota em Créditos de CBS/IBS mostra o recolhimento. "Recolhido e não abatido do fornecedor" quando o DARF ligado não abateu o valor. |
| 13 | Filiais: o PCONT é da raiz (só quem tem todas as filiais da raiz vê); o RAD segue a filial da nota. |
| 14 | Padrão de listagem completo; filtro inicial "Pendentes" (tudo menos Conciliado e Conferido). |
| 15 | Sino (uma vez por pagamento e motivo): busca falhou, mais de 6 dias sem busca, título em aberto, sem DARF no SAX, valor diferente, cliente com título a receber aberto, recolhido e não abatido. |
| 16 | Auditoria (`utils/auditoria.js`) ao ligar e desligar, e a mudança do DARF; `cbs_pagamento` em Parâmetros > Log de usuário. |
| 17 | Ressalva "segundo a Receita" na tela e no post. |
| 18 | Entrega com simulador, demo, testes, Swagger, script com a versão do desktop, wiki (post novo e revisão de Débitos, Créditos e Parâmetros da empresa), novidade e artefato. |

## Origem e situações

`cbs_pagamento.ORIGEM` (calculada ao gravar):

| Valor | API | Tipo | Texto |
|---|---|---|---|
| `PAGO_PELA_EMPRESA` | PAGAMENTOS | 2 (PCONT) | Pago pela empresa |
| `RECOLHIDO_POR_CLIENTE` | PAGAMENTOS | 1 (RAD) | Recolhido por cliente |
| `RECOLHIDO_PELA_EMPRESA` | RECOLHIMENTOS | 1 (RAD) | Recolhido pela empresa |

Situação (`cbs_pagamento.SITUACAO`, gravada e recalculada a cada busca, ligação e conferência de 5 minutos, por
`regras.situacao`, uma função pura):

```
se RECOLHIDO_POR_CLIENTE:           receberAberto ? CLIENTE_RECEBER_ABERTO : CLIENTE_CONFERIDO
se sem DARF e sem título:           candidatos > 1 ? A_CONFERIR : SEM_DARF_NO_SAX
se |total − referência| > 0,05:     VALOR_DIFERENTE      (referência = total do DARF ligado; sem DARF, o valor do título)
se sem título:                      SEM_TITULO
se título não baixado:              TITULO_EM_ABERTO
se RECOLHIDO_PELA_EMPRESA e não abatido: NAO_ABATIDO
senão                               CONCILIADO
```

| Situação | Texto |
|---|---|
| CONCILIADO | Conciliado |
| TITULO_EM_ABERTO | Pago na Receita, título em aberto |
| SEM_TITULO | Pago na Receita, sem título |
| SEM_DARF_NO_SAX | Sem DARF no SAX |
| A_CONFERIR | A conferir |
| VALOR_DIFERENTE | Valor diferente |
| NAO_ABATIDO | Recolhido e não abatido do fornecedor |
| CLIENTE_RECEBER_ABERTO | Recolhido por cliente, título a receber em aberto |
| CLIENTE_CONFERIDO | Recolhido por cliente |

Pendentes: todas menos `CONCILIADO` e `CLIENTE_CONFERIDO`.

- **Título baixado:** `ct_pagar.VALOR_PAGO > 0` com `DATA_PGTO` preenchida.
- **receberAberto:** a nota de venda (`debito_cbs_documento.CHAVE` = chave do item → `NOTA`) tem um título em `ct_receb`
  (`CHAVE_MVTO = NOTA`) com `VALOR_PAGO = 0` e a soma dos `DESCONTO` dos títulos abertos é menor que o total recolhido
  menos 0,05.
- **Não abatido:** o DARF ligado é do tipo ADQUIRENTE e `SUM(cbs_darf_documento.VALOR_ABATIDO)` é menor que o principal
  do pagamento menos 0,05.

## Ligação com o DARF (decisão 6)

Os candidatos são os `cbs_darf` da mesma raiz e do mesmo ambiente, do tipo certo (`PAGO_PELA_EMPRESA` → CONTRIBUINTE;
`RECOLHIDO_PELA_EMPRESA` → ADQUIRENTE), nas situações GERADO, VENCIDO ou PAGO, que não estão ligados a outro pagamento.
Os SUBSTITUIDO só contam quando não há outro candidato (a prévia avisa que foi pago um DARF substituído).

1. **Número:** `cbs_darf.NUMERO_DARF = numeroDARF`. O número é gravado na geração quando o retorno do DARF o trouxer
   (`darf.numeroDocumento` ou `darf.numeroDARF`) ou, na falta dele, lido do código de barras de 44 dígitos (posições
   20 a 36; **a conferir em produção restrita**). Um número errado só não liga: segue para a comparação.
2. **Comparação:**
   - CONTRIBUINTE: período do DARF = o único `pa` dos itens, |total do DARF − total| ≤ 0,05 e arrecadação ≤ data máxima do
     DARF.
   - ADQUIRENTE: o mesmo conjunto de chaves, com o principal de cada chave igual (± 0,05) e a mesma regra de data.
3. **Resultado:** um candidato liga (`LIGACAO = 'NUMERO'` ou `'COMPARACAO'`), o `PAGAR_ID` vem do DARF, e o DARF vai para
   `PAGO` com `PAGO_RECEITA_EM` = data de arrecadação e o `NUMERO_DARF`. Com mais de um candidato, `CANDIDATOS` guarda
   os ids e a situação fica A_CONFERIR. Sem candidato, fica SEM_DARF_NO_SAX.
4. **Ligação manual** (1063.03): `POST /pagamento_cbs/:id/ligar { darf }` (um dos candidatos, mesmo tipo e raiz) ou
   `{ titulo }` (um `ct_pagar` em filial da raiz, não ligado a outro pagamento). `POST /pagamento_cbs/:id/desligar`
   volta para a ligação automática na próxima conferência (`LIGACAO_BLOQUEADA = 'S'` impede religar o mesmo DARF
   sozinho). Ligar a um DARF o deixa PAGO; desligar devolve o DARF a GERADO ou VENCIDO, se não houver outro pagamento.

A ligação nunca baixa o título (decisão 9).

## Tabelas (`script_pagamentos_cbs.sql`)

- `cbs_pagamento_consulta`: igual a `debito_cbs_consulta`, mais `API enum('PAGAMENTOS','RECOLHIMENTOS')` e `PAGAMENTOS`
  (quantos vieram) no lugar de `DOCUMENTOS`.
- `cbs_pagamento`: `ID`, `CNPJ_BASE`, `API`, `NUMERO_DARF` varchar(17), `TIPO enum('ADQUIRENTE','CONTRIBUINTE')`,
  `ORIGEM`, `AMBIENTE`, `DATA_ARRECADACAO`, `NI_ADQUIRENTE`, `NI_CONTRIBUINTE`, `PRINCIPAL`, `MULTA`, `JUROS`, `TOTAL`,
  `FILIAL` (nulo = da raiz), `DARF_ID`, `PAGAR_ID`, `LIGACAO enum('NUMERO','COMPARACAO','MANUAL')`,
  `LIGACAO_BLOQUEADA enum('N','S')`, `DARF_DESLIGADO_ID` (o DARF que o usuário desligou, que a ligação automática não
  volta a usar), `CANDIDATOS` varchar(255), `LIGADO_POR`, `LIGADO_EM`, `SITUACAO` (enum das
  situações), `ALERTAS` varchar(255) (motivos já avisados), `CONSULTA_ID`, `CRIADO_EM`, `ATUALIZADO_EM`. A chave única é
  `(CNPJ_BASE, API, NUMERO_DARF)`.
- `cbs_pagamento_item`: `ID`, `PAGAMENTO_ID`, `SEQUENCIAL`, `PERIODO` (dia 1º do `pa`), `VENCIMENTO`, `NI_CONTRIBUINTE`,
  `NI_FORNECEDOR`, `CHAVE`, `PRINCIPAL`, `MULTA`, `JUROS`, `TOTAL`, `NOTA` (`cad_nf.CODIGO`: a venda, no recolhido por
  cliente; a compra, no recolhido pela empresa), `DEBITO_DOCUMENTO_ID`, `CREDITO_DOCUMENTO_ID`, `FILIAL`. A chave única é
  `(PAGAMENTO_ID, SEQUENCIAL)`.
- `cbs_pagamento_historico`: `ID`, `PAGAMENTO_ID`, `CONSULTA_ID`, `TOTAL`, `ITENS` (JSON da composição anterior),
  `GRAVADO_EM`. Guarda a versão anterior quando uma busca seguinte muda os valores.
- `cbs_darf.NUMERO_DARF` varchar(17), com índice.
- Permissão 1063 em `permissoes_item` (ao lado da 1060) e em `permissoes_funcoes`.

Sem chave estrangeira para tabelas do desktop. Os vínculos órfãos viram NULL.

## Rotas (`/pagamento_cbs`)

| Rota | Permissão | O que faz |
|---|---|---|
| `GET /filtros` | 1063.01 | catálogo do filtro avançado e filtros prontos |
| `GET /estado` | 1063.01 | por raiz e por API: última busca, busca aberta, falha, usadas hoje (4) e lacuna |
| `GET /buscas` | 1063.01 | histórico das buscas |
| `POST /buscar { base, api? }` | 1063.02 | pede à Receita as duas APIs (ou a indicada) |
| `POST /buscar/:id/verificar` | 1063.01 | confere a busca; concluída, grava, liga e recalcula |
| `GET /` | 1063.01 | listagem: `de/ate` (arrecadação), `origem`, `situacao` (PENDENTES ou uma), `empresa`, `texto`, `avancado`, `colunas`, `ordem`, `offset`, `limit`, `somente_total`; devolve `total`, `totais` (arrecadado, por situação, pendentes) e `data` |
| `GET /:id` | 1063.01 | prévia: itens, DARF ligado, título, notas (venda ou compra, com o título a receber ou o abatimento), candidatos, avisos e histórico |
| `GET /:id/titulos` | 1063.03 | títulos sugeridos para a ligação manual (fornecedor do parâmetro da Receita, valor ± R$ 1,00, vencimento ± 45 dias, abertos ou baixados, não ligados) |
| `POST /:id/ligar` | 1063.03 | `{ darf }` ou `{ titulo }` |
| `POST /:id/desligar` | 1063.03 | desfaz a ligação |
| `GET /nota/:chave` | 1060.01, 1052.01 ou 1063.01 | pagamentos e recolhimentos de uma chave (para Débitos e Créditos) |

`POST /buscar` devolve `{ buscas: [{ api, id, segundos }], erros: [{ api, mensagem }] }`: uma API recusada (cota do dia,
busca em andamento) não impede a outra; só quando as duas são recusadas a resposta é o erro. `GET /estado` devolve
`{ empresas: [{ filial, nome }], bases: [{ base, nome, possui_credencial, ambiente, ambiente_rotulo, agendado, apis:
{ PAGAMENTOS, RECOLHIMENTOS } }] }`. A busca por texto da listagem acha pelo nome, pelo CNPJ/CPF, pelo número do DARF e
pela chave das notas.

## Fluxo

1. `POST /pagamento_cbs/buscar { base, api? }` (ou a rotina das 06:00): uma solicitação em cada API (`pagamentos` e
   `recolhimentos`), cada uma na sua cota de 4 por dia, gravada em `cbs_pagamento_consulta`.
2. `POST /pagamento_cbs/buscar/:id/verificar` (a tela chama enquanto espera; a conferência de 5 minutos também):
   situação do tíquete → download do JSON → `arquivos.lerPagamentos` → `gravacao.gravar` (um registro por raiz, API e
   número do DARF; itens por sequencial; o anterior vai para `cbs_pagamento_historico` quando o total ou os itens mudam;
   a nota de cada chave por `debito_cbs_documento`, `credito_ibscbs_documento` ou `cad_nf.CHAVE_NFE`) → cobertura da
   busca (janela de 8 dias, como nos débitos).
3. `ligacao.processar`: liga sozinho os pagamentos sem DARF nem título (número do DARF; senão a comparação; mais de um
   candidato fica "A conferir" com os ids em `CANDIDATOS`), recalcula a situação (`regras.situacao`) e avisa no sino
   (`avisos.avisarPagamentos`, só em produção, uma vez por pagamento e motivo).
4. Ligar ao DARF: `cbs_pagamento.DARF_ID` e `PAGAR_ID` (o título do DARF) e o DARF vai a `PAGO` com `PAGO_RECEITA_EM` = a
   arrecadação; o número do pagamento só é gravado no DARF sem número. O DARF `SUBSTITUIDO` ligado continua substituído
   (a prévia avisa). Desligar (1063.03) devolve o DARF a `GERADO`/`VENCIDO`, tira dele o número que veio do pagamento
   (ligação pela comparação ou manual) e grava `LIGACAO_BLOQUEADA = 'S'` e `DARF_DESLIGADO_ID`.
5. A conferência de 5 minutos recalcula as situações não finais e as dos últimos 120 dias (título baixado depois, título a
   receber recebido ou com desconto). A baixa do título é sempre do usuário.
6. Ao gerar um DARF, o número (`numeroDocumento`/`numeroDARF` do retorno ou as posições 20 a 36 do código de barras) é
   gravado em `cbs_darf.NUMERO_DARF`, para a ligação pelo número.

## Outras telas

- **Débitos de CBS:** o documento com item em `RECOLHIDO_POR_CLIENTE` ganha `recolhido_cliente: { valor, data, numero_darf, receber_aberto }`
  na listagem (selo "Recolhido pelo cliente") e um aviso na prévia.
- **Créditos de CBS/IBS:** a prévia ganha `recolhimentos` e o aviso "Recolhido e não abatido do fornecedor".
- **DARF:** o cartão mostra o número do DARF e "Pago em dd/mm (Receita)" quando ligado. O alerta "baixado sem pagamento
  na Receita" passa a olhar o pagamento ligado.

## Rotina

`services/fiscal/debito_cbs/cron.js`:
- **busca:** tarefa `pagamentos`, às 06:00 (com a busca diária ligada);
- **conferência de 5 minutos:** `pagamento_cbs.receita.verificarPendentes()` e `pagamento_cbs.ligacao.recalcularAbertos()`
  (as situações que não são finais e as dos últimos 120 dias);
- **lacunas, às 07:30:** inclui pagamentos e recolhimentos.

## Conferir em produção restrita

- **Número do DARF:** se a geração devolve `numeroDocumento`/`numeroDARF` e se as posições 20 a 36 do código de barras
  são o número.
- **Prazo:** quanto tempo depois da arrecadação o pagamento aparece na API.
- **Formatos:** o do `sequencial` e o do `chaveDFE` nos recolhimentos.
- **PCONT com vários períodos:** se um DARF PCONT pode vir com mais de um `pa`.
- **Recolhimento por cliente:** se o RAD de um cliente sobre a nossa nota vem com `niAdquirente` = CNPJ do cliente (a
  documentação mostra isso só no exemplo).

## Servidor e demo

As mesmas variáveis dos créditos, débitos e DARF (`CBS_LIBERADO`, `CBS_URL_API`, `CBS_AGENDADO` para as rotinas), com a
credencial de Créditos de CBS/IBS > Configuração (1052.06). A troca do ambiente da credencial apaga os pagamentos da raiz
e devolve os DARFs que eles deixaram pagos (`receita.limparAmbiente`).

Demo: `demo/receita_cbs_simulada.js` atende `POST .../v2/pagamentos/{raiz}` e `.../v2/recolhimentos/{raiz}` (cota de 4 por
dia por API) com a lista de `RECEITA_CBS_DADOS` (`pagamentos` e `recolhimentos` por raiz) e, ao gerar um DARF, devolve
`darf.numeroDocumento` (17 dígitos), o mesmo das posições 20 a 36 do código de barras. `demo/dados/pagamentos_cbs.js`
(depois do DARF; com `--limpar`) grava os pagamentos no arquivo do simulador e busca pela própria API, um de cada
situação: PCONT do SAX pago e ligado pelo número com o título baixado pela API (Conciliado), PCONT pago fora do SAX (Sem
DARF no SAX), o DARF parcial substituído pago com juros (Valor diferente), dois DARFs do mês anterior com o mesmo valor
(A conferir), DARF de uma nota com abatimento e título baixado (Conciliado), o DARF de duas notas com uma sem abatimento
(Recolhido e não abatido) e a CBS de duas vendas recolhida pelo cliente (título a receber em aberto e já recebido).

## Diferenças em relação ao planejado

- Coluna a mais `cbs_pagamento.DARF_DESLIGADO_ID`: guarda o DARF desligado pelo usuário, para a ligação automática não
  voltar a ele (decisão 8) sem impedir a ligação com outro DARF.
- O pagamento ligado a um DARF `SUBSTITUIDO` não muda a situação desse DARF (ele continua substituído; a prévia avisa).
- `FILIAL` do pagamento fica nula também no RAD com notas de empresas diferentes (vale a regra da raiz).
- Filiais: o PCONT (e o RAD sem empresa) aparece para quem tem todas as empresas **daquela raiz** liberadas, não todas
  as empresas do banco.
- `GET /nota/:chave` aceita também a 1063.01.
