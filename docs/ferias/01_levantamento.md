# Financeiro > Pagamentos > Férias > Controle de férias no SAX Web: levantamento e decisões

- Data: 07/12/2026
- Pedido: "crie a tela Controle de Férias no SAXweb de acordo com o desenvolvido para o desktop"
- Fontes: desktop `../newsax` (ramo develop), base local (dp, só leitura; testes de gravação dentro de transação
  desfeita no fim).
- Situação: sem chamado, migração de tela.

## O que o desktop faz

| Parte | Fonte | Resumo |
|---|---|---|
| Consulta | `FINANCEIRO/forms_consulta/u_consultaFerias.pas` | Grid de `financeiro.folha_ferias` com o colaborador (`publico.cad_vend`) e o departamento (`principal.departamento`). Filtros: nome, situação (Aberto, Parcial, Total), "Vencidos", fim do período aquisitivo até (padrão: hoje), departamento. Período vencido em vermelho; situação com cor. Botões Novo, Alterar, Excluir, Relatório (`relatorioFolhaFerias.fr3`); menu "Aviso de férias" (`relatorioAvisoFerias.fr3`). |
| Cadastro | `FINANCEIRO/forms_cadastro/u_cadastroFerias.pas` | Colaborador (ativos), período aquisitivo (fim = início + 12 meses − 1 dia), gozo e abono pecuniário. Gozo não pode começar de quinta a domingo; gozo + abono até 30 dias. Ao completar o período, oferece cadastrar o próximo (limite = início + 23 meses). Atualiza `cad_vend.ULT_FERIAS_INICIO/FIM`. Logs '1' (inclusão), '2' (alteração), '3' (exclusão). |
| Entidade | `FINANCEIRO/entidade/uFolhaFerias.pas` | SQL montado por concatenação; situação T/P/A/N por lançamento. |
| Alerta | `FINANCEIRO/forms_consulta/u_avisoVencimentoFerias.pas` | No login, com `ATIVAR_ALERTA_FERIAS`, lista os períodos que vencem em `PRAZO_DIAS_AVISO_FERIAS` dias, repetindo a cada `FERIAS_AVISAR_CADAXDIAS` dias (`ULT_AVISO_FERIAS`). |
| Permissões | `PERMISSOES.xml` | Aba Financeiro > Pagamentos > Férias > 204 - Cadastro: .01 Consultar, .02 Novo, .03 Alterar, .04 Excluir, .05 Relatórios. Salário só com 1011.01 (Dados de RH do colaborador). |

## Revisão do banco

- `financeiro.folha_ferias`: PK `ID`; **sem índice em `ID_COLABORADOR`** (as consultas por colaborador varrem a tabela;
  volume pequeno nas bases vistas, então não foi criado índice nesta entrega).
- `DATA_LIMITE` gravada como `0000-00-00` pelo cadastro do desktop (defeito 1 abaixo): a API recalcula a data limite ao
  gravar e a listagem usa a gravada (lançamentos antigos ficam corretos quando forem alterados no SAX Web).

## Defeitos do desktop corrigidos na web

1. O cadastro gravava `DATA_LIMITE` zerada; a web grava início + 23 meses.
2. Dias contados com `DaysBetween` (sem o primeiro dia); a web conta o primeiro e o último dia.
3. O limite do próximo período usava o início antigo; a web usa o início do próximo período.
4. Só recusava gozo repetido com as mesmas datas; a web recusa (409) gozo ou período aquisitivo que se sobrepõe a
   outro lançamento do colaborador.
5. `ULT_FERIAS` só era atualizado na inclusão; a web atualiza também na alteração (quando o gozo é o mais recente).
6. SQL por concatenação; a web usa parâmetros.

## Decisões

- Situação calculada por **período aquisitivo** (soma de todos os lançamentos dele) e recalculada em todos ao gravar
  ou excluir (inclusive no período antigo, quando a alteração muda o período).
- "Vencido" não conta períodos Total (o desktop contava). Novo filtro "A vencer" (prazo do parâmetro
  `PRAZO_DIAS_AVISO_FERIAS`; 30 dias se zerado).
- Filtro de colaboradores: ativos (padrão) ou todos. Filtro "Aquisição terminada de/até" começa vazio (o desktop
  começava com "até hoje").
- Aviso de férias por lançamento, em PDF com duas vias (empresa e colaborador); cabeçalho com a empresa do login.
- Exportação (CSV, Excel, PDF) com as colunas escolhidas = o relatório do desktop.
- Exclusão em lote, tudo ou nada.
- O alerta do login continua só no desktop; os três parâmetros foram para o catálogo de parâmetros da API (assunto
  "Financeiro: controle de férias").

## Testes

- `test/financeiro/ferias.test.js` (regras, validação, conflitos, situação, gravação e exclusão com banco falso).
- Banco local (dp), em transação desfeita: inclusão Total com próximo período, 409 de conflito, alteração para
  Parcial, exclusão; nada ficou gravado.
- Navegador (Playwright) com API falsa e dados fictícios: listagem, filtros, prévia, menu, exclusão, cadastro,
  validações, 409, alteração, aviso PDF, exportação e celular.
