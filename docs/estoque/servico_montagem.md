# Serviço de montagem (`services/estoque/montagem.js`)

Serviço genérico da API pública para montar produtos a partir dos componentes pelo **lote de montagem** do SAX
(`principal.cad_lote`, `pro_lote`, `comp_lote`). É usado:

- pela tela **Compras e Estoque > Lotes de montagem** (`controllers/compra/lote_montagem.js`: criar, gravar os itens novos
  e finalizar), sempre com as **opções padrão** — o comportamento da tela não mudou;
- por rotinas que montam sozinhas (ex.: a produção automática na venda de um módulo instalado). Nada específico de um
  módulo fica na API pública: o módulo só chama o serviço.

Decisões: N1 e N2 de 22/11/2026 (`saxweb-modulos/food/api/docs/pre_preparo_decisoes.md`, seções 7 e 8, ajustes 2, 3 e 4),
N3 (custo) como recomendada no mesmo documento.

## Regras gerais

- Tudo roda na **transação de quem chama** (`opcoes.transaction`, obrigatória; `opcoes.req` vai para o log de estoque).
- O serviço **não confere permissão nem grava auditoria**: isso é do chamador (a tela confere as permissões 063.x e grava
  a auditoria; uma rotina registra o que fizer sentido para ela).
- Saldo só pela **rotina única de estoque** (`services/estoque/movimento.js`); os vínculos de lote/série do lote
  (`lotes_series_comp_lote`, `lotes_series_lote`) só por ela (`concluirLotesMontagem` / `estornarLotesMontagem`).
- Movimentos: `CHAVE_MVTO` = lote e `LOTE_MONTAGEM_ID` = lote; entrada `P`/E com `ITEM` = item do `pro_lote`; saída
  `PU`/S com **`ITEM` = item × 1000 + seq** do componente, único no lote. Uma baixa posterior do mesmo componente
  (pendência) usa o próximo número livre do bloco do item (item × 1000 + 1 a 999). Antes, a tela gravava os PU como
  1, 2, 3... por finalização; nada lia esse número (o desktop usa um contador global e exclui por `CHAVE_MVTO` e
  `TIPO LIKE "P%"`), e o estorno do item precisa separar as montagens de cada item.

## Funções

| Função | O que faz |
|---|---|
| `abrirLote({ setor, usuario, automatico, data, hora }, opcoes)` | Abre o lote (`SITUACAO` A) no setor (existente e ativo). `automatico`: letra da rotina (true = `S`), gravada em `cad_lote.AUTOMATICO`; sem a coluna na base, 503 sem gravar |
| `incluirItem(lote, { item?, produto, quantidade, pedido, sequencia, observacao, composicao? }, opcoes)` | Inclui o produto a montar (`pro_lote`) e a composição (`comp_lote`): a informada (quantidade total do item) ou a do item do pedido (`comp_orca`) ou a da engenharia (`com_prod`) × quantidade |
| `montarItem(lote, item, opcoes)` / `montarItens(lote, [itens] \| null, opcoes)` | Entrada do que falta produzir de cada item e saída do que falta montar de cada componente, numa gravação só (travas em ordem fixa). Devolve `{ movimentos, lotes, avisos, pendencias, custo, itens }` |
| `baixarPendentes(lote, opcoes)` | Baixa o que ficou pendente dos componentes dos itens já produzidos (padrão `permitirPendente: true`) |
| `fecharLote(lote, { conferirPendentes = true, aceitarPendentes = false }, opcoes)` | Fecha o lote (`SITUACAO` F). Com pendência (item não produzido ou componente não baixado): 409 com a lista, salvo `aceitarPendentes` |
| `estornarItem(lote, item, { removerItem, permitirFinalizado }, opcoes)` | Desfaz a montagem do item ("pronto" marcado por engano, decisão P21): estorna pela rotina os P e PU do item, devolve os lotes/séries e os vínculos, diminui `PRODUZIDO` e `QTDE_MONTADA`; `removerItem` tira o item do lote. Lote finalizado: 409 |
| `travarLote(lote, opcoes)` | `SELECT ... FOR UPDATE` do cabeçalho |
| `registrarOrigem(letra, texto)` / `descricaoOrigem(letra)` | Nome da rotina que gera lotes automáticos, usado nas mensagens (o módulo registra a sua letra ao carregar) |
| `temColunaAutomatico()` / `marcaAutomatico(lote)` | A base tem `cad_lote.AUTOMATICO`? (cache por empresa) / a letra do lote |

Erros do serviço: `ErroMontagem` (`status`, `message`, `extra`, ex.: `lotes_necessarios`, `pendencias`,
`lotes_vencidos`); erros da rotina de estoque continuam como `ErroEstoque` (422 estoque insuficiente, lote sem saldo...).

## Opções da montagem

| Opção | Padrão (tela) | Rotina automática (ex.) | Efeito |
|---|---|---|---|
| `lotes` | lotes da tela | — | `[{ tipo: 'P', item, lotes } \| { tipo: 'PU', item, seq, lotes }]` informados |
| `usarSeparados` | true | — | usa os lotes separados no lote pelo desktop (`lotes_series_comp_lote.QTDE_SEPARADA`) quando somam a quantidade e têm saldo |
| `escolherLotes` | null | `'FEFO'` | null: só informados/separados, senão 422 `lotes_necessarios`. FEFO: escolhe **dentro da transação, depois da trava** do produto no setor (`travarLinhas` + `saldosNoSetor(..., { travar: true })`), validade mais próxima primeiro |
| `aceitarVencido` | true | false | false: FEFO sem os vencidos em `dataReferencia` (padrão: o dia do movimento), com aviso quando há vencido com saldo; lote vencido informado = 422 |
| `permitirPendente` | false | true | false: tudo ou nada (422, nada gravado). true: baixa o que houver e o resto fica pendente em `comp_lote` (`QTDE_MONTADA` < `QUANTIDADE`); o produto montado entra assim mesmo. **Lote nunca fica negativo**; produto sem lote segue "Estoque negativo > Permitir?" da empresa (`empresas.ESTOQUE_ZERADO`, `saldoParaSaida`) |
| `gravarCusto` | false | true | baixa pelo custo médio do componente (`VALOR_UNITARIO`/`CUSTO_MEDIO` do PU, `ULT_CUSTO` = último custo) e entrada do montado pela **soma dos componentes ÷ quantidade** (inclui o que ficou pendente, que foi consumido). **Não** recalcula o custo médio do cadastro do montado (N3) |
| `dia`, `hora` | agora | — | data e hora dos movimentos |

## Lotes automáticos na tela (ajuste 3)

- Coluna `cad_lote.AUTOMATICO` char(1) nula (`scripts_banco/script_lote_montagem_automatico.sql`; versão do desktop em
  `scripts_banco/versao_sax/`). Nula = lote da tela.
- A listagem (`GET /lote_montagem`) **oculta os automáticos por padrão**; `automaticos=S` mostra só eles e `T` todos
  (filtro segmentado "Automáticos" na tela, salvo no `sessionStorage` e repassado à exportação). Filtro avançado:
  campo "Gerado automaticamente por rotina"; coluna da grid "Automático (rotina)".
- Pela tela, lote automático só é consultado e impresso: alterar, finalizar, reabrir e excluir respondem **409 com a
  origem** (`automatico`, `origem`); a prévia e a visualização mostram o selo "automático".
- Base **sem** a coluna: a API funciona como antes (sem o filtro) e só recusa abrir lote automático (503).
- Não confundir com o "lote automático do faturamento" do desktop (`ORIGEM = 0`, sem setor), que continua como era.

## lotes_consultas (ajuste 4)

`sugerirFefo(lotes, quantidade, { semVencidos, dataReferencia })` e `saldosNoSetor(produto, setor, t, { semVencidos,
dataReferencia, travar })`: sem as opções, o resultado é o de antes (o vencido vem em primeiro no FEFO).

## Impacto no desktop

- **Mesmas tabelas e movimentos** (`cad_lote`, `pro_lote`, `comp_lote`, `mvto_produtos` P/PU, `mvto_lotes_series`,
  `lotes_series_comp_lote`, `lotes_series_lote`): o desktop lê os lotes do serviço normalmente.
- A coluna `AUTOMATICO` é nula e o desktop a ignora: **ele lista os lotes automáticos e deixa finalizar, reabrir e
  excluir**. Oriente os usuários a **não mexer nos lotes automáticos pelo desktop** (a exclusão do desktop apaga os
  movimentos por `CHAVE_MVTO` e `TIPO LIKE "P%"` sem devolver o saldo pela rotina da web).
- O `ITEM` dos PU gravados pela web passa a ser item × 1000 + seq; o desktop não depende desse número.

## Testes

- `test/estoque/montagem.test.js` (serviço, sem banco), `test/estoque/lote_montagem_automatico.test.js` (tela com lotes
  automáticos) e os de antes (`test/estoque/lote_montagem.test.js`, sem alteração).
- Integração no MySQL (bancos descartáveis): `npm run test:integracao -- test/integracao/montagem` — FEFO sem vencidos,
  pendência, custo, ITEM único, baixa das pendências, estorno do item e o tudo ou nada da tela.

## Limites conhecidos

- O estorno do item mapeia cada PU para o componente pelo `ITEM` (item × 1000 + seq); na baixa de pendência (número
  livre do bloco) usa o primeiro componente do item com o mesmo produto já montado — se o item tiver o mesmo insumo em
  duas linhas da composição, a devolução do `QTDE_MONTADA` pode cair na linha errada (o saldo de estoque fica certo).
- O estorno do produto montado com lote não confere se o lote ainda tem o saldo (como todo estorno da rotina).
- A unidade dos lotes no FEFO é a do movimento (unidade base do componente), como no PPCP.
