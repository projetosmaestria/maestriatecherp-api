# Alteração dinâmica dos pagamentos — decisões de 05/12/2026

Levantamento: `levantamento.md` (desktop `FINANCEIRO/AlteraTipoRecPag.pas`, Tag 1, permissão 152.01). Espelha a alteração
dinâmica dos recebimentos (`docs/contas_receber_alteracao_dinamica/`), com as diferenças abaixo.

1. **Alçada de aprovação (aprovada):** título na alçada (`aprovacao_titulo` em A, P, R ou AP) pode trocar plano
   financeiro, centro de custo e projeto; a prévia avisa, título a título e no resumo, que **a aprovação será reaberta**
   (quem reabre é o gatilho `alcada_ct_pagar_bu`, `scripts_banco/script_ct_pagar_gatilhos.sql`). Tipo de pagamento e
   vencimento não reabrem a alçada e não geram aviso.
2. **Remessa de pagamento (aprovada):** título em `pagamento_titulo` com situação ativa (**RE** em remessa ou **AG**
   agendado no banco — as mesmas que o gatilho e a exclusão tratam) não muda o **tipo de pagamento** nem o **vencimento**
   (selo "Em remessa" e motivo na prévia, para cancelar o envio em Financeiro > Pagamentos por remessa). Plano, centro e
   projeto mudam.
3. **Comprador fora:** o desktop não troca o comprador nesta rotina e a web também não (nem vendedor, que só existe no
   receber).
4. **Defeito do filtro de projeto do desktop:** só registrado (ver `levantamento.md`, D2); nada muda no desktop.

Demais regras (as mesmas dos recebimentos):

- Ação "Alterar (n)" na listagem de Pagamentos (marcados ou todos os filtrados, mesmos filtros e filtro avançado) e item
  "Alteração dinâmica" no menu Financeiro > Pagamentos que abre a listagem com o painel.
- Permissão **152.01** do desktop (Aba Financeiro > Pagamentos > 152 - Alterar tipos de pagamento), mais a **115.01**
  (consultar) e a visibilidade da listagem: empresas liberadas, lista de fornecedores do colaborador e aprovação (sem a
  115.23 só os aprovados ou os da cadeia do aprovador). Título que o usuário não vê: 404. Supervisor e acesso restrito
  passam. Nenhum código novo e nenhum script de banco.
- Título gerado por faturamento (`CHAVE_MVTO > 0`): vencimento com **143.03**, plano com **143.04**, tipo com **143.05**
  (Aba Financeiro > Pagamentos > Lançamentos/baixas > 143 - Provenientes de faturamento); sem elas o campo fica e a
  prévia mostra a permissão com o caminho.
- Campos: tipo de pagamento (`TIPO_PAGAMENTO`, `tip_rece` ativo), plano financeiro (`CENTRO_CUSTO`, operacional e ativo),
  centro de custo (`DEPART`, "limpar" grava 0, barrado na empresa com Centro de custo obrigatório), projeto/atividade
  (`ID_PROJETO`/`ID_ATIVIDADE`, "limpar" grava `NULL`, só com o módulo Projeto) e vencimento (dias ±3.650, meses ±120 ou
  data fixa; sem vencimento é ignorado; antes do lançamento não muda; antes de hoje só avisa).
- Só títulos em aberto: pagos (inclusive em parte) e agrupados em outro título ficam ignorados com o motivo.
- Com rateio (`ct_rateio.PAGAR_ID`): plano, centro de custo e projeto não mudam (ajuste pelo Ratear).
- Teto de gastos (`ATIVAR_TETO_GASTOS`): conferido quando mudam plano, centro ou projeto, com as dimensões novas e sem
  os próprios títulos no consumido; passar do teto exige a 115.22 (403 como na edição).
- Prévia obrigatória "de → para", gravação numa transação única (tudo ou nada), até 500 títulos, situação relida com
  `FOR UPDATE` (409 se mudou), recusa de gatilho do banco vira 409 com a mensagem; `UPDATE` só das colunas alteradas
  (acréscimo, comprador, aprovação e baixa intactos).
- Auditoria campo a campo por título (`ct_pagar`, rótulos da tela, histórico do título e Parâmetros > Log de usuário) e
  uma linha no log do desktop: `CONTAS A PAGAR ALTERAÇÃO DINÂMICA (SAX WEB) - ... - CODIGOS=...`.
- Nenhum parâmetro novo no catálogo (o desktop não lê parâmetros nesta rotina; o Centro de custo obrigatório e o teto
  de gastos já estão catalogados).
