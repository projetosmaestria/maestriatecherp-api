# Gerenciador de comissões — decisões aprovadas e etapa 1

Data: 20/11/2026. Levantamento completo em [`levantamento.md`](levantamento.md) (desktop `VENDAS/GerencComiss.pas`,
banco, parâmetros e as 22 decisões). Este documento registra o que foi **aprovado** e o que a **etapa 1** (API) fez.

## 1. Decisões aprovadas (todas como recomendadas, em 20/11/2026)

| # | Assunto | Decisão |
|---|---|---|
| 1 | Menu | Vendas > Operações > "Comissões" > "Gerenciador de comissões" (rota `sales/commissions`, controller `App\Controllers\Sales\Commissions`). |
| 2 | Escopo | Gerenciar o que o desktop gerou: consultar, liberar/bloquear, ajustar, gerar pagamento, **estornar pagamento**, exportar. Motor de cálculo, geradores (344) e detalhe por item ficam para depois. |
| 3 | Permissões | Códigos do desktop, sem código novo: 072.01 consultar, .02 outros vendedores, .03 liberar/bloquear, ajustar, gerar e estornar pagamento, .04 dados restritos, .05 base efetiva, .07 total com desconto dos itens, .08 exportação; 365.01 relatório PDF; 344.01 geradores (futuro). Grupos 072, 344 e 365 em `permissoes_grupos()`. |
| 4 | Vendedor | Sem 072.02, só as comissões do próprio usuário; o filtro fica travado (pedir outro responde 403). |
| 5 | Dados restritos | Regra do desktop, aplicada na API: sem 072.04, série/número, transação, %, comissão e paga vazios; vencimento só do mês corrente (sem os períodos de cadastro e de pagamento); liberar/bloquear negado. |
| 6 | Base exibida | "Base efetiva" ou "Venda/parcela"; sem 072.05, sempre "Venda/parcela" (na API). |
| 7 | Filtros | Vendedor, empresa (só as liberadas), liberadas, pagas, período por tipo de data (cadastro, vencimento, liberação, pagamento ao vendedor, pagamento do título), faturamento, parcela, busca, filtro avançado e colunas escolhidas. |
| 8 | Grid | Seleção só de liberada e não paga; faturamento com o cliente abaixo; selos liberada/bloqueada, manual/automática, paga, devolução; "Pagamento gerado em". |
| 9 | Totais | Base, %, comissão e paga dos filtrados calculados na API (como o `Totaliza` do desktop); aviso quando `COMISSAO_POR_FAIXA_DE_VALOR = S`. |
| 10 | Liberar/bloquear | Em lote, pelo `CODIGO` da linha (corrige o defeito 1.7-1), tudo ou nada (409 se alguma estiver paga), `TIPO_LIB = 'M'`, em `services/financeiro/baixa/comissao.js`, com auditoria. |
| 11 | Ajustar valor | `COMISSAO` (e `BASE` só se informada), só sem pagamento; detalhe por item só consulta. |
| 12 | Gerar pagamento | Um vendedor por vez; valores iniciais do colaborador; em transação; títulos pelo serviço de títulos (passam pela alçada); `COMIS_PAGA = COMISSAO`, `DATA_PGTO = hoje`; `contas_comis` como o desktop; rateio corrigido; 422 com o que falta. |
| 13 | Estorno | Correção do `DELETE /contas_pagar` **e** "Estornar pagamento" no gerenciador: tudo ou nada pelo pagamento inteiro (mostrando antes os títulos e as comissões), 409 para título baixado, em remessa ou com lançamento em conta, exige 072.03 + 115.04. |
| 14 | Prévia e Mais ações | Prévia com faturamento, título a receber, itens, títulos a pagar; "Comissões deste título" em Pagamentos. |
| 15 | Exportação/relatório | XLSX/CSV (072.08) e PDF (365.01); os `.fr3` não migram. |
| 16 | Sobre pedido | Lista igual; itens de `comis_gerorca` na etapa do motor. |
| 17 | Filiais | `filiais.condicao` em tudo; fora das liberadas, 404. |
| 18 | Parâmetros | Assunto "Comissões" no catálogo (seção 10 do levantamento), sistema e empresa; `LIBER_COMIS` com opções conforme `TIPO_PGTO_COMIS` (por faturamento, "Manual" = `ACC`); 422 para combinação que o desktop não grava. |
| 19 | Banco | `script_comissoes.sql` só com índices; órfãos **não** viram NULL; unicidade de `comis_pgto` sem mudança. |
| 20 | Auditoria | `auditoria.registrar` (tabela `comis_pgto`, entidade "Comissão") e `comis_pgto` em `UserLog::CADASTROS`. |
| 21 | Fora | Motor, geradores, edição por item, crédito ao cliente, conta corrente do vendedor, marketplace (696), direitos autorais/montagem, aplicativo. |
| 22 | Etapas | 1 API; 2 tela; 3 relatório PDF, testes de tela, wiki e artefato; 4 motor. |

Respostas às perguntas do levantamento: (1) os dois formatos (F e P) desde a etapa 1; (2) dados restritos como no
desktop; (3) estornar pagamento no gerenciador: sim; (4) órfãos mostrados como "faturamento/título excluído", sem mudar o
banco; (5) "paga" = pagamento gerado, mostrando "Pagamento gerado em"; (7) estorno de título que cobre várias notas
estorna todas as comissões do título juntas, mostrando a lista antes. A medição na mega (pergunta 6) segue pendente
(base incompleta no 241).

## 2. O que a etapa 1 fez (API, sem a tela)

### Rotas (`routes/vendas/comissao_gerenciador.js`, montadas em `/comissao_gerenciador`)

| Rota | Permissão | O que faz |
|---|---|---|
| `GET /` | 072.01 | Listagem server-side de `comis_pgto` com os filtros da decisão 7, filtro avançado (`avancado`), colunas (`colunas`), ordenação, `somente_total=1` e os totais dos filtrados. Sem 072.02 só o próprio vendedor; sem 072.04 os dados restritos vêm `null` e o vencimento fica no mês corrente; sem 072.05 a base é "venda/parcela". Cada linha traz `selos` (liberada, bloqueada, paga, devolução, cancelada, faturamento_excluido, titulo_excluido) e `selecionavel`. |
| `GET /filtros` | — | Catálogo do filtro avançado (`controllers/vendas/comissao_gerenciador_filtros.js`, `CAMPOS`); campos restritos só com 072.04/072.05. |
| `GET /:id/resumo` | 072.01 | Prévia: comissão, faturamento (bloqueado sem 072.04), título a receber, itens (`comis_ger`; total só com 072.07) e títulos a pagar do pagamento. |
| `POST /liberar`, `POST /bloquear` | 072.03 + 072.04 | `{ ids }`, tudo ou nada, 409 se alguma tiver pagamento gerado. |
| `POST /ajustar` | 072.03 + 072.04 | `{ ids, percentual }` (sobre a base efetiva) ou `{ itens: [{ id, comissao, base? }] }`. |
| `GET /pagamento/preparar` | 072.03 | Valores iniciais (fornecedor/plano/centro/projeto/atividade do colaborador, empresa, `REC_PADRAO`, competência), bloqueios e pendências. |
| `POST /pagamento` | 072.03 | Gera os títulos (parcelas informadas ou por quantidade/dias/intervalo, `dividir` por projeto/atividade/centro de custo do título a receber) numa transação. |
| `GET /estorno` | 072.01 | O pagamento inteiro (todos os títulos e comissões ligados) com o motivo de cada título que não pode ser excluído. |
| `POST /estorno` | 072.03 + 115.04 | Estorna tudo ou nada; `confirmar` = títulos mostrados na confirmação (se mudou, 409). |
| `GET /titulo_pagar/:ids` | 072.01 | Comissões pagas pelos títulos (para "Mais ações > Comissões deste título" em Pagamentos). |

Telas registradas: `vendas_comissoes` em `TELAS` de `grid_preferencia.js` (colunas, catálogo `COLUNAS`) e de
`filtro_salvo.js` (filtros salvos).

### Serviços

- `services/financeiro/baixa/comissao.js`: `liberarManual(t, ids, { liberar })` e `ajustarValores(t, itens)` — pelo
  `CODIGO`, com trava (`FOR UPDATE`), 409 se alguma estiver paga.
- `services/vendas/comissao_pagamento.js`: `pagamento` (fecho dos vínculos `contas_comis`: títulos ↔ comissões), `gerar`,
  `estornar`, `estornarComissoes`, `bloqueios`.
- `services/financeiro/contas_pagar.js`: `bloqueiosExclusao` (baixado, lançamento em conta, remessa `RE`/`AG`,
  faturamento) e `excluir` — usados pelo `DELETE /contas_pagar` e pelo estorno.
- `services/financeiro/baixa/titulo.js` `inserirPagar` ganhou `lancamento`, `competencia`, `serie` e `parcela`
  (opcionais; sem eles, o comportamento de antes).

### Correção do `DELETE /contas_pagar`

Título com `contas_comis`: as comissões voltam para "sem pagamento" (`COMIS_PAGA = 0`, `DATA_PGTO` zerada, pela chave
`COD_NF + VEND + COD_REC`, como o desktop) e os vínculos são apagados na mesma transação, com auditoria do título e de
cada comissão. Também passou a: responder 404 para título de empresa não liberada, 409 para título em remessa (e o erro
do gatilho `45000` vira 409 com a mensagem do banco).

### Parâmetros (`utils/parametros_catalogo.js`, assunto `comissoes`)

Sistema: `TIPO_PGTO_COMIS`, `LIBER_COMIS`, `LIBERAR_COMIS_REPASSE`, `BASE_COMIS`, `COMISSAO_VALOR_BRUTO_ITEM`, `COMIS_ORC`,
`BASE_COMPART`, `BASE_PEDIDO_COMPART`, `COMISSAO_PEDIDO_FATURAMENTO`, `LIMIT_COMIS`, `COMISSAO_POR_FAIXA_DE_VALOR`,
`PERIODO_COMISSAO_FAIXA_VALORES`. Empresa: `COBRANCA_FRETE` (0–5) e `REC_PADRAO` (explicação ampliada). Saíram
`DIAS_VISTA` e `COMPART_COMIS_PED`. `LIBER_COMIS` e `PERIODO_COMISSAO_FAIXA_VALORES` têm `opcoesPor` (opções conforme
`TIPO_PGTO_COMIS`; o editor de parâmetros do front troca as opções na hora) e a gravação recusa (422) F + `M` e F +
pagamento/vencimento (`problemasDeComissao`). O serviço de baixa já respeitava `TIPO_PGTO_COMIS` (F + `ACC` = manual:
nada é liberado na baixa nem na conciliação).

### Front (o mínimo, sem a tela)

- `app/Helpers/Permission_helper.php`: grupos 072 (01–08), 344 e 365 (caminhos conferidos em `permissoes_item`).
- `app/Controllers/Param/UserLog.php`: `comis_pgto` em `CADASTROS` (tela `sales/commissions#`, a da etapa 2).
- `public/dist/js/helpers/parametros_catalogo.js`: suporte a `opcoesPor` e sincronia do mesmo parâmetro em mais de um assunto.

### Banco

`scripts_banco/script_comissoes.sql` (índices `comis_pgto(VEND, DATA_CADASTRO)`, `(VEND, VENCIMENTO)` e
`contas_comis(COD_NF, VEND, ITEM)`), registrado no README, aplicado 2× na engepad e no demo locais; versão do desktop em
`scripts_banco/versao_sax/script_comissoes.sql`, testada 2× em banco descartável. **Não** gravada na `versao_script_sax`.

### Demo e testes

- `demo/dados/comissoes.js` (registrado no `gerar_dados.js`, reexecutável).
- `test/vendas/comissao_gerenciador.test.js`, `test/financeiro/contas_pagar_exclusao_comissao.test.js`,
  `test/vendas/comissao_parametros.test.js`.

## 3. Decisões tomadas na implementação (sem consulta)

1. **Base "venda/parcela" decidida pela linha** (`COD_REC > 0` = parcela, senão a nota), e não pelo parâmetro como no
   desktop: as comissões geradas antes de uma troca de `TIPO_PGTO_COMIS` continuam com a base certa.
2. **"Paga"** = `DATA_PGTO` preenchida **ou** `COMIS_PAGA <> 0` (o desktop usa só a data; a baixa usa só o valor).
3. **Estorno pelo pagamento inteiro**: o fecho dos vínculos junta todos os títulos e comissões ligados. No
   `DELETE /contas_pagar`, excluir só uma parcela de um pagamento de comissões responde 409 com os outros títulos (o
   desktop estornava as comissões e deixava as outras parcelas a pagar).
4. **Rateio**: com "dividir", cada comissão fica ligada só aos títulos do seu grupo (o desktop liga todas a todos);
   grupo com total ≤ 0 (só devoluções) responde 422.
5. **Ajuste e liberação exigem 072.04** além da 072.03 (o desktop esconde os valores sem a .04; liberar já exigia).
6. **"Aplicar %" usa a base efetiva** (`CP.BASE`), não a base exibida (o desktop gravava a base da tela, o que trocava a
   base efetiva pelo total da nota no modo "venda").
7. Comissão de **faturamento excluído** não pode ser paga (422): `contas_comis.COD_NF` tem chave estrangeira para
   `cad_nf`.
8. Sem 072.04, o filtro pelo número do faturamento e os períodos de cadastro/pagamento são ignorados com aviso
   (`avisos`), e a busca por texto procura só no cliente.
9. Empresa da comissão = a da nota; com a nota excluída, a do título a receber.
10. `DELETE /contas_pagar` passou a conferir a empresa do título (404 fora das liberadas), como as demais rotas.

## 4. Pendências para a etapa 2 (tela) e depois

- Tela `sales/commissions` (controller `App\Controllers\Sales\Commissions`, view, `public/dist/js/sales/commissions/`):
  listagem padrão com segmentados, colunas, filtro avançado, totais, barra dos selecionados (base, %, comissão, total dos
  faturamentos: `total_produtos + total_servicos` das linhas), prévia (`/:id/resumo`) com histórico, Mais ações,
  modais de ajuste, gerar pagamento (`/pagamento/preparar` + `POST /pagamento`) e estornar (`GET /estorno` →
  confirmação → `POST /estorno` com `confirmar`), menu e `tests/telas/rotas.js`.
- Exportação XLSX/CSV (072.08) no controller do front pela listagem (`limit=-1`) e PDF "Relatório de comissões" (365.01,
  072.06 para itens) — etapa 3.
- Pagamentos (contas a pagar): "Mais ações > Comissões deste título" (`GET /comissao_gerenciador/titulo_pagar/:ids`) e o
  aviso na confirmação da exclusão (o 409 já explica).
- Itens da comissão sobre pedido (`comis_gerorca`) na prévia — com o motor (etapa 4).
- Gravar a versão do script na `versao_script_sax` (aguarda autorização e número reservado).
- Medir os parâmetros e volumes na base do cliente quando a mega do 241 estiver completa.
- Post da wiki, artefato de refatoração e PRs (entrega).

## 5. Comissões por item, sobre pedido e relatório (29/11/2026)

Revisão do banco (sem mudança de estrutura) e medições em engepad, demo e nas bases do servidor de testes (só leitura)
no relatório da fase 1. Decisões aprovadas:

| # | Assunto | Decisão |
|---|---|---|
| B | Comissões por item | Edição manual do % ou do valor de cada produto/serviço, sem recalcular pela regra: % até 100, valor até a base do item, total de cada aba até a base dos itens e, com `LIMIT_COMIS = S`, até a base menos a comissão dos outros vendedores nos mesmos itens (valores absolutos; na devolução os itens ficam positivos e a comissão a pagar negativa). Grava os itens e a soma em `comis_pgto` numa transação, com auditoria; pagamento gerado em qualquer comissão afetada: 409. 072.03 + 072.04 (072.07 para o total do item). |
| C/D | Sobre pedido e origem | Um único "Comissões por item" com as abas Produtos e Serviços. A origem é decidida **pela linha** (itens da nota com `COD_PED > 0` = pedido), não pelo `COMIS_ORC`: em várias bases com `COMIS_ORC = S` os itens do pedido estão zerados e a comissão veio do faturamento. Sobre pedido, edita `comis_gerorca` e a cópia do item em **todas** as notas do pedido (`comis_ger`), recalculando a comissão a pagar de cada nota (o desktop só mudava a nota da linha); a tela mostra antes as comissões afetadas. A prévia passa a ler os itens do pedido. |
| 3 | Item com várias linhas | Um item pode ter uma linha por título (`comis_ger.CONTA_RECEBER_ID`) ou por parcela do orçamento (`comis_gerorca.SEQUENCIA_PARCELA`): o novo valor é dividido pela base de cada linha (o desktop gravava o valor inteiro em todas). |
| 4 | Comissão por parcela | Itens do próprio título: muda só a comissão da parcela. Itens só da nota inteira: as parcelas recebem o novo total na proporção da base. Sem itens ou itens só de outras parcelas: só consulta. Parcela dividida (cartão/baixa parcial): só consulta. Se a comissão de hoje não bate com a soma dos itens, a tela mostra a diferença e pede confirmação. |
| 5 | Totais do vendedor | `vend_nf` (e `vend_orca` sobre pedido) atualizados na mesma transação: `BASE_*` = base dos itens com comissão, `COMIS_*` = comissão (como o gerador do desktop; o `LIMIT_COMIS` do desktop lê esses totais). |
| 6 | Teto | Separado por produtos e serviços (o desktop usava o total de produtos também nos serviços). |
| 7 | "Exibir regra" | Fica para a etapa do motor (a regra não é gravada nos itens). |
| 8 | Opções do relatório | Modal antes do PDF e da planilha: produtos e serviços (072.06), uma página por vendedor, nº da parcela e clientes de atacado ou varejo (`cad_clie.ATAC_VAREJO`, também no filtro avançado e como coluna). |
| 9 | Planilha com itens | Aba "Itens" no XLSX (072.06 + 072.04); o CSV sai sem itens. |

Correção: a prévia e o relatório ligavam o item pela condição `mvto_produtos.CODIGO = comis_ger.CHAVE`, mas `CHAVE` é o
código do produto/serviço; a ligação certa (a do desktop) é `CHAVE_MVTO = COD_NF AND ITEM = ITEM`.

Rotas: `GET /comissao_gerenciador/:id/itens` e `PUT /comissao_gerenciador/:id/itens` (serviço `services/vendas/comissao_itens.js`).
Fora: motor de cálculo ("Recalcular pela regra").

### Correções da revisão (29/11/2026)

- **Decisão 4, itens só da nota inteira**: o novo total da nota menos o já pago nas parcelas com pagamento gerado vai
  para as parcelas sem pagamento, na proporção da base (`planoDasNotas` → plano `proporcional`); as pagas ficam como
  estão (`mantidas` no GET, com `redistribui` nos alvos); todas pagas → só consulta (409 no PUT); o restante com o sinal
  trocado (redução abaixo do já pago) → 422. A janela mostra cada parcela com a comissão de hoje e a de depois.
- **Sem 072.03**: a janela abre editável e o "Gravar itens" mostra o Acesso Negado (antes ficava oculto).
- **Contas a receber do vendedor** (`RelComiss.pas` `imprimirContasReceberDoVendedor`; a aba está oculta no desktop desde
  2020): `GET /comissao_gerenciador/contas_receber_vendedor` — títulos (`ct_receb`) dos clientes com o CPF do vendedor
  (só dígitos; CPF vazio ou zerado não liga; o desktop compara o texto como está), situação como o "Situação dos títulos"
  do desktop (pendentes, recebidos, perdidos, caução, cartório, todos) e os períodos de lançamento, vencimento e
  recebimento; colunas do desktop mais o cliente. Desktop sem permissão própria: exige 072.01, 072.04 e 102.01 (consultar
  o contas a receber), sem 072.02 só o próprio vendedor, `filiais.condicao` em `R.FILIAL` (o desktop não filtra empresa).
  No front, opção da janela do PDF (bloco depois das comissões de cada vendedor) e da planilha (aba "Contas a receber").

## 6. Etapa A: motor de cálculo, "Recalcular pela regra" e "Exibir regra" (29/11/2026)

Levantamento e comparação com o desktop em [`motor_calculo.md`](motor_calculo.md). Serviço `services/vendas/comissao_calculo/`
(funções puras + leitura com SQL fixo), script só leitura `scripts/comissoes_comparar_desktop.js`.

- **Recalcular pela regra** (Comissões por item): `GET /comissao_gerenciador/:id/itens/regra` mostra, por item, a regra de
  hoje, a base, o % e a comissão antes e depois (como o Gerador de comissões s/faturamento; sobre pedido, como o gerador
  s/pedido). Grava pelo mesmo `PUT /:id/itens` com `regra: true` e `esperado` (o servidor calcula de novo na transação; se
  mudou desde a tela, 409; transação sem comissão ou nota cancelada, 422; limites sobre a base nova, 422). Mesmas travas da
  edição manual (pagamento gerado, 072.03 + 072.04), auditoria com a base e a regra de cada item. Diferente do desktop (que
  só copia o % e, na comissão por parcela, mantém a base gravada), a web grava **base e comissão** de cada linha: a do
  mesmo título quando os títulos de hoje batem com os gravados; senão, o total do item dividido pela base de hoje.
- **Faixa de valores**: o recálculo usa o % da regra sem a faixa e avisa (o total do mês só o Gerador do desktop refaz).
- **Exibir regra** (decisão 7): opção "Exibir a regra de comissão de hoje em cada item" no modal do PDF e da planilha
  (só com os itens): coluna "Regra de hoje" no PDF e "Regra de hoje" + "% da regra de hoje" na aba "Itens" (`regra=1` na
  listagem da API).
- **Demo**: três regras fictícias (geral 3%, Patrícia 5%, venda com indicação 2%) e as transações de venda gerando comissão
  (`demo/dados/comissoes.js`, `gerarRegras`).
- Fora: gerador 344 na web (geração/regeração de `comis_pgto`, segunda passada da faixa, crédito ao cliente), comissão
  na gravação do faturamento de saída (só existe no desktop).
