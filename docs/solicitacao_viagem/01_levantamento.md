# Financeiro > Pagamentos > Solicitação de viagem no SAX Web: levantamento e decisões

- Data: 08/12/2026
- Pedido: "crie a tela Solicitação de Viagem no SAXweb de acordo com o desenvolvido para o desktop"
- Fontes: desktop `../newsax` (ramo develop), base local (dp, só leitura; testes de gravação dentro de transação
  desfeita no fim).
- Situação: sem chamado, migração de tela.

## O que o desktop faz

| Parte | Fonte | Resumo |
|---|---|---|
| Menu | `u_menufinanceiro.pas` (`MenuSolicitacaoDeViagemClick`) | Financeiro > Pagamentos > Solicitação de Viagem. |
| Consulta | `_Shared/SolicitacaoViagem.pas/.dfm` | Grid de `financeiro.cad_solicitacao_viagem` com empresa e solicitante. Caixas Aguardando (padrão), Aprovada e Rejeitada, uma de cada vez; busca por código, empresa, nome do solicitante e destino. Colunas: Código, Data da solicit., Empresa, Solicitante, Destino, Data Saída, Data Retorno, Adiantamento, Veículo, Status e Contas a Pagar; abas Observações e Motivo Rejeição; linha colorida pela situação. Botões Novo, Alterar, Aprovar, Rejeitar, Estornar e Relatório (sem ação); Excluir escondido. |
| Cadastro | `_Shared/CadSolicitacaoViagem.pas/.dfm` | Empresa, solicitante (o usuário, salvo com 201.02), saída e retorno (data e hora HH:MM), destino, "Solicita adiantamento", "Solicita veículo" (veículo com 201.01 + 201.03), centro de custo (`LIG_ID_CENTROCUSTO`) e plano financeiro (gravado em `CENTRO_CUSTO`), observação e a grade de despesas (despesa de `despesas_viagem`, quantidade, valor unitário — editável só com 201.01 — e total). `VALOR_ADIANTAMENTO` = soma das despesas. Tipo de recebimento e conta só na aprovação. |
| Aprovar | `SolicitacaoViagem.pas` | Só "Aguardando" (201.01). Com adiantamento: exige tipo e conta; acha o fornecedor pelo CPF do colaborador ou cria um (exige CPF, nome, apelido, CEP, cidade, país, IBGE, telefone e UF, senão "revise o cadastro do Solicitante"); cria o `ct_pagar` (documento `Desp.Viagem: N`, histórico `Adiantamento de Viagem N.º X - Destino : Y`, lançamento e vencimento hoje), lança o débito conciliado na conta (`Lanca_Conta`) e grava `contas_mvtos`; marca APROVADA com `CONTAS_PAGAR_ID`. Sem adiantamento: só a situação. |
| Rejeitar | `MotivoRejeicaoSolicitacaoViagem.pas` | Só "Aguardando" (201.01); motivo obrigatório; grava `MOTIVO_REJEICAO`, data e quem alterou. |
| Estornar | `SolicitacaoViagem.pas` | Só de Rejeitada para Aguardando (201.01); apaga o motivo. |
| Logs | | '5' na aprovação, rejeição e estorno; '2' ao gravar; '1' ao criar o fornecedor. |
| Permissões | `PERMISSOES.xml` | Aba Financeiro > Pagamentos > 201 - Solicitação de Viagem: .01 Aprova, .02 Solicita para outros, .03 Específica Veículo, .04 Solicita Viagem. O código também confere 201.05 (Relatórios), que não está no XML. |

## Revisão do banco

- `financeiro.cad_solicitacao_viagem`: PK `ID`, sem outros índices. `STATUS` enum (AGUARDANDO, APROVADA, REJEITADA);
  datas `date`, horas `varchar(5)`; `CENTRO_CUSTO` guarda o **plano financeiro** e `LIG_ID_CENTROCUSTO` o centro de
  custo (nomes herdados do desktop, mantidos).
- `financeiro.item_solicitacao_viagem`: índice só em `DESPESAS_VIAGEM_ID` (script de 09/11/2026); **sem índice em
  `SOLICITACAO_VIAGEM_ID`**, a coluna pela qual as despesas são lidas, regravadas e excluídas →
  `scripts_banco/script_solicitacao_viagem_indices.sql` (também `cad_solicitacao_viagem(VENDEDOR_ID)`, para "minhas
  solicitações"). Sem chave estrangeira (o desktop grava 0 para "sem vínculo").
- Base local: nenhuma solicitação nem despesa de viagem cadastrada (tela pouco usada até aqui).

## Defeitos do desktop corrigidos na web

1. O título do adiantamento ficava **em aberto**, embora o débito já saísse da conta (conciliado); a web gera o título
   já pago, pelo serviço único de baixa (`baixa.gerarPagamentoBaixado`, com o `COD_BAIXA` reservado na trava).
2. Gravação sem transação (o cabeçalho e o "apaga e regrava" das despesas podiam ficar pela metade); a web grava tudo
   numa transação, com a solicitação travada.
3. Sem nenhuma caixa de situação marcada, o SQL ficava com `And` sem `Where`; SQL montado por concatenação; junções de
   quem cadastrou/alterou feitas por `VENDEDOR_ID`. A web usa parâmetros e as colunas certas.
4. "Novo" exigia 201.01 **e** 201.04; a web exige só a 201.04 (Solicita Viagem).
5. O grupo do veículo era habilitado pela caixa "Solicita adiantamento"; a web usa "Solicita veículo".
6. O valor unitário só era travado na tela; sem 201.01 a API usa o valor do cadastro da despesa (ou o que já estava na
   solicitação).
7. Qualquer usuário via todas as solicitações; a web mostra as próprias (solicitante ou quem cadastrou) e todas só com
   201.01 ou 201.02, sempre nas empresas liberadas.

## Decisões

- Fornecedor do adiantamento: primeiro o ligado ao colaborador (`cad_vend.FORNECEDOR_COPIA_ID`), depois o de mesmo
  CPF/CNPJ (e liga ao colaborador); sem nenhum, cria com os dados do colaborador como a cópia do cadastro de
  colaboradores. Exige nome, CPF, CEP, cidade e UF (o desktop pedia também apelido, país, IBGE e telefone).
- Conta do adiantamento: liberada para o usuário (empresa e conta), ativa e não caixa; plano operacional e ativo;
  tipo de pagamento ativo. Plano e centro sugeridos da solicitação.
- Uma solicitação aprovada não volta (como o desktop). Exclusão (nova) só de aguardando ou rejeitada, sem pagamento,
  em lote, tudo ou nada, com a 201.04.
- Escolher o veículo exige 201.03 (o desktop exigia 201.01 + 201.03); sem ela o veículo é ignorado.
- Filtros: situações (várias juntas), empresa, período de saída, adiantamento, veículo, "minhas", texto e filtro
  avançado; resumo por situação e valor. Exportação (CSV, Excel, PDF) no lugar do relatório sem ação.
- A 201.05 (Relatórios) não foi criada: a exportação respeita o que o usuário já vê.

## Testes

- `test/financeiro/solicitacao_viagem.test.js` (regras, permissões finas, gravação, aprovação com os três caminhos do
  fornecedor, rejeição, estorno, exclusão e filtros, com banco falso).
- Banco local (dp), em transação desfeita: inclusão (R$ 436,50), alteração (R$ 150,00 e despesas regravadas),
  rejeição, estorno, aprovação com adiantamento (fornecedor criado, `ct_pagar` já pago e débito na conta) e recusa da
  exclusão da aprovada; contagens de solicitações, títulos e fornecedores iguais depois do rollback.
- Navegador (Playwright) com API falsa e dados fictícios.
