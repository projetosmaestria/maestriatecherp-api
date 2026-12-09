# Financeiro > Gestão de Pessoal > Cadastro de Sistema Folha no SAX Web: levantamento e decisões

- Data: 08/12/2026
- Pedido: "crie a tela Cadastro de Sistema Folha no SAXweb de acordo com o desenvolvido para o desktop"
- Fontes: desktop `../newsax` (`FINANCEIRO/SistemaFolha.pas/.dfm`, `CadSistemaFolha.pas`, usos em `CadVencDesc.pas` e
  `PlanilhaVencDesc.pas`), bases locais (leitura; gravação só com registros TESTE criados e apagados pelo teste).
- Situação: sem chamado, migração de tela.

## O que o desktop faz

| Parte | Fonte | Resumo |
|---|---|---|
| Menu | `u_menufinanceiro.pas` (`MenuGestaoPessoalSistemaFolhaClick`) | Financeiro > Gestão de Pessoal > Cadastro de Sistema Folha. Sem conferência de permissão. |
| Consulta | `SistemaFolha.pas` | Grid de `financeiro.sistema_folha` (ID, DESCRICAO) pela descrição; busca por até 10 palavras na descrição ou no código (SQL concatenado); total de registros; Novo, Alterar (duplo clique/Enter), Excluir com confirmação. |
| Cadastro | `CadSistemaFolha.pas` | Só a descrição, obrigatória; INSERT/UPDATE concatenados, sem conferir repetida. |
| Excluir | `SistemaFolha.pas` | `DELETE` direto, sem conferir uso. |
| Uso | `CadVencDesc.pas`, `PlanilhaVencDesc.pas` | Referências dos vencimentos/descontos (`itens_planilhaholerit.SISTEMA_FOLHA_ID`, com o código e a descrição no sistema de fora); o sistema é achado **pela descrição** (`WHERE DESCRICAO = :DESCRICAO`). A importação da planilha de holerites escolhe o layout pela descrição em maiúsculas: `DOMINIO`, `PHOLHA` ou `QUESTOR` (senão "Não encontrado layout para o sistema selecionado"). |
| Permissões | `PERMISSOES.xml` | Nenhuma para esta tela. Holerites: 138 (Cadastro) e 139 (Vencimentos/descontos: .01 Consultar, .02 Novo, .03 Alterar, .04 Excluir, .05 Relatórios). |

## Revisão do banco

- `financeiro.sistema_folha`: PK `ID`, `DESCRICAO varchar(200) NOT NULL DEFAULT '0'`, latin1. Sem índice na descrição
  (tabela de poucas linhas: no máximo 1 por base nas 15 bases locais).
- `financeiro.itens_planilhaholerit.SISTEMA_FOLHA_ID`: sem índice e sem chave estrangeira. Volume pequeno (até 117
  linhas nas bases locais) e a conferência de uso só roda na exclusão: **sem script**.
- Nomes encontrados: PHOLHA (2 bases, com 34 e 117 referências), GERASOFT e "FOLHA 02/2026" (sem layout de importação).

## Defeitos do desktop corrigidos na web

1. Exclusão deixava as referências dos vencimentos/descontos órfãs (somem da importação pelo `inner join`); a web
   recusa (409) e nada é excluído, inclusive em lote.
2. Descrição repetida era aceita; como o desktop acha o sistema pela descrição, duas iguais ligariam os códigos ao
   sistema errado. A web recusa (sem diferenciar maiúsculas).
3. SQL montado por concatenação (aspas na descrição quebravam a gravação); a web usa parâmetros.

## Decisões

- Permissão: o desktop não confere nenhuma. Na web a consulta e a exportação continuam livres, e incluir, alterar e
  excluir usam a 139.02/.03/.04 (Holerites > Vencimentos/descontos), onde os sistemas são usados. Nenhuma permissão nova
  (sem mudar o PERMISSOES.xml do desktop).
- Menu: Financeiro > Cadastros > Sistemas de folha (a web não tem o grupo Gestão de Pessoal).
- Layout de importação mostrado na grid, no filtro avançado e no formulário, com a mesma regra do desktop (UpperCase do
  Delphi só troca a-z: "Domínio" com acento não é reconhecido; no SQL, `BINARY` para a collation não igualar acentos).
  Aviso no formulário quando um sistema com referências muda de layout ao ser renomeado.
- Descrição gravada como digitada (sem forçar maiúsculas), sem espaços sobrando, até 200 caracteres.
- Auditoria (log_alteracao) em incluir, alterar e excluir; o desktop não gravava log nesta tela.

## Testes

- `test/financeiro/sistema_folha.test.js` (18: leitura, layout, repetida, gravação, listagem, filtro avançado,
  exclusão tudo ou nada, banco sem as tabelas, permissões e respostas do controller).
- Banco local: leitura no rstelecom (PHOLHA com 116 vencimentos/descontos); no dp, inclusão, repetida, alteração, recusa
  com uma referência TESTE, exclusão e conferência final sem sobras.
- Navegador (Playwright) com API falsa e dados fictícios: 44 conferências.
