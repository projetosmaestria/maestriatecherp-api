# Conciliação marketplace — etapa 2: conciliação pelo arquivo (18/11/2026)

Tela **Financeiro > Conciliação marketplace** no SAX Web, começando pelo Mercado Livre, **pelo arquivo** do relatório de
liberações do Mercado Pago (a API do Mercado Livre/Mercado Pago fica para depois). Base da etapa 1 em `03_etapa1_base.md`.

## 1. Decisões aprovadas em 18/11/2026

| # | Ponto | Decisão |
|---|---|---|
| 1 | Layout | Além do cabeçalho em inglês (API), o relatório **em português** baixado do painel do Mercado Pago (Seu dinheiro > Relatórios > Liberações), com saldo inicial na 1ª linha e linha de totais no fim; número da conta no nome do arquivo (`reserve-release-<conta>-...`) |
| 2 | Valor da baixa | **Bruto + custo de desconto** (o que o comprador pagou = valor do título). Tarifa do Mercado Livre/Mercado Pago, custo de envio, parcelamento sem juros (e impostos, se vierem) viram **títulos a pagar já baixados**; na conta do Mercado Pago fica o líquido. Diferença acima da tolerância: "Diferença de valor", sem baixar até o usuário decidir |
| 3 | Venda devolvida | Mediação / reserve_for_dispute / devolução de dinheiro no mesmo pedido com líquido zero: **não baixa** nem lança tarifas ("Devolvida"). Devolução parcial: "Devolução parcial", sem baixa automática |
| 4 | Venda sem pedido no SAX | Pendente com as opções: vincular a título em aberto, lançar como receita avulsa ou deixar para depois |
| 5 | Linhas sem pedido | Crédito sem referência → crédito na conta (plano escolhido); cobrança `MELIPAYMENTS-...` → título a pagar já baixado; sempre com confirmação na tela |
| 6 | Conta | Cadastrada à mão (sem OAuth): apelido, número, empresa, conta movimento do Mercado Pago, fornecedor e planos/centros por tipo. A mesma conta não fica em duas empresas (409). Arquivo de outra conta: aviso |
| 7 | Conferência | Saldo inicial + créditos − débitos contra o saldo final; o mesmo arquivo ou movimentos repetidos não entram duas vezes |

Continuam valendo as da etapa 1 (Full sem título gera o título e baixa; estorno pela web; lote nas tabelas do desktop
como `MERCADO_LIVRE` com `MARKETPLACE_CONTA_ID`; título em mais de um lote conferido pela baixa, não pelos vínculos).

## 2. O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Script | `scripts_banco/script_conciliacao_marketplace.sql` (seções 11 a 14, no fim) | `marketplace_conta.MANUAL`; `marketplace_arquivo.LAYOUT/NUMERO_CONTA/SALDO_CALCULADO/CONFERE`; `marketplace_movimento.GRUPO/TITULOS_VINCULADOS/ACEITAR_DIFERENCA/DECIDIDO_*` + índice `(CONTA_ID, GRUPO)`; tabela `marketplace_lancamento`. Reexecutável |
| Leitor | `services/marketplace/mercado_livre/leitor_liberacoes.js` | Cabeçalho em português (comparado sem acentos, `COLUNAS_PT`), saldo inicial (1ª linha sem descrição/referência) e totais (linha sem data = saldo final), `layout`, `numeroConta` do nome do arquivo, `grupo` de cada movimento, aviso quando a conferência não fecha |
| Tipos | `.../tipos.js` | Descrições em português (Pagamento, Devolução de dinheiro, Mediação...), `cobranca` (referência MELIPAYMENTS) e `credito_avulso` (Pagamento sem pedido nem referência, crédito) |
| Chave | `.../movimentos.js` | Sem SOURCE_ID: `r:<referência>|<pedido>` no lugar do pagamento (seção 3); grava `GRUPO`, layout e conferência do arquivo; `arquivoRepetido` |
| Localização | `.../localizacao.js` | Cliente e vendedor do pedido; `titulosPorCodigo` (vínculo manual) |
| Regras | `.../conciliacao.js` (novo) | `classificarVenda` (pura) e as gravações: importar, listar, baixar, lançar avulso, vincular, aceitar diferença, ignorar, lotes, estornar |
| Contas | `.../contas.js` | `gravarManual` (inclui/altera/reativa, 409 em outra empresa, número/empresa travados depois de importar) e `gravarParametros` |
| Baixa (serviço único) | `services/financeiro/baixa/index.js` e `titulo.js` | `estornar(..., { restaurar })` devolve desconto/acréscimo de antes; `titulo.restaurarAjustes`; `titulo.excluirReceberGerado` (título do Full) |
| Rotas | `controllers/financeiro/conciliacao_marketplace_conciliacao.js` (novo), `routes/financeiro/conciliacao_marketplace.js` | Seção 4 |
| Front | `saxweb3.0`: `app/Controllers/Financial/Marketplace_reconciliation.php`, `app/Views/financial/marketplace_reconciliation/index.php`, `public/dist/js/financial/marketplace_reconciliation/` (`index.js`, `utils/acoes.js`, `utils/contas.js`, `utils/comum.js`), rota, menu (465.01), grupo 465 em `permissoes_grupos()`, `UserLog::CADASTROS`, `tests/telas/rotas.js` | Seção 5 |
| Demo | `demo/dados/conciliacao_marketplace.js`, `demo/reserve-release-9876543210-manual-demo.xlsx` | Conta e parâmetros pela API, 9 pedidos com nota e título, relatório fictício em português com todos os casos (seção 6) |
| Testes | `test/marketplace/conciliacao_arquivo.test.js`, `test/marketplace/dados/liberacoes_pt_ficticio.csv` | 20 testes novos (leitor PT em CSV e XLSX, conferência, chave, cada situação, vínculo, diferença aceita, pendências dos parâmetros) |

## 3. Regras

- **Venda** = movimentos da conta com o mesmo `GRUPO` (pedido do Mercado Livre; o painel repete o pedido na referência),
  de qualquer arquivo e data (a devolução do mês seguinte entra na mesma venda). Movimento sem pedido é uma "venda"
  sozinho (chave `M<id>`). A situação é calculada na hora; só "Conciliada" (`SITUACAO` C + lote) e "Ignorada" (I) ficam gravadas.
- **Situações**: Conciliável, Diferença de valor, Sem pedido no SAX, Devolvida, Devolução parcial, Já baixada, Verificar no
  SAX (pedido sem título, de outra empresa, número repetido, tarifa positiva ou líquido que não fecha com bruto + desconto −
  tarifas), Outros créditos/débitos, Conciliada, Ignorada. A API devolve as ações possíveis de cada uma e confere de novo ao gravar.
- **Valores**: valor do título = Σ (bruto + custo de desconto) das linhas "Pagamento"; despesas = −Σ tarifa, −Σ envio,
  −Σ parcelamento, −Σ impostos; o líquido do relatório tem de fechar com (título − despesas) em até R$ 0,01.
- **Custo de oferecer desconto com título pelo preço cheio** (decisão de 03/12/2026, caso real: pedido ML 2000018877135634
  da DP, título de R$ 159,00 e custo de R$ 10,00 na coluna E do painel): a escolha é por venda. Se o título vale bruto +
  desconto, segue a regra acima. Se vale o bruto (o pedido no SAX está pelo preço cheio), o título é baixado pelo bruto e o
  custo vira título a pagar já baixado com o parâmetro "Custo de oferecer desconto" (tipo `cupom`, vínculo `DESCONTO` no
  desktop), como as tarifas. Sem o plano desse parâmetro a venda fica em **Diferença** com o aviso (o usuário pode aceitar a
  diferença como desconto no título). Diferença já aceita pelo usuário não troca de regra. Na DP (arquivo de 03/12/2026):
  24 vendas com custo de desconto, 9 com o título já descontado, 11 pelo preço cheio, 3 do Full sem título.
  Na "Conciliar devolução", o reembolso desse custo é separado no mesmo parâmetro.
- **Devolvida**: há linha de devolução/mediação/chargeback e o líquido pendente do pedido fica em até a tolerância (zero no
  caso real). Só devolução no período (sem a venda) também é "Devolvida". Líquido maior que a tolerância com a venda no período:
  **Devolução parcial** (nada automático; o usuário vincula, lança avulso ou ignora). Movimentos que chegam depois da venda
  conciliada: "Devolvida"/"Outros", com aviso; a baixa não é desfeita (decisão 9 da etapa 1).
- **Conciliar devolução** (decisões de 03/12/2026, caso real: pedido 332707 da DP cancelado antes do faturamento): na venda
  "Devolvida" com a liberação da venda e líquido zero, a ação lança na conta do Mercado Pago as **linhas do extrato**, que se
  anulam: crédito do líquido da venda (parâmetro Venda), crédito do reembolso das tarifas separado por tarifa (parâmetros
  Comissão, Frete, Parcelamento, Impostos; o resto em Devolução) e débito da devolução ao comprador (título a pagar baixado,
  parâmetro Devolução, fornecedor e tipo de pagamento da conta). As reservas de disputa (entram e saem, não aparecem no
  extrato) só entram pelo saldo, se sobrar. Os movimentos ficam conciliados no lote com o pedido do SAX (`PEDIDO_ID`), sem
  baixa; se o pedido tiver título a receber em aberto (pedido faturado), a conciliação é feita do mesmo jeito e avisa para
  tratar a devolução ou o cancelamento no SAX. O estorno do lote exclui os lançamentos e os títulos a pagar.
- **Casamento**: `casamento.casar` da etapa 1 (pedido → nota não cancelada → todas as parcelas; empresa da conta; tolerância
  da conta ou de `empresa_parametros.marketplace_tolerancia`, padrão 0,05). Dentro da tolerância a diferença vira desconto
  (faltou) ou acréscimo (sobrou) na última parcela; acima, "Diferença de valor" até o usuário **aceitar** (`ACEITAR_DIFERENCA`),
  e aí a diferença entra inteira como desconto/acréscimo. Baixa parcial ficou para depois (o `dividirParcial` recusa título com
  comissão/rateio e o estorno não junta o restante de título a receber).
- **Vínculo manual**: títulos a receber em aberto da empresa da conta, fora de agrupamento e de venda no cartão
  (`GET /contas/:id/titulos`); gravados em `TITULOS_VINCULADOS` e usados no lugar do pedido.
- **Baixa** (um lote por clique, tudo ou nada, com a trava do `COD_BAIXA`): para cada venda, `baixa.baixarPeloExtrato` na conta
  do Mercado Pago, data = data de liberação, lançamento já conciliado, comissão liberada pelo serviço; cada despesa por
  `baixa.gerarPagamentoBaixado` (fornecedor, plano, centro e tipo de pagamento do parâmetro do tipo; fornecedor e tipo de
  pagamento vazios caem nos da conta). Full sem título: `titulo.inserirReceber` (cliente e vendedor do pedido, documento = pedido,
  plano/centro/tipo do parâmetro "venda") e baixa na hora. Lote em `conciliacao_financeiro_marketplace` (`MERCADO_LIVRE`,
  `MARKETPLACE_CONTA_ID`, conta e fornecedor/plano/centro/tipo das abas comissão/tarifas/frete), vínculos em
  `conciliacao_mktp_conta_receber` (BAIXA) e `conciliacao_mktp_conciliacao_sax` (BAIXA, COMISSAO, FRETE, TARIFA), detalhe em
  `marketplace_lancamento`. Parâmetro faltando ou venda em outra situação: 409 com a lista e nada gravado.
- **Lançamento avulso**: líquido pendente de cada venda/linha. Crédito → `conta.lancar` (C, conciliado, `LANCAMENTO_DIRETO` S,
  vínculo RESSARCIMENTO); débito → título a pagar já baixado (vínculo TARIFA ou DEVOLUCAO); saque com "transferir" → débito no
  Mercado Pago e crédito na conta do saque (não conciliado no banco). Plano/centro/fornecedor/tipo vêm da tela ou, vazios, dos
  parâmetros do tipo (créditos e débitos juntos usam sempre os parâmetros). Não aceita venda conciliável (use Baixar) nem líquido zero.
- **Estorno** (465.03): do lote inteiro ou de uma venda do lote. Desconcilia o lançamento da baixa, estorna pelo serviço único
  devolvendo desconto/acréscimo de antes (`restaurar`), exclui o título gerado do Full, os títulos a pagar das despesas
  (`excluirPagamentoGerado`) e os lançamentos avulsos/transferências; grava `ESTORNO` em `conciliacao_mktp_conta_receber`,
  `ESTORNADO_EM` nos lançamentos e `DATA_ESTORNO` no lote quando tudo foi estornado; movimentos voltam a pendentes. Caixa
  encerrado, lançamento conciliado em outro lugar, cheque/cartão/crédito: 409 do serviço de baixa.
- **Importação**: CSV/XLSX até 20 MB. Número da conta do nome ≠ conta escolhida: 409 `outra_conta` (a tela pergunta e reenvia com
  `confirmar_outra_conta`). Mesmo arquivo (hash): 200 "já importado". Conferência que não fecha: importa, grava `CONFERE = 'N'` e avisa.
  Relatório sem a coluna do parcelamento sem juros: importa e avisa (as vendas com parcelamento ficariam em "Verificar no SAX").
- **Reimportação substitui os pendentes (26/11/2026)**: o arquivo vale para o período dele (primeira a última liberação). Os
  movimentos **pendentes** da conta nesse período são apagados e regravados com os dados do arquivo novo, para que um relatório
  mais completo corrija o que entrou incompleto (caso real: relatório do painel em português sem a coluna do parcelamento; a chave
  não leva as tarifas, então o arquivo novo era ignorado). Pendente = situação P/D, sem lote e sem histórico em
  `marketplace_lancamento` da mesma venda (também estornada). Conciliados, ignorados, com histórico de lote e movimento sem pedido
  com vínculo/diferença aceita **nunca** mudam. As decisões da venda (títulos vinculados, diferença aceita) passam para os
  movimentos novos do mesmo pedido; a diferença aceita cai se o valor do título (bruto + desconto) mudou. Vale em qualquer
  formato (português/inglês). Recusa (409 `duplicaria`, com os pedidos) só quando o arquivo traz **com outra chave** um movimento
  protegido do período (pedido presente no arquivo, ou movimento sem pedido ausente): ele seria duplicado. A primeira versão
  recusava pelo formato e barrou à toa o relatório em inglês sobre o em português na rsconnect (40 conciliados com as mesmas
  chaves). `movimentos.gravar({ substituir })` e `protegidosDuplicariam`; testes em `test/marketplace/reimportacao.test.js`.
- **Chave sem SOURCE_ID** (layout em português): `L | descrição | r:<referência>|<pedido> | dia | crédito | débito | bruto |
  ocorrência`. Reimportar o mesmo arquivo ou um período sobreposto dá a mesma chave; as reservas `reserve_for_dispute` −x e +x
  têm valores diferentes; duas linhas idênticas no mesmo dia ganham ocorrência 1 e 2 (por isso um período que corte o dia ao
  meio poderia duplicar uma linha idêntica — o painel exporta dias inteiros). O layout em inglês continua com o `SOURCE_ID`.
- **Filiais**: toda rota confere a empresa da conta nas filiais liberadas (404); a lista de contas só traz as liberadas.
- **Auditoria**: conta (I/A), parâmetros (A, campo a campo por tipo), arquivo importado (I), lote (I na baixa e no avulso, A no
  estorno), decisões por venda em `marketplace_movimento` (vínculo, diferença, ignorar) e os títulos a receber baixados/estornados.

## 4. Endpoints (`/conciliacao_marketplace`)

| Método e rota | Permissão | O que faz |
|---|---|---|
| `GET /contas` (`?desconectadas=1`) | 465.01 ou .04 | Contas das empresas liberadas (com `manual`) |
| `POST /contas`, `PUT /contas/:id` | 465.04 | Cadastro manual (empresa, numero, apelido, conta_movimento, conta_saque, fornecedor, tipo_pagamento, tolerancia); 422/409 |
| `DELETE /contas/:id` | 465.04 | Inativa (manual) ou desconecta (OAuth) |
| `GET /contas/:id/parametros`, `PUT ...` | .01/.04, .04 | Parâmetros por tipo (+ nomes); `{ tipos: { comissao: { plano, centro, fornecedor, tipo_pagamento } } }` |
| `POST /contas/:id/importar` | 465.02 | `{ nome, conteudo (base64), confirmar_outra_conta }` |
| `GET /contas/:id/arquivos` | 465.01 | Arquivos importados |
| `GET /contas/:id/vendas?data_inicial&data_final` | 465.01 | Vendas classificadas, totais por situação, arquivos do período, parâmetros e nomes |
| `POST /contas/:id/baixar` | 465.02 | `{ vendas: [chaves] }` |
| `POST /contas/:id/devolucao` | 465.02 | `{ vendas: [chaves] }` — conciliar devolução (linhas do extrato na conta, sem baixa); `avisos` com os títulos em aberto |
| `POST /contas/:id/avulso` | 465.02 | `{ vendas, plano, centro, fornecedor, tipo_pagamento, transferir, historico }` |
| `GET /contas/:id/titulos` | 465.02 | Títulos a receber em aberto da empresa (busca do vínculo) |
| `PUT /contas/:id/vinculo` | 465.02 | `{ venda, titulos }` (vazio desfaz) |
| `PUT /contas/:id/diferenca` | 465.02 | `{ venda, aceitar }` |
| `POST /contas/:id/ignorar` | 465.02 | `{ vendas, motivo, voltar }` |
| `GET /contas/:id/lotes`, `GET /contas/:id/lotes/:lote` | 465.01 | Lotes e lançamentos |
| `POST /contas/:id/lotes/:lote/estornar` | 465.03 | `{ venda? }` |

A 465.04 (Conectar conta) também vale para o cadastro manual da conta e dos parâmetros: é a mesma responsabilidade (ligar a
conta do Mercado Livre à empresa e dizer onde lançar), e quando o OAuth chegar o cadastro manual vira a tela de parâmetros da conta conectada.

## 5. Tela

Cabeçalho com Ajuda (`saxweb-conciliacao-marketplace`), Exportar (XLSX/CSV/PDF dos filtros ou dos selecionados, no servidor),
Lotes, Contas e parâmetros (465.04) e Importar arquivo (465.02). Filtros: busca, conta, liberação de/até, Limpar (guardados
no `sessionStorage`). Conferência do arquivo (saldo inicial, créditos, débitos, saldo final, confere/não fecha) e cartões por
situação (clicáveis). Grid com seleção múltipla, prévia lateral da venda (situação e motivo, valores, pedido, títulos,
linhas do relatório e as ações), barra fixa com Baixar/Lançar avulso/Ignorar (quantidades). Permissões nunca ocultam
(`bloqueio_permissao` e `data-aviso-*`). Histórico de alterações da conta no modal de contas (065.01). Celular: conferido a 390 px
sem rolagem lateral. Sem colunas escolhidas nem filtro avançado (tela de operação, como a Conciliação bancária e a de cartões:
entrou em `FORA_DO_TESTE` do `tests/telas/rotas.js` com o motivo).

## 6. Testes feitos

- `npx jest test/marketplace`: 73 testes (53 da etapa 1 + 20).
- Arquivo real (11/11/2026, só no scratchpad, nada copiado): lido como português, conta reconhecida pelo nome, conferência
  2.919,07 + 11.198,03 − 1.037,36 = 13.079,74 (confere), 78 movimentos (64 vendas, 3 mediações, 6 reservas, 3 devoluções, 1
  cobrança MELIPAYMENTS, 1 crédito sem referência), 78 chaves distintas, 64 pedidos. Contra a base DP (só leitura): 10 pedidos
  encontrados, os 10 com título = bruto + desconto; classificação: 10 conciliáveis, 3 devolvidas (líquido zero), 51 sem pedido
  no SAX, 2 outros créditos/débitos.
- Demo (API 3030 + front 8095, Playwright): cadastro/edição da conta e parâmetros, nova conta (validação, outra empresa),
  importação (17 movimentos, confere), reimportação (nada novo), arquivo de outra conta (aviso), baixa de 5 conciliáveis num lote,
  diferença aceita + baixa, vínculo manual + desconto aceito + baixa, avulsos (cobrança e crédito, juntos e separados), devolvida
  marcada como tratada, lotes, estorno de lote e de venda, exportação XLSX/CSV/PDF, 403 sem permissão, celular 390 px. Saldo da
  conta do Mercado Pago = soma dos líquidos (1.338,59) e, depois de estornar tudo, zero; títulos voltaram com o desconto/acréscimo
  de antes; título do Full excluído.

## 7. Pendências

1. API do Mercado Livre/Mercado Pago (OAuth na Loja de integrações, relatório pela API, cron) — etapa seguinte.
2. Baixa parcial na "Diferença de valor" (hoje: aceitar como desconto/acréscimo, vincular ou ignorar).
3. `marketplace_tolerancia` no catálogo de parâmetros (`utils/parametros_catalogo.js`, Parâmetros da empresa > Regras das telas).
4. Desktop: bloquear o estorno de lote com `MARKETPLACE_CONTA_ID` (decisão 5 da etapa 1); hoje o desktop apagaria os
   lançamentos mas não os títulos a pagar das tarifas gravados pela web.
5. Aplicar as seções 11 a 14 no dp/clientes e gravar na `versao_script_sax` (o usuário faz).
6. Os 54 pedidos do arquivo real que não existem no SAX (motivo desconhecido; a Grupar precisa conferir a integração Plug4Market).
7. Post da wiki (texto em `04_post_wiki.md`) e o artefato "Refatoração SAX Web".

## Empresas que faturam pela conta (chamado 52438, 10/12/2026)

RS Connect: o relatório do Mercado Livre vem na conta da Matriz (empresa 1), mas a nota e o título são da filial de SP
(empresa 5). Antes, a venda ficava em "Verificar no SAX" ("O pedido … é da empresa 5, não da empresa da conta") e o
vínculo manual recusava o título. O desktop não tinha essa trava (a consulta do pedido não filtra a filial).

Decisões aprovadas em 10/12/2026:

1. Lista por conta, `marketplace_conta.EMPRESAS_FATURAMENTO` ("Empresas que faturam por esta conta"; vazio = só a
   empresa da conta). Só empresas cadastradas e liberadas ao usuário (422).
2. O título da filial é baixado na conta movimento do Mercado Pago da conta (a baixa não exige a mesma filial).
3. Tarifas, frete e custo de desconto viram títulos a pagar da empresa do pedido (ou do título vinculado à mão);
   lançamento avulso continua na empresa da conta.
4. O título gerado do Full fica na empresa do pedido.

Código: `contas.empresasDaConta()`, `casamento.casar({ empresas })`, `conciliacao.filialDaVenda()`, `vincular({ liberadas })`
e a busca de títulos (`GET /contas/:id/titulos`, com a empresa no cartão). Script: `script_conciliacao_marketplace_filiais.sql`
(versão do desktop 4.3.9.2). Testes: `test/marketplace/empresas_conta.test.js`. Demo: pedido 113 da segunda empresa.
