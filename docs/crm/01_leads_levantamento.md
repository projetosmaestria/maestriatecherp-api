# CRM: Leads (etapa 4) — levantamento e decisões

- Data: 12/12/2026. Pedido: "pode seguir com a etapa 4" (migração dos Leads do CRM para o SAX Web; sem chamado: melhoria interna).
- Fontes: desktop `../newsax` (ramo develop), API e front do SAX Web, bases de teste do servidor 241 (só leitura, só contagens).
- Decisões aprovadas em 12/12/2026 (respostas: 3b, 10a, 11a, 12 campos no lead, 15 sem script, 22a; demais como propostas).

## Desktop (resumo)

- Tela única `Forms And Units/CRM/View/untLeads.pas` (consulta, filtro, cadastro e importação no mesmo `TNotebook`), gravação em
  `CRM/Model/claLeads.pas` (INSERT :275-381, UPDATE :917-1015), Detalhes em `CRM/u_dashboardcrmlead.pas`, funil em
  `CRM/u_dashboardcrmleadpipeline.pas`, relatório `CRM/forms_relatorio/u_relLeadsCRM.pas`, histórico (443)
  `_Shared/forms_consulta/u_consultaauditoriaclienteLead.pas`.
- Tabelas (banco principal): `crm_lead` (endereço no próprio lead; `LIG_ID_LEAD` = indicado por), `crm_lead_contato`,
  `crm_lead_eventos` (histórico de eventos), `crm_lead_auditoria` (notas e histórico automático), `crm_lead_pedagogico` (fora),
  `crm_parametros`, `crm_parametros_evento`; conversão grava `publico.cad_clie.LIG_ID_LEAD`. O lead não tem filial.
- Permissões (PERMISSOES.xml): 191.01 Visualizar, .02 Inserir, .03 Alterar, .04 Excluir, .05/.06 chamadas/compromissos (sem uso
  aqui), .07 Converter, .08 Detalhes (sem uso), .09 Lote de ligações (sem uso), .10 Importar, .11 Ver leads de outros, .12 Ver
  vencidos, .13 Atribuir vendedores, .14 Importar por arquivo, .15 Limpar histórico, .16 Data de retorno; 443.01 Histórico de leads.
- Defeitos a não copiar: alterar lead convertido grava SITUACAO 'False' (1.671 leads com cliente e flag falsa); contato/evento
  removido não é apagado; atribuir operador/captador grava vencimento = hoje; encerramento grava código de status de oportunidade
  em STATUS_LEAD; duplicidade só com nome+e-mail+CPF+telefone iguais e SQL concatenado; nota, situação, indicações e relatório sem
  permissão; botão Oportunidade dos Detalhes pode criar segundo cliente; sem transação; filtro "OU" não filtra; supervisor não troca
  fase nos Detalhes.
- Banco (241): 152 mil leads (uso atual só zangraf_xkey); sem índice em `crm_lead_auditoria.LIG_ID_LEAD` (400 mil linhas numa base)
  e `cad_clie.LIG_ID_LEAD`; órfãos: 216 notas, 131 duplicidades, 12 clientes, 12 tarefas; 2.504 fase/situação gravadas como 0;
  datas 1899-12-30/0000-00-00 (nascimento, vencimento, cadastro); 3 mil repetidos por e-mail e 16 mil por telefone (sem unicidade
  possível).

## Decisões aprovadas (12/12/2026)

1. Etapas: 4a (tela, cadastro, prévia, fase, notas, atribuições, retorno, tarefas, conversão, exclusão), 4b (importação,
   duplicidade, indicações), 4c (funil de leads, relatório, histórico 443). Ramo `tarefa/crm-leads` saído de `tarefa/crm-oportunidades`.
2. Listagem no padrão (`crm/leads`), paginada no servidor, com prévia, Mais ações, colunas, filtro avançado e exportação; filtros de
   busca (nome, código, telefone, e-mail), evento, mídia, estratégia, fase, situação, probabilidade, vendedor/operador/captador
   (todos/qualquer um), períodos (cadastro, vencimento, atribuição, retorno), convertido, vencidos, sem tarefas; selo de possível duplicado.
3. Sem 191.11: vê os leads em que é vendedor, operador, captador **ou quem cadastrou** (opção b), em toda parte (listagem, prévia,
   funil, relatório, histórico, exportação, busca).
4. Sem 191.12: esconde vencidos em toda parte; lead sem vencimento ou com data inválida conta como não vencido.
5. Visibilidade pela empresa da estratégia; lead sem estratégia visível a todos (sujeito ao item 3).
6. Cadastro em página única: nome, evento, estratégia e fase (da estratégia, 422) e vencimento obrigatórios; tipo de pessoa,
   CPF/CNPJ com máscara e validação, e-mail, nascimento, situação (Status "situação do lead"), probabilidade (Fria/Média/Quente),
   vendedor, operador, captador, indicado por (busca de lead), observação, contatos, endereço pelo CEP (só preenche vazios; cidade/UF
   em texto), eventos adicionais. Sem forçar maiúsculas. Escolaridade, pai e mãe ficam com o pedagógico.
7. Parâmetro novo da empresa "Dias até o vencimento do lead" (padrão 30); atribuições não mudam o vencimento, salvo se informado.
8. Troca de fase num serviço único (191.03 + vendedor/operador do lead, ou lead sem os dois, ou supervisor); respeita "definir fase
   manualmente"; bloqueada para convertido; fase que encerra grava término e a situação do parâmetro novo "Situação do lead ao
   encerrar a estratégia" (coluna nova em `crm_parametros`).
9. Notas e histórico em `crm_lead_auditoria` (o desktop vê o mesmo): Nova nota (situação, texto, contato telefônico) com 191.03;
   troca de fase, situação, atribuição e retorno gravam linha automática; auditoria e Log de usuário.
10. Atribuir vendedor e atribuir operador/captador nos selecionados, os dois com 191.13 (opção a); estratégia/fase/probabilidade
    "manter" salvo escolha; fase sugerida = `fase_vendedor`; situação = `SITUACAO_PADRAO_VENDEDOR`.
11. "Limpar histórico" (191.15) não vem para a web (opção a).
12. Retorno agendado (191.16) nos campos do lead (responsável, data/hora, concluído), coluna e filtro "Próximo retorno", prévia
    destaca hoje/atrasados; aviso no sino fica para depois.
13. Tarefas sobre `projeto_tarefa` (CRM_TIPO 'L'); tarefas antigas do desktop só consulta e bloqueiam a exclusão (409).
14. Conversão (191.07) "Converter em cliente e oportunidade": procura cliente pelo CPF/CNPJ (dígitos), e-mail ou telefone; usar
    existente ou cadastrar novo (cadastro de clientes pré-preenchido, regras dele); ao gravar, liga o cliente ao lead e marca
    convertido com data; oportunidade pré-preenchida (cliente, evento, estratégia, vendedor como responsável), coluna nova
    `crm_oportunidade.LEAD_ORIGEM_ID` com link nos dois sentidos; tarefas abertas passam para a oportunidade.
15. Convertido = SITUACAO 'True' **ou** cliente ligado ao lead (sem script de correção).
16. Exclusão (191.04) tudo ou nada: 409 com cliente, oportunidade, orçamento, agenda, chamada, SMS, tarefa antiga ou leads indicados;
    contatos, eventos, notas e pedagógico saem junto na transação; tarefas novas com confirmação da quantidade.
17. Duplicidade no cadastro manual: aviso (não bloqueia) por e-mail, CPF/CNPJ ou telefone; confirmado, marca `LEAD_DUPLICIDADE_ORIGEM_ID`.
18. Prévia: selos, régua de fases clicável, contatos com ações, evento/mídia, responsáveis, retorno, próximas tarefas, últimas notas.
19. Mais ações: nova nota, mudar fase, atribuir vendedor, atribuir operador/captador, agendar retorno, nova tarefa, converter,
    indicações (4b), ver cliente, oportunidades do lead, leads parecidos, clientes com mesmo telefone/e-mail.
20. Permissões existentes + nova 191.17 Relatórios (exportação e relatório), com script e linha no PERMISSOES.xml.
21. Parâmetros: os do CRM deixam de ser "só desktop"; novos "Dias até o vencimento do lead" e "Situação do lead ao encerrar a
    estratégia"; na 4b o DDD padrão da importação.
22. Script de banco: índices (notas por lead, `cad_clie.LIG_ID_LEAD`, lead: colaborador, cadastro, vencimento, e-mail,
    duplicidade, retorno; `crm_tarefa(RELATIVO, LIG_ID_RELATIVO)`); órfãos e zeros viram NULL (nada excluído); unicidade em
    `crm_parametros(EMPRESA_ID)` e `crm_parametros_evento(LIG_ID_EVENTO)`; colunas novas; datas inválidas tratadas na API;
    contatos repetidos no mesmo lead ficam como estão (opção a).
23. 4b: importação XLSX/CSV com prévia, duplicidade por e-mail, CPF/CNPJ ou telefone (ignorar, acrescentar evento, criar marcado),
    padrões por evento no cadastro de Eventos, DDD padrão, segundo plano acima de 1.000 linhas; indicações (191.02).
24. 4c: funil de leads (191.01), relatório PDF (191.17), Histórico de leads (443) no padrão.
25. Cada parte com testes, demo, wiki, novidade, artefato (d011, d024, d025) e saxweb-ia.

## Etapa 4c — funil e relatório (13/12/2026)

- **Funil de leads** (`u_dashboardcrmleadpipeline.pas`, 191.01): `GET /crm_lead/funil` (`controllers/crm/lead_funil.js`) e a tela
  `crm/leads/funil`. Uma coluna por fase da estratégia, com a quantidade e até 30 cartões (quentes primeiro, depois pelo
  nome); coluna "Fora das fases" para lead numa fase que não é da estratégia. Filtros iguais aos da listagem (a fase vira a
  coluna) e valem também nas quantidades — no desktop a contagem por fase ignorava a visibilidade. Arrastar o cartão usa o
  `PUT /crm_lead/:id/fase` (191.03; lead convertido não arrasta). Atualização automática a cada 2 minutos (timer do desktop).
- **Relatório de leads** (`u_relLeadsCRM.pas`, 191.17 — o desktop gerava sem permissão): `GET /crm_lead/relatorio` com os filtros
  e a ordem da listagem, até 3.000 leads (422 acima), e os blocos `notas`, `historico`, `tarefas` (do CRM e as antigas do
  desktop) e `indicacoes`. O PDF (`Leads::relatorio`) é detalhado ou simples e agrupa por situação, evento, estratégia,
  vendedor, operador ou captador. Ficam fora: compromissos (não migrados) e os períodos de histórico e de nascimento (a
  listagem filtra por cadastro, vencimento, atribuição e retorno, e o filtro avançado cobre o resto).
- **Histórico de leads (443)**: listagem no padrão em `crm/leads_historico` (`controllers/crm/lead_historico.js`).
