# Financeiro > Gestão de Pessoal > Cadastro Vencimentos/Descontos no SAX Web: levantamento e decisões

- Data: 08/12/2026
- Pedido: "crie a tela Cadastro Vencimentos/Descontos no SAXweb de acordo com o desenvolvido para o desktop"
- Fontes: desktop `../newsax` (`FINANCEIRO/VencDesc.pas/.dfm`, `CadVencDesc.pas/.dfm`, `u_menufinanceiro.pas`,
  usos em `PlanilhaVencDesc.pas`, `u_cadastroHolerite.pas` e `FuncoesFinanceiro.ConsultaVencDesc`), bases locais
  (leitura; gravação só com registros TESTE criados e apagados pelo teste).
- Situação: sem chamado, migração de tela. Depende do cadastro de sistemas de folha (`/sistema_folha`).

## O que o desktop faz

| Parte | Fonte | Resumo |
|---|---|---|
| Menu | `u_menufinanceiro.pas` (`MenuGestaoPessoalCadVencDescClick`) | Financeiro > Gestão de Pessoal > Cadastro Vencimentos/Descontos; confere a **139.01**. |
| Consulta | `VencDesc.pas` | Grid de `financeiro.cad_venc_desc` pela descrição, descontos em vermelho; busca por até 10 palavras na descrição, início do código ou referência; sub-grid com as referências (códigos nos sistemas de folha) do evento selecionado. Novo 139.02, Alterar 139.03, Excluir 139.04, Relatório 139.05 (botão sem relatório). |
| Cadastro | `CadVencDesc.pas` | Descrição (obrigatória, maiúsculas, até 50), Referência (maiúsculas), Vencimento/Desconto; "Relacionar itens da planilha": ID Planilha, Descrição e Sistema externo (os três obrigatórios, sem repetir código + sistema na grade; duplo clique tira). Grava com SQL concatenado, apaga e regrava as referências, sem transação e sem log. |
| Excluir | `VencDesc.pas` | `DELETE` direto, sem conferir uso; log '3' `VENCIMENTO/DESCONTO - Cód.: X / DESCRIÇÃO`. |
| Uso | `PlanilhaVencDesc.pas`, `u_cadastroHolerite.pas` | A importação acha o evento por `itens_planilhaholerit.CODIGO` + sistema e pega o **primeiro**; V vai para VENCIMENTO e D para DESCONTO de `itens_holerite.COD_VENC_DESC`. A busca de eventos do holerite (`ConsultaVencDesc`) não confere permissão. |

## Revisão do banco

- `cad_venc_desc`: CODIGO, DESCRICAO varchar(50), REFERENCIA varchar(10), VENC_DESC enum V/D, SINCRONIZADO,
  ITENS_PLANILHAHOLERI_ID (sem uso, todo nulo). Índices em DESCRICAO e REFERENCIA.
- `itens_planilhaholerit`: ID, VENC_DESC_ID (índice), CODIGO varchar(10), DESCRICAO varchar(200), SISTEMA_FOLHA_ID.
  Falta em algumas bases: a API trata como opcional (sem códigos e contagens zeradas).
- `itens_holerite.COD_VENC_DESC` tem índice: a contagem de holerites por evento é rápida (rstelecom: 12.545 itens).
- Dados (rstelecom): 118 eventos (58 descontos), 14 com código ligado a outro evento no mesmo sistema (ex.: 2107 em
  51 e 83), uma descrição repetida (68 e 114), 2 sem código. **Sem script.**

## Defeitos do desktop corrigidos na web

1. Exclusão de evento usado em holerites deixava os itens dos holerites órfãos: a web recusa (409), tudo ou nada, e
   apaga junto os códigos nos sistemas.
2. Código já ligado a outro evento no mesmo sistema era aceito (a importação manda o valor para o primeiro que achar):
   a web recusa os códigos **novos** nessa situação; os conflitos que já existem continuam e aparecem com alerta, na
   coluna "Código repetido" e no filtro pronto.
3. Descrição repetida era aceita: a web recusa ao incluir ou ao mudar a descrição (sem diferenciar maiúsculas).
4. Cabeçalho e códigos gravados fora de transação e com SQL concatenado: a web grava tudo numa transação, com parâmetros.
5. Sistema de folha conferido no banco; o desktop gravava o ID que estivesse na grade.

## Decisões

- Permissões do item 139 como no desktop: tela 139.01, Novo .02, Alterar .03, Excluir .04, exportação .05. A consulta
  da API (`GET /vencimento_desconto`) fica livre, como a busca do holerite no desktop. Nenhuma permissão nova.
- Menu: Financeiro > Cadastros > Vencimentos/descontos, depois de Sistemas de folha.
- Textos em maiúsculas (CharCase do desktop). Descrição do código no sistema limitada a 50, como o campo do desktop.
- A sub-grid de referências virou a coluna "Códigos nos sistemas de folha" na grid; o vermelho dos descontos virou
  selo de tipo (e a descrição continua vermelha). Segmento Todos/Vencimentos/Descontos e resumo por tipo.
- Trocar o tipo de um evento usado em holerites é permitido (como no desktop), com aviso na tela e na resposta da API.
- Auditoria (log_alteracao) em incluir, alterar e excluir; na exclusão, também o log '3' do desktop.

## Testes

- `test/financeiro/vencimento_desconto.test.js` (21: regras, busca, listagem com códigos e conflitos, filtro por
  sistema, gravação em transação, repetidas, conflito novo x antigo, sistema inexistente, banco sem tabelas, aviso de
  tipo, exclusão tudo ou nada, permissões, auditoria e log do desktop).
- Banco local: leitura no rstelecom (contagens, busca, conflitos, filtros, ordenação, exportação); no dp, sistema e
  eventos TESTE, repetida, conflito, troca de tipo, sistema em uso, exclusão e conferência final sem sobras.
- Navegador (Playwright) com API falsa e dados fictícios: 44 conferências, inclusive celular.
