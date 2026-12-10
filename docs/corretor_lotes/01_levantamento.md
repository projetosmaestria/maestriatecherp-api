# Corretor de lotes/séries no SAX Web — levantamento e decisões

Data: 10/12/2026. Pedido: "migre o corretor de lotes/séries". Decisões aprovadas em 10/12/2026 ("todas ok com 3a e 8a"), sem chamado (Melhoria interna).

Fontes:
- Desktop: `../newsax/Forms And Units/_Shared/forms_cadastro/u_cadastroCorretorLotesSeries.pas` (ramo develop, latin1, 1.054 linhas). As linhas citadas são do arquivo original.
- Banco: só consultas de leitura na base de testes; nenhum dado de cliente foi copiado. Tela irmã: Corretor de estoque (379), já no SAX Web (`docs/corretor_estoque`).

---

## 1. O que o desktop faz

O form tem duas abas, ambas para um produto que controla lote/série:

1. **Gerar movimentos de lote/série** (`btnFiltrarMvtoClick`, l. 352; `btnAddGerarClick`, l. 252; `btnGerarMvtoLotesSeriesClick`, l. 398; `VerificarMvtoLotesSeries`, l. 956; `TotalizarGerarMvto`, l. 942): lista os movimentos do produto (período, entrada/saída) que ficaram sem lote e grava em `mvto_lotes_series` os lotes escolhidos, com a soma igual à quantidade do movimento. Série vale 1 (`edtNumeroSerieKeyPress`, l. 812).
2. **Saldo por setor** (`btnFiltrarEntClick`, l. 322; `CruzamentoEntradasSaidas`, l. 521; `CruzamentoLotesSeriesSetor`, l. 722; `btnGerarSetorClick`, l. 453): cruza entradas e saídas de cada lote e regrava `lote_serie_setor` do setor com o saldo apurado.
- Parâmetro lido: `ZCAD_PARACONTR_LOTE_SERIE` (l. 641, 649, 669, 681, 758) — L lote, S série, A ambos.
- Permissão: a do Corretor de estoque (379); não há código próprio.
- No SAX Web, a gravação passa pela rotina única de estoque, numa transação, com log de estoque e auditoria; ligar o lote ao movimento também ajusta o saldo do lote no setor (decisão 8).

## 2. Decisões aprovadas

| # | Decisão |
|---|---|
| 1 | Tela própria em Compra e Estoque > Estoque > Corretor de lotes/séries (`purchase/lot_corrector`). |
| 2 | Permissões existentes: 379.01 abre, 379.02 grava, 379.03 exporta. Nenhum código novo. |
| 3 | **(a)** Saldo de cada lote por setor recalculado pelos movimentos de lote (todos os tipos). Só os lotes com movimento são corrigidos; os sem movimento ficam como estão e aparecem sinalizados. |
| 4 | Prévia antes de gravar, com seleção por caixa de marcação. |
| 5 | Filtros: produto obrigatório; empresa e setor opcionais; só empresas liberadas ao usuário. |
| 6 | Não força saldo do produto = soma dos lotes; a tela avisa a diferença que sobra. |
| 7 | "Movimentos sem lote": liga lotes já cadastrados, com a soma igual à quantidade do movimento; série vale 1. |
| 8 | **(a)** Ligar o lote ajusta também o saldo do lote no setor. |
| 9 | Série já usada é recusada; lote pode repetir. |
| 10 | Gravação só pela rotina única de estoque (`services/estoque/movimento.js` + `lotes.js`), com log de estoque (`DEFINIR_SALDO`, documento `CORRETOR_LOTES`). |
| 11 | Auditoria (`log_alteracao` + log do desktop) e histórico na tela; registro em Parâmetros > Log de usuário. |
| 12 | Exportação XLSX/CSV/PDF da prévia; dispensados filtro avançado, colunas escolhidas e prévia lateral (tela de correção, não cadastro). |
| 13 | Limite de 5.000 linhas por consulta; gravação imediata (sem segundo plano). |
| 14 | Entrega completa: testes, rota em `tests/telas`, dados do demo, post `saxweb-corretor-de-lotes-series`, novidade, artefato (compras/d098) e PRs. |

## 3. Implementação

- API: `services/estoque/corretor_lotes.js` (apuração, só leitura), `corrigirSaldosLotes` e `vincularLotesMovimento` em `services/estoque/movimento.js`, `controllers/compra/corretor_lotes.js` e rotas `/corretor_lotes` (`opcoes`, `saldos` GET/POST, `movimentos`, `movimentos/:codigo`). Testes em `test/estoque/corretor_lotes.test.js`. Demo em `demo/dados/corretor_lotes.js`.
- SAX Web: `Purchase/Lot_corrector.php`, `purchase/lot_corrector/index.php` e `index.js`; opção `somenteCadastrados` no modal de lotes (`helpers/buscas/lote_serie.js`).
- O filtro de período vale só para "Movimentos sem lote": o saldo do lote é acumulado e sempre considera todos os movimentos.
- Sem mudança de estrutura de banco.
