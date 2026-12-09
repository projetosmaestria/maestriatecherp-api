# Gestão de projetos — decisões aprovadas e etapa 1 (tarefas)

Data: 08/12/2026. Levantamento e proposta em [gestao_projetos_levantamento.md](gestao_projetos_levantamento.md).
Sem chamado (melhoria interna). **As 21 recomendações do levantamento foram aprovadas como estão**; o trabalho segue em
7 etapas, uma por entrega.

## Decisões aprovadas (resumo)

| # | Decisão |
|---|---|
| 1 | Tarefa é **tabela nova** (`publico.projeto_tarefa`); a atividade (`projeto_atividades`) continua sendo a fase/pacote financeiro |
| 2 | `crm_tarefa` do desktop não é reaproveitada (só referência de regras) |
| 3 | O nome continua **"Atividades"**; as tarefas ficam dentro delas (a atividade é opcional na tarefa) |
| 4 | Horas apontadas na tarefa ou direto na atividade (etapa 3) |
| 5 | Situações **fixas**: A a fazer, E em andamento, I impedida, R em revisão, C concluída, X cancelada |
| 6 | Quem vê: quem tem 1045.07 (ou supervisor / acesso restrito) vê todos os projetos; os demais, só os projetos de que participam (responsável do projeto, interessado do projeto, ou responsável, auxiliar, interessado ou criador de alguma tarefa). Fora disso a tarefa responde 404 |
| 7 | % concluído calculado das subtarefas (média ponderada pelas horas previstas); manual só em tarefa sem subtarefas |
| 8 | Auxiliar muda a situação, menos concluir e cancelar (responsável, criador e responsável do projeto) |
| 9 | Arquivos em disco no servidor da API, download autenticado, até 20 MB, miniatura das imagens (etapa 2) |
| 10 | Comentário: o autor edita/apaga por 24 h; depois só o responsável do projeto ou o supervisor apaga; sempre "editado" (etapa 2) |
| 11 | Aprovação de horas por parâmetro, sem aprovação por padrão (etapa 3) |
| 12 | Esforço/custo real calculado dos apontamentos, sem gravar em `ESFOR_REAL`/`ESFORCO_REAL` (etapa 3) |
| 13 | Custo/hora com vigência; sem "Ver custo" só aparecem horas (etapa 3) |
| 14 | Capacidade: jornada por colaborador + ausências + feriados (etapas 4–5) |
| 15 | Gantt com componente próprio (`helpers/gantt.js`, SVG) (etapa 4) |
| 16 | Arrastar no Gantt desloca as sucessoras com prévia e confirmação (etapa 4) |
| 17 | Modelos: projeto com `MODELO = 'S'`, prazos relativos ao início (etapa 5) |
| 18 | Portal do cliente na última etapa, link com token (etapa 7) |
| 19 | Avisos pelo sino agora; e-mail/XKEYchat/push depois |
| 20 | Permissões: 1045 Tarefas de projeto, 1046 Apontamento de horas, 1047 Custo e capacidade da equipe + 1023.06–.08 |
| 21 | Uso real medido nas bases que usam projetos antes de cada etapa |

## Etapa 1 — tarefas, Lista e Minhas tarefas

**Banco** (`scripts_banco/script_projetos_tarefas.sql`, só tabelas novas no `publico`, chaves estrangeiras só entre elas):
`projeto_tarefa` (projeto, atividade, tarefa-mãe, tipo T/M, título, descrição, responsável, prioridade 1–4, situação,
ordem, previsto/real, horas previstas, %, visível ao cliente, versão), `projeto_tarefa_pessoa` (A auxiliar com horas
alocadas, I interessado), `projeto_tarefa_dependencia` (TI, II, TT, IT, defasagem de -365 a 365 dias) e
`projeto_registro` (linha do tempo; a etapa 2 acrescenta os comentários). Permissões 1045–1047 e 1023.06–.08 no
catálogo (`permissoes_item`/`permissoes_funcoes`), ao lado do item 408 do menu de Projetos.

**Regras** (API `controllers/geral/projeto_tarefa.js`):

- Até 3 níveis (tarefa → subtarefa → subtarefa da subtarefa). A subtarefa herda o projeto e a atividade da mãe.
- Marco (`TIPO = 'M'`): um dia só (a data é o fim previsto), sem horas, 0% ou 100%, sem subtarefas.
- Tarefa-mãe: previsto, horas e % calculados das subtarefas (as canceladas não entram no %); não conclui com subtarefa aberta;
  quando uma subtarefa começa, a mãe passa a "em andamento".
- Situação: em andamento preenche o início real; concluída preenche o fim real e 100%; ao reabrir, o fim real que veio
  da conclusão sai. Datas reais não podem ser futuras.
- Dependências só no mesmo projeto, sem ciclo e sem ligar a tarefa à sua mãe ou às suas subtarefas. A tarefa com
  predecessora aberta mostra "Aguardando"; quando a última termina, o responsável recebe "Tarefa liberada".
- Avisos no sino: responsável, auxiliar e interessado novos; tarefa liberada.
- Gravação simultânea: a alteração manda a versão lida; outra gravação no meio responde 409.
- Remoção dos selecionados tudo ou nada; as subtarefas vão junto.
- Log de auditoria (`projeto_tarefa`) e linha do tempo (`projeto_registro`).

**Permissões 1045** (Gerenciamento de Projeto > Cadastro > 1045 - Tarefas de projeto): .01 Consultar, .02 Incluir,
.03 Alterar (as tarefas em que é responsável, auxiliar, criador ou do projeto de que é responsável), .04 Excluir,
.05 Relatórios, .06 Alterar tarefas de outros, .07 Ver todos os projetos.

**Telas**: Projetos > Tarefas > Minhas tarefas (`project/my_tasks`, filtro "Meu papel") e Tarefas dos projetos
(`project/tasks`), com filtros na barra (projeto, responsável, situação — abertas por padrão —, prazo, prioridade),
filtro avançado, colunas, exportação, prévia lateral e "Mais ações" (situação, nova subtarefa, subir/descer, atalhos do
projeto); formulário único em `project/tasks/{create,edit,view}` com pessoas, prazos, situação, dependências,
subtarefas, linha do tempo e histórico.

**Desktop**: só o catálogo de permissões (`PERMISSOES.xml` e `PROJETOS-TREEVIEW.TRV`); o desktop não usa as tabelas
novas.

## Etapa 2 — linha do tempo com comentários, menções e arquivos

Entregue em 08/12/2026 (ramo `tarefa/projetos-linha-tempo`, depende da etapa 1). Script
`scripts_banco/script_projetos_linha_tempo.sql` (versão do desktop 4.3.8.1): `projeto_registro_mencao`,
`projeto_anexo` e `projeto_tarefa_aviso` no `publico`.

**Regras** (API `controllers/geral/projeto_tarefa_comentario.js`, arquivos em `services/geral/projeto_anexos.js`):

- Comenta quem consulta a tarefa (1045.01 e participa do projeto ou tem 1045.07). Texto até 5.000 caracteres, com
  formatação simples (`**negrito**`, `_itálico_`, linhas com "- " viram lista, links); texto ou arquivo obrigatório.
- Menção (@): só participantes do projeto (responsável do projeto, interessados do projeto, responsáveis, criadores,
  auxiliares e interessados das tarefas) ativos e com 1045.01; outro código responde 422 com o caminho para incluir a
  pessoa. Quem escreve não aparece na lista de sugestões.
- Arquivos: até 10 por comentário, 20 MB cada; imagens (jpg, png, webp, gif, heic), pdf, txt, csv, xml, Office,
  OpenDocument, zip/rar/7z, dwg/dxf, mp4/mov. Ficam em disco no servidor da API (`PROJETOS_ARQUIVOS_PASTA`, padrão
  `uploads/projetos`, subpasta da empresa e do mês, nome aleatório); imagens reduzidas a 2560 px e com miniatura de
  480 px. Download só com o token do usuário e o mesmo acesso da tarefa (`GET /projeto_tarefa/:id/anexos/:anexo`).
- Editar: o autor, nas primeiras 24 h (aparece "editado"). Apagar: o autor nas primeiras 24 h; depois, o responsável
  do projeto ou o supervisor. Apagar tira o comentário da linha do tempo (fica marcado como apagado) e remove os
  arquivos do disco; excluir a tarefa também apaga os arquivos.
- Avisos no sino (link `project/tasks/view/<id>?registro=<comentário>`, que abre a tarefa no comentário): quem foi
  mencionado ("mencionou você") e quem acompanha a tarefa — responsável, auxiliares e interessados ("comentou"),
  nunca o autor nem duas vezes a mesma pessoa. Na edição, só as menções novas são avisadas.
- Prazo: rotina diária às 7h (`services/geral/projeto_tarefa_prazo_cron.js`, todas as empresas) avisa o responsável
  da tarefa aberta que vence amanhã e da que venceu nos últimos 3 dias; `projeto_tarefa_aviso` impede repetir o aviso
  do mesmo prazo.
- Log de auditoria: inclusão, edição e exclusão de comentário entram no histórico da tarefa (campo "Comentário").
- Catálogos: colunas e filtro avançado ganham "Comentários" (quantidade), "Arquivos" (quantidade) e "Último
  comentário" (data).

**Tela**: card "Linha do tempo" sempre visível na visualização e na edição da tarefa (Tudo / Comentários / Eventos),
caixa de comentário com @ (setas e Enter escolhem), Anexar, arrastar ou colar imagem, Tirar foto (celular) e
Ctrl+Enter; imagens em miniatura que abrem ampliadas com "Baixar"; a prévia da listagem mostra a contagem de
comentários e arquivos e os últimos registros.

**Desktop**: nenhum impacto (tabelas novas usadas só pelo SAX Web).

## Etapa 3 — apontamento de horas e custo/hora da equipe

Entregue em 08/12/2026 (ramo `tarefa/projetos-horas`, depende das etapas 1 e 2). Script
`scripts_banco/script_projetos_horas.sql` (versão do desktop 4.3.8.2): `projeto_apontamento`, `projeto_cronometro`,
`colaborador_custo_hora` e `projeto_periodo_fechado` no `publico`. Parâmetros novos em `parametros_web` (Parâmetros >
Parâmetros do sistema, assunto Projetos): **Aprovar as horas apontadas** (S/N, padrão N) e **Máximo de horas por
pessoa no dia** (0 = sem limite).

**Permissões**: 1046 Apontamento de horas — .01 Lançar as próprias, .02 Lançar para outros, .03 Aprovar, .04 Ver custo,
.05 Fechar/reabrir mês, .06 Relatórios (exportar); 1047 Custo e capacidade da equipe — .01 Consultar, .02 Alterar
(custo/hora; a capacidade entra na etapa 4).

**Regras** (API `controllers/geral/projeto_apontamento.js`, custo em `controllers/geral/colaborador_custo_hora.js`):

- Onde: na tarefa (projeto e atividade vêm dela) ou direto no projeto, com a atividade opcional. Marco não recebe
  horas; tarefa com subtarefas também não (lança-se na subtarefa e a mãe soma); tarefa cancelada, projeto inativo e
  projeto de que a pessoa não participa recusam (422 com a lista dos problemas).
- Tempo: duração (1:30, 1h30, 1,5 ou 90m) ou início e fim. Com horário, a mesma pessoa não tem lançamentos sobrepostos;
  data futura e fim depois da hora atual são recusados; com o parâmetro de limite, a soma do dia por pessoa (todos os
  projetos) não passa do máximo.
- Quem lança: as próprias horas com 1046.01; para outra pessoa com 1046.02. Altera e exclui quem lançou (ou quem tem
  1046.02) enquanto a hora não está aprovada e o mês está aberto; excluir vários é tudo ou nada (409 com os motivos).
- Aprovação (com o parâmetro ligado; sem ele as horas já valem, e aprovar fica opcional): 1046.03 aprova, rejeita
  (motivo obrigatório, aviso no sino com link para "minhas horas rejeitadas") ou volta para "lançado". Ninguém aprova
  as próprias horas, exceto o supervisor. Corrigir uma hora rejeitada a devolve para "lançado".
- Cronômetro: um por colaborador, com pausa e retomada (segundos acumulados); parar grava o lançamento (origem
  "Cronômetro", com início e fim quando não houve pausa) e descartar apaga sem gravar. Usa a hora de São Paulo do
  servidor da API.
- Semana (Minhas horas): grade tarefa × dia; cada célula grava o lançamento "da semana" (origem S) daquela tarefa e
  dia; os lançamentos com horário aparecem somados à parte. Gravar a semana é uma transação só.
- Fechar mês (1046.05): só o mês atual ou os anteriores; com a aprovação ligada, só sem horas aguardando aprovação.
  Fechado, nenhum lançamento do mês é incluído, alterado, aprovado ou excluído até reabrir.
- Custo/hora (1047): valor por colaborador com início de vigência (vale até a véspera da próxima). O lançamento copia
  o custo vigente na data; incluir, alterar ou excluir uma vigência recalcula os lançamentos afetados, menos os dos
  meses fechados (a tela mostra antes quantas horas mudam). Sem 1046.04 a API não devolve custo em lugar nenhum (grid,
  totais, exportação, painel): aparece o cadeado com o caminho da permissão.
- Esforço e custo real (decisão 12): calculados dos lançamentos (sem os rejeitados), nunca gravados em `ESFOR_REAL`.
- Tarefa com horas não é excluída (409; a chave estrangeira é RESTRICT).
- Log de auditoria: inclusão, alteração, aprovação, rejeição e exclusão de apontamentos, fechamento e reabertura de
  mês e as vigências de custo/hora (tabelas em Parâmetros > Log de usuário).
- Catálogos: Apontamentos tem colunas e filtro avançado próprios (`projeto_apontamento_filtros.js`; custo só com
  1046.04); Custo/hora idem (`colaborador_custo_hora_filtros.js`); Tarefas ganham a coluna "Horas apontadas" e os
  filtros "Horas apontadas" e "Horas apontadas acima das previstas".

**Telas** (menu Horas do módulo Projetos):

- **Minhas horas** (`project/timesheet/week`): cronômetro no topo e a semana do usuário (ou de outra pessoa, com
  1046.02), sugestões das tarefas abertas dele, "Adicionar tarefa" e "Salvar semana" com aviso de alterações não salvas.
- **Apontamentos** (`project/timesheet`): listagem no padrão (filtros, totais dos filtros, colunas, filtro avançado,
  exportação, seleção com Aprovar/Rejeitar/Voltar/Remover em lote), "Lançar horas", "Períodos" (fechar/reabrir mês).
- **Custo/hora da equipe** (`project/hourly_cost`): listagem e cadastro com o histórico de vigências do colaborador.
- **Tarefa**: seção "Horas" com apontadas × previstas, aguardando aprovação, custo (ou cadeado), os lançamentos, "Lançar
  horas" com a tarefa escolhida e "Iniciar cronômetro".
- **Painel do projeto**: cartões "Horas apontadas" (Andamento) e "Mão de obra" (Resultado) e a seção "Horas
  apontadas" por pessoa e por atividade/tarefa, no período escolhido.

**Desktop**: nenhum impacto (tabelas novas usadas só pelo SAX Web).

## Etapa 4 — cronograma (Gantt), linha de base e capacidade da equipe

Entregue em 08/12/2026 (ramo `tarefa/projetos-gantt`, depende das etapas 1 a 3). Script
`scripts_banco/script_projetos_gantt.sql` (versão do desktop 4.3.8.3): `projeto_linha_base`,
`projeto_linha_base_tarefa`, `colaborador_jornada` e `colaborador_ausencia` no `publico`. Feriados do cadastro
existente (Financeiro > Cadastros > Feriados, `pedagogico.feriado`, ativos e administrativos) e férias do Controle de
férias (`financeiro.folha_ferias`), sem tabela nova. Parâmetro novo em `parametros_web` (Parâmetros do sistema,
assunto Projetos): **Jornada padrão da equipe** (horas por dia de segunda a sexta, padrão 8), para quem não tem jornada.

**15 decisões da etapa** (aprovadas em 08/12/2026):

| # | Decisão |
|---|---|
| 1 | Tela "Cronograma" (`project/schedule`), um projeto por vez, visões Tarefas \| Equipe e escala dia/semana/mês; abre pelo menu, pelo Painel do projeto e pelas tarefas ("Mais ações") |
| 2 | Visão Tarefas: árvore atividade → tarefa → subtarefa, barras com %, marco em losango, setas das dependências, linha de hoje, fins de semana e feriados sombreados, linha de base como barra fina cinza com o desvio |
| 3 | Arrastar move a tarefa ou estica o fim; tarefa-mãe não é arrastada (é recalculada); concluídas e canceladas não se movem |
| 4 | Sucessoras só são empurradas, nunca puxadas de volta; prévia com confirmação e tudo numa transação, com linha do tempo, auditoria e aviso no sino aos responsáveis/auxiliares das empurradas |
| 5 | Tudo ou nada na permissão: se alguma tarefa deslocada não puder ser alterada pelo usuário (1045.03 e o direito na tarefa ou 1045.06), nada é gravado (403 com a lista) |
| 6 | Dias corridos (sem descontar fins de semana e feriados nas defasagens) |
| 7 | Caminho crítico calculado na API (folga de cada tarefa); o botão destaca as críticas e a dica mostra a folga |
| 8 | Linha de base com 1023.07, várias numeradas por projeto; compara com a última por padrão |
| 9 | Visão Equipe: uma linha por pessoa com as tarefas dela no projeto e a faixa de carga somando todos os projetos |
| 10 | Carga: o auxiliar recebe as horas alocadas a ele; o responsável, o resto das horas previstas; espalhadas pelos dias úteis (com capacidade) do prazo |
| 11 | Cores: verde até 80% da capacidade, amarelo de 80% a 100%, vermelho acima; cinza em ausência, férias ou feriado |
| 12 | Capacidade = jornada − ausências − férias − feriados (da empresa escolhida na jornada, ou de todas) |
| 13 | Tela "Capacidade da equipe" (`project/capacity`, 1047): listagem no padrão e cadastro com jornada e ausências |
| 14 | Exportação do cronograma em XLSX (Gantt pintado nas colunas) e PDF (1045.05) |
| 15 | Celular: só consulta, sem arrastar (escala semana por padrão) |

**API**: `controllers/geral/projeto_cronograma.js` (`GET /projeto_cronograma/:projeto`, `/:projeto/equipe`,
`POST /:projeto/simular`, `/:projeto/aplicar` com a versão da tarefa e a prévia confirmada — 409 se o cronograma mudou —,
`POST/DELETE /:projeto/linha_base`), motor em `utils/cronograma.js` (simulação e caminho crítico, com testes em
`test/utils/cronograma.test.js`) e capacidade/carga em `utils/capacidade_equipe.js`. Capacidade da equipe em
`controllers/geral/colaborador_jornada.js` (uma jornada por colaborador; ausências sem sobreposição, 422) com catálogo
de colunas e filtros em `colaborador_jornada_filtros.js`.

**Telas**: Projetos > Tarefas > **Cronograma** (`project/schedule`, `helpers/gantt.js` + `dist/css/gantt.css`) e
Projetos > Horas > **Capacidade da equipe** (`project/capacity`). Atalhos "Cronograma (Gantt)" no "Mais ações" dos
projetos e do Painel do projeto e "Ver no cronograma (Gantt)" no das tarefas.

**Desktop**: nenhum impacto (tabelas novas usadas só pelo SAX Web).

## Etapa 5 — quadro (Kanban), calendário, carga de trabalho e modelos de projeto

Entregue em 08/12/2026 (ramo `tarefa/projetos-quadro-modelos`, depende das etapas 1 a 4). Script
`scripts_banco/script_projetos_modelos.sql` (versão do desktop 4.3.8.4): `projeto.MODELO` e `projeto.MODELO_ORIGEM_ID`. Uso real medido: só a
engepad tem projetos na cópia local (1.291 projetos, 10 atividades, nenhuma tarefa); os lotes-modelo do CRM
(`crm_lotes_tarefa`) estão vazios, então não há o que migrar.

**17 decisões da etapa** (aprovadas em 08/12/2026):

| # | Decisão |
|---|---|
| 1 | Visões Lista \| Quadro \| Calendário dentro de Tarefas dos projetos e de Minhas tarefas, com os mesmos filtros (sem item novo no menu); a visão fica no `sessionStorage` com os filtros |
| 2 | Colunas do quadro = as 6 situações fixas; "Cancelada" oculta por padrão ("Mostrar canceladas"); "Concluída" só dos últimos 30 dias; até 100 cartões por coluna com "ver mais" |
| 3 | Arrastar entre colunas muda a situação com as regras da etapa 1 (`PUT /projeto_tarefa/:id/situacao`); recusa da API devolve o cartão e mostra a mensagem |
| 4 | A ordem dentro da coluna não é gravada: prazo e prioridade |
| 5 | Cartão: título, projeto, iniciais do responsável, prazo (vermelho se atrasado), prioridade, horas apontadas/previstas, % das subtarefas, comentários; clique abre a prévia, menu "Mais ações" |
| 6 | Subtarefas aparecem com "Subtarefa de X" e opção "Só tarefas principais"; marco com losango |
| 7 | Raias opcionais por projeto ou responsável (sem agrupamento por padrão) |
| 8 | Calendário (fullcalendar) em mês, semana e lista; barras do início ao prazo, marcos como pontos, cor da situação, feriados sombreados |
| 9 | Arrastar no calendário usa a simulação do cronograma (prévia quando empurra sucessoras, tudo ou nada); celular só consulta |
| 10 | Tela nova Projetos > Horas > Carga de trabalho (`project/workload`): pessoa × semana (ou dia), todos os projetos, cores do Gantt; clique na célula lista as tarefas; filtros colaborador, empresa, projeto e período (8 semanas); exporta XLSX e PDF |
| 11 | Consulta com 1047.01; horas de projetos que o usuário não vê entram como "Outros projetos", sem o nome das tarefas |
| 12 | Carga = horas que faltam (previstas − apontadas, mínimo 0) espalhadas nos dias úteis de hoje até o prazo; tarefa atrasada cai na semana atual e é marcada; a visão Equipe do cronograma usa a mesma conta |
| 13 | `projeto.MODELO enum('S','N') default 'N'` (versão do desktop 4.3.8.4); o desktop não muda |
| 14 | Modelos fora das listagens e buscas normais; seletor Projetos \| Modelos na listagem; "Salvar como modelo" e a marcação no cadastro com 1023.06 |
| 15 | "Novo projeto a partir do modelo": nome, cliente, data de início e responsável; copia atividades (sem valores financeiros), tarefas, subtarefas, marcos, dependências, horas previstas, auxiliares e interessados; prazos relativos ao início em dias corridos; não copia comentários, arquivos, horas, linha de base; tudo "A fazer" |
| 16 | Troca das pessoas do modelo (de → para), por padrão a mesma pessoa |
| 17 | Auditoria "Criado a partir do modelo X"; celular: quadro em abas por situação sem arrastar, calendário em lista |

**API**: listagem de tarefas com `visao=quadro`, `periodo_inicio`/`periodo_fim` e ordem `prazo_prioridade`; `GET
/projeto_tarefa/feriados`; `PUT /projeto_tarefa/:id/situacao` passa a recusar versão velha (409). Carga em
`controllers/geral/projeto_carga.js` (`GET /projeto_carga`, `/detalhe`, `/empresas`, 1047.01) com a conta em
`utils/capacidade_equipe.js` (`cargaDetalhada`, testes em `test/utils/capacidade_equipe.test.js`); a visão Equipe do
cronograma usa a mesma conta. Modelos em `controllers/geral/projeto_modelo.js` (`POST /projeto/:id/salvar_modelo`,
`/novo_do_modelo`, `GET /:id/pessoas_modelo`); os modelos saem da listagem e das buscas de projetos, da carteira, das
atividades, das tarefas (salvo pedindo o projeto), da carga e dos avisos de prazo.

**Telas**: visões Lista | Quadro | Calendário em Tarefas dos projetos e Minhas tarefas; Projetos > Horas > **Carga de
trabalho** (`project/workload`); seletor Projetos | Modelos, "Salvar como modelo", "Novo projeto a partir do modelo"
(com a troca das pessoas) e a marcação no cadastro de projetos.

**Desktop**: nenhum impacto (colunas com valor padrão; o cadastro grava só os campos dele; os modelos aparecem na
consulta de projetos do desktop).

## Etapa 6 — painel ampliado e portfólio

Em andamento desde 08/12/2026 (ramo `tarefa/projetos-painel-portfolio`, depende das etapas 1 a 5). Uso real medido
(engepad): 1.249 projetos ativos, só 211 com fim estimado e 199 deles vencidos sem fim real; só 3 com atividades — por
isso a saúde distingue o projeto sem cronograma. Sem mudança no banco.

**16 decisões da etapa** (aprovadas em 08/12/2026):

| # | Decisão |
|---|---|
| 1 | % físico das tarefas, ponderado pelas horas previstas (sem horas, cada tarefa vale igual); sem tarefas, pelas atividades; canceladas fora |
| 2 | % financeiro = custo realizado (pago + mão de obra apontada) ÷ custo estimado (planejamento + mão de obra prevista); custo da mão de obra só com 1046.04 |
| 3 | Saúde: Atrasado (fim estimado vencido sem fim real, marco vencido aberto ou físico > 20 p.p. abaixo do tempo); Atenção (tarefa vencida, físico 10–20 p.p. abaixo, horas apontadas > previstas ou custo realizado > estimado); No prazo; Sem cronograma (sem fim estimado e sem tarefas); Concluído (fim real) |
| 4 | A saúde vem sempre com o motivo em texto |
| 5 | Limites de 10 e 20 p.p. fixos (sem parâmetro), explicados na wiki |
| 6 | Painel: Avanço × tempo pelo % físico das tarefas; cartões Saúde, Atrasos (tarefas vencidas e marcos perdidos) e Próximo marco |
| 7 | Burndown: horas que faltam por dia (previstas − apontadas até o dia) com a linha ideal; sem horas previstas, tarefas abertas por dia; calculado na hora |
| 8 | Cartão Desvio da linha de base (fim do projeto e marcos × última linha de base) |
| 9 | Previsto × realizado de horas também por tarefa principal |
| 10 | Relatório PDF/XLSX do projeto com a seção Andamento (saúde, físico × financeiro, marcos, tarefas atrasadas, horas por pessoa) |
| 11 | Portfólio = Resumo dos projetos com colunas e filtros novos (saúde, % físico, % financeiro, próximo marco, horas do mês, tarefas vencidas, desvio da linha de base); menu "Resumo dos projetos (portfólio)" |
| 12 | Filtro pronto "Em acompanhamento" (ativos com tarefas ou fim estimado nos últimos 12 meses) e seletor de saúde |
| 13 | Tela inicial: bloco "Saúde dos projetos" (contagem por saúde e os 5 mais atrasados) |
| 14 | Saúde e percentuais para quem vê o projeto (1023.01); nomes de tarefas e marcos só para quem vê as tarefas do projeto |
| 15 | Indicadores numa consulta agregada, só quando as colunas forem pedidas |
| 16 | Celular: gráficos empilhados, burndown com rolagem no cartão, grid responsiva |

## Etapa 7a — portal do cliente

Implementada em 08/12/2026 (ramo `tarefa/projetos-portal-cliente`, depende das etapas 1 a 6). O cliente acompanha o
projeto por um link, sem login, na página `portal/<código>` do SAX Web (`App\Controllers\PortalCliente`), no mesmo
molde do link público da cotação de compra (`utils/link_publico.js`, `App\Libraries\LinkPublico` com o contexto
"portal", chave do front e limites por IP e por link).

Banco: `scripts_banco/script_projetos_portal.sql` (desktop: `versao_sax/script_projetos_portal.sql`, versão 4.3.8.6, id 3414)
cria `projeto_portal_link` e `projeto_portal_acesso` e acrescenta `PEDE_APROVACAO`/`APROVACAO_*` em `projeto_tarefa` e
`PORTAL_LINK_ID`/`AUTOR_EXTERNO` em `projeto_registro`. Sem o script, a API responde 409 `sem_portal` e as telas seguem
sem o portal.

**Decisões da etapa** (aprovadas em 08/12/2026):

| # | Decisão |
|---|---|
| 1 | Um link por pessoa do cliente (nome, e-mail, celular); acessos e respostas ficam no nome dela |
| 2 | Permissão 1023.08 (Portal do cliente) para gerar, enviar, renovar, revogar e responder; consultar o card com 1023.01 |
| 3 | O banco guarda só o SHA-256 do código (43 caracteres base64url); o link aparece só ao gerar; enviar de novo gera um código novo e o anterior deixa de abrir |
| 4 | Validade padrão de 90 dias, até 365; renovar mantém o link; o link se encerra 30 dias depois de o projeto ser concluído (fim real) ou cancelado (inativo) |
| 5 | O cliente vê: nome do projeto, cliente, responsável, situação, datas, % físico, marcos visíveis, linha do tempo simplificada, tarefas visíveis e a conversa visível |
| 6 | O cliente nunca vê: descrição das tarefas, horas, custos e valores, pessoas da equipe além do responsável, tarefas canceladas ou não marcadas, comentários internos; "Impedida" aparece como "Em andamento" |
| 7 | "Visível ao cliente" na tarefa e em cada comentário (desmarcado por padrão); mostrar/ocultar um comentário segue o direito de alterar a tarefa |
| 8 | O cliente comenta no projeto ou numa tarefa visível, com até 5 arquivos de 20 MB (enviados em partes de 1 MB) |
| 9 | "Pede aprovação do cliente" na tarefa (exige "Visível ao cliente"): em revisão, o cliente aprova (não conclui a tarefa) ou pede ajuste com o motivo (a tarefa volta para "Em andamento"); voltar a "Em revisão" pede a aprovação de novo |
| 10 | Aprovação e ajuste viram eventos visíveis na linha do tempo, com o nome da pessoa; o responsável da tarefa e o do projeto recebem notificação; tudo no log (`PORTAL`, origem `PORTAL_CLIENTE`) |
| 11 | Tarefas: colunas e campos do filtro avançado "Visível ao cliente", "Pede aprovação do cliente" e "Aprovação do cliente", e o filtro pronto "Aguardando aprovação do cliente" |
| 12 | Painel do projeto: card "Portal do cliente" com os links (situação, último acesso, acessos), envio por WhatsApp (XKEYchat quando ativo), e-mail (SMTP da empresa ou programa de e-mail) ou cópia, renovar, revogar, acessos e a conversa com "Responder" |
| 13 | Página pública responsiva a partir de 390px, sem estilos nem scripts inline (CSP), sem cookies |
| 14 | Wiki e novidade ficam na entrega da etapa (fora desta implementação) |

Rotas internas: `GET /projeto/:id/portal`, `GET /projeto/:id/portal/acessos`, `POST /projeto/:id/portal/links`,
`POST /projeto/:id/portal/links/:link/{novo_codigo,renovar,revogar,envio,whatsapp,email}`,
`POST /projeto/:id/portal/comentarios`. Públicas (só pelo front, com a chave do front):
`POST /projeto_portal_publico/{conferir,abrir,arquivo,arquivo_parte,comentar,aprovar,ajuste}`.
